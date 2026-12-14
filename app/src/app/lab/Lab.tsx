"use client";

/**
 * The lab: the game's core claim on the smallest contract that shows it (contracts/contracts/Smoke.sol).
 * Two guest keys in this browser play the two seats. The wearer draws a number that the access list
 * grants to the reader and not to the wearer; the wearer's decryption is refused, the reader's works;
 * then the wearer publishes it, anyone fetches it with the key network's proof, and the reader proves it
 * on chain. Every step shows its timings, which is what this page is for: measuring the real latency of
 * each kind of request on the configured network.
 */
import { useCallback, useRef, useState } from "react";
import type { Hex } from "viem";
import { isLocal, publicClient } from "../../lib/chain.ts";
import { deployed, missingContracts, SMOKE_GAS } from "../../lib/contracts.ts";
import { canDecrypt, decryptPrivate, decryptPublic, DecryptRefusedError, isPublic } from "../../lib/fhe/index.ts";
import { ensureFunded, FundRequestError } from "../../lib/fund.ts";
import { getGuest, type Guest } from "../../lib/guest.ts";
import { toNightChainError } from "../../lib/night/chain.ts";
import { sendTx, type TxResult } from "../../lib/tx.ts";
import { useGuest } from "../../lib/useGuest.ts";
import { AddressLink, Fact, Mono, TxLink } from "../verify/ui.tsx";
import styles from "../verify/verify.module.css";

interface LogLine {
  readonly step: string;
  readonly ok: boolean;
  readonly text: string;
  readonly ms: number;
  readonly tx?: Hex;
  readonly raw?: string;
}

type StepFn = (seats: { wearer: Guest; reader: Guest }, memory: Memory) => Promise<Omit<LogLine, "step" | "ms">>;

/** What earlier steps found, kept in memory only. */
interface Memory {
  handle?: Hex;
  value?: bigint;
  opened?: { abiEncodedCleartexts: Hex; decryptionProof: Hex };
}

function txLine(text: string, tx: TxResult): Omit<LogLine, "step" | "ms"> {
  return {
    ok: true,
    text: `${text} Broadcast after ${(tx.broadcastMs / 1000).toFixed(1)} s, mined after ${(tx.confirmMs / 1000).toFixed(1)} s, gas used ${tx.receipt.gasUsed}.`,
    tx: tx.hash,
  };
}

async function readHandle(wearer: Guest): Promise<Hex> {
  const smoke = deployed("smoke");
  return publicClient.readContract({ ...smoke, functionName: "numberOf", args: [wearer.address] });
}

const STEPS: readonly { readonly label: string; readonly run: StepFn }[] = [
  {
    label: "Fund both guests",
    run: async ({ wearer, reader }) => {
      const notes: string[] = [];
      for (const [name, guest] of [
        ["wearer", wearer],
        ["reader", reader],
      ] as const) {
        try {
          const outcome = await ensureFunded(guest.address);
          notes.push(outcome.funded ? `${name} topped up` : `${name} already had gas`);
        } catch (error) {
          if (!(error instanceof FundRequestError)) throw error;
          notes.push(`${name}: the sponsor said ${error.code} (${error.message})`);
        }
      }
      return { ok: true, text: `${notes.join("; ")}.` };
    },
  },
  {
    label: "The wearer draws, naming the reader",
    run: async ({ wearer, reader }, memory) => {
      const smoke = deployed("smoke");
      const tx = await sendTx({ guest: wearer, ...smoke, functionName: "draw", args: [reader.address], gas: SMOKE_GAS.draw });
      memory.handle = await readHandle(wearer);
      memory.value = undefined;
      memory.opened = undefined;
      return txLine(`Drew handle ${memory.handle}.`, tx);
    },
  },
  {
    label: "The access list",
    run: async ({ wearer, reader }, memory) => {
      const smoke = deployed("smoke");
      const handle = memory.handle ?? (await readHandle(wearer));
      const [forWearer, forReader, forContract, open] = await Promise.all([
        canDecrypt(handle, wearer.address),
        canDecrypt(handle, reader.address),
        canDecrypt(handle, smoke.address),
        isPublic(handle),
      ]);
      const ok = !forWearer && forReader && forContract;
      return {
        ok,
        text: `persistAllowed: wearer ${forWearer}, reader ${forReader}, contract ${forContract}; public ${open}.`,
      };
    },
  },
  {
    label: "The wearer tries to decrypt their own number",
    run: async ({ wearer }, memory) => {
      const smoke = deployed("smoke");
      const handle = memory.handle ?? (await readHandle(wearer));
      try {
        const values = await decryptPrivate(wearer, [{ handle, contractAddress: smoke.address }]);
        return { ok: false, text: `The wearer decrypted ${String(values[handle])}. This must never happen.` };
      } catch (error) {
        if (!(error instanceof DecryptRefusedError)) throw error;
        return { ok: true, text: `Refused by ${error.refusedBy}.`, raw: error.networkMessage };
      }
    },
  },
  {
    label: "The reader decrypts it",
    run: async ({ wearer, reader }, memory) => {
      const smoke = deployed("smoke");
      const handle = memory.handle ?? (await readHandle(wearer));
      const values = await decryptPrivate(reader, [{ handle, contractAddress: smoke.address }]);
      const value = values[handle];
      if (typeof value !== "bigint") return { ok: false, text: "The key network returned no number." };
      memory.value = value;
      return { ok: true, text: `The reader sees ${value + 1n} (raw ${value}).` };
    },
  },
  {
    label: "The wearer publishes it",
    run: async ({ wearer }) => {
      const smoke = deployed("smoke");
      return txLine("Marked publicly decryptable.", await sendTx({ guest: wearer, ...smoke, functionName: "publish", args: [], gas: SMOKE_GAS.publish }));
    },
  },
  {
    label: "Anyone fetches it with the key network's proof",
    run: async ({ wearer, reader }, memory) => {
      const handle = memory.handle ?? (await readHandle(wearer));
      const result = await decryptPublic(reader, [handle]);
      memory.opened = { abiEncodedCleartexts: result.abiEncodedCleartexts, decryptionProof: result.decryptionProof };
      const value = result.values[handle];
      const agrees = memory.value === undefined || value === memory.value;
      return {
        ok: agrees,
        text: `Opened ${String(value)}${agrees ? "" : `, but the reader saw ${String(memory.value)}`}; proof of ${(result.decryptionProof.length - 2) / 2} bytes.`,
      };
    },
  },
  {
    label: "The reader proves it on chain",
    run: async ({ wearer, reader }, memory) => {
      const smoke = deployed("smoke");
      const opened = memory.opened;
      if (opened === undefined) return { ok: false, text: "Fetch the opened value first." };
      const tx = await sendTx({
        guest: reader,
        ...smoke,
        functionName: "prove",
        args: [wearer.address, opened.abiEncodedCleartexts, opened.decryptionProof],
        gas: SMOKE_GAS.prove,
      });
      const [done, value] = await publicClient.readContract({ ...smoke, functionName: "proven", args: [wearer.address] });
      return txLine(`The contract checked the signatures and recorded ${done ? String(value) : "nothing"}.`, tx);
    },
  },
];

export function Lab() {
  const wearer = useGuest("a");
  const reader = useGuest("b");
  const configured = missingContracts(["smoke"]).length === 0;
  const [log, setLog] = useState<LogLine[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const memory = useRef<Memory>({});
  const [handle, setHandle] = useState<Hex | null>(null);

  const runStep = useCallback(
    async (index: number): Promise<boolean> => {
      const step = STEPS[index];
      if (step === undefined) return false;
      const seats = { wearer: getGuest("a"), reader: getGuest("b") };
      setBusy(step.label);
      const startedAt = performance.now();
      try {
        const line = await step.run(seats, memory.current);
        setHandle(memory.current.handle ?? null);
        setLog((lines) => [...lines, { step: step.label, ms: performance.now() - startedAt, ...line }]);
        return line.ok;
      } catch (error) {
        setLog((lines) => [
          ...lines,
          { step: step.label, ok: false, ms: performance.now() - startedAt, text: toNightChainError(error, "act").message, raw: String(error) },
        ]);
        return false;
      } finally {
        setBusy(null);
      }
    },
    [],
  );

  const runAll = useCallback(async () => {
    for (let index = 0; index < STEPS.length; index += 1) {
      if (!(await runStep(index))) break;
    }
  }, [runStep]);

  return (
    <div className={`page page--read ${styles.page}`}>
      <header className="page-head">
        <p className="eyebrow">
          Lab{isLocal ? " · local node" : " · Sepolia"} · Smoke.sol · {STEPS.length} steps
        </p>
        <h1 className="page-head__title">
          Everyone <em>but you</em>, in one contract
        </h1>
        <p className="page-head__lede">
          Two guest keys in this browser take the two seats. The wearer draws a number that the access list grants to the
          reader and not to the wearer. Each step runs for real and shows how long it took.
        </p>
      </header>

      {!configured ? (
        <p className={styles.lede}>Smoke is not deployed on this network yet. Set NEXT_PUBLIC_SMOKE_ADDRESS or run the export script.</p>
      ) : (
        <>
          <section className={styles.section} aria-labelledby="seats-title">
            <h2 className={styles.sectionTitle} id="seats-title">
              Seats
            </h2>
            <dl className={styles.dl}>
              <dt>Wearer</dt>
              <dd>{wearer === null ? "…" : <AddressLink address={wearer.address} />}</dd>
              <dt>Reader</dt>
              <dd>{reader === null ? "…" : <AddressLink address={reader.address} />}</dd>
              <dt>Smoke</dt>
              <dd>
                <AddressLink address={deployed("smoke").address} />
              </dd>
            </dl>
            <div className={styles.row}>
              <button type="button" className="btn btn--gold" onClick={runAll} disabled={busy !== null || wearer === null}>
                Run every step
              </button>
            </div>
            <ol className={styles.steps}>
              {STEPS.map((step, index) => (
                <li key={step.label}>
                  <button
                    type="button"
                    className="btn btn--ghost"
                    onClick={() => void runStep(index)}
                    disabled={busy !== null || wearer === null}
                  >
                    {index + 1}. {step.label}
                  </button>
                </li>
              ))}
            </ol>
            {busy !== null && (
              <p className={`${styles.status} ${styles.loading}`} role="status">
                {busy}…
              </p>
            )}
          </section>

          <section className={styles.section} aria-labelledby="log-title">
            <h2 className={styles.sectionTitle} id="log-title">
              Log
            </h2>
            {log.length === 0 ? (
              <p className={styles.note}>Nothing run yet.</p>
            ) : (
              <ol className={styles.log}>
                {log.map((line, index) => (
                  <li key={index}>
                    <Fact ok={line.ok}>{line.ok ? "ok" : "failed"}</Fact> {line.step} ({(line.ms / 1000).toFixed(1)} s): {line.text}
                    {line.tx !== undefined && (
                      <>
                        {" "}
                        <TxLink hash={line.tx} />
                      </>
                    )}
                    {line.raw !== undefined && <pre className={styles.raw}>{line.raw}</pre>}
                  </li>
                ))}
              </ol>
            )}
            {handle !== null && (
              <p className={styles.note}>
                Handle: <Mono>{handle}</Mono>
              </p>
            )}
          </section>
        </>
      )}
    </div>
  );
}
