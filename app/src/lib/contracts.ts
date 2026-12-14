/**
 * The contracts the app talks to: each one's ABI, its address, and the gas limits its calls are sent
 * with. Add a contract here once and every screen gets it typed.
 *
 * An address comes from its `NEXT_PUBLIC_*_ADDRESS` variable when that is set, and otherwise from the
 * address the contracts' export script recorded for the current chain in src/abi/. So after
 * `npm run deploy:sepolia && npm run export-abi` in contracts/, the app needs no variable at all.
 */
import type { Abi, Address } from "viem";
import { chipLedgerAbi, chipLedgerAddress } from "../abi/chipLedger.ts";
import { duelAbi, duelAddress } from "../abi/duel.ts";
import { faucetAbi, faucetAddress } from "../abi/faucet.ts";
import { nightAbi, nightAddress } from "../abi/night.ts";
import { smokeAbi, smokeAddress } from "../abi/smoke.ts";
import { chain } from "./chain.ts";
import { env } from "./env.ts";

export interface ContractEntry<TAbi extends Abi> {
  /** Name shown to a developer when the address is missing. */
  readonly label: string;
  /** The variable that carries the address. */
  readonly envVar: string;
  readonly abi: TAbi;
  readonly address: Address | undefined;
}

type AddressBook = Readonly<Partial<Record<number, Address>>>;

/** The configured address, else the one the export script recorded for this chain. */
function addressFor(configured: Address | undefined, exported: AddressBook): Address | undefined {
  return configured ?? exported[chain.id];
}

export const contracts = {
  smoke: {
    label: "Smoke",
    envVar: "NEXT_PUBLIC_SMOKE_ADDRESS",
    abi: smokeAbi,
    address: addressFor(env.smokeAddress, smokeAddress),
  },
  night: {
    label: "Night",
    envVar: "NEXT_PUBLIC_NIGHT_ADDRESS",
    abi: nightAbi,
    address: addressFor(env.nightAddress, nightAddress),
  },
  chipLedger: {
    label: "ChipLedger",
    envVar: "NEXT_PUBLIC_CHIP_LEDGER_ADDRESS",
    abi: chipLedgerAbi,
    address: addressFor(env.chipLedgerAddress, chipLedgerAddress),
  },
  faucet: {
    label: "Faucet",
    envVar: "NEXT_PUBLIC_FAUCET_ADDRESS",
    abi: faucetAbi,
    address: addressFor(env.faucetAddress, faucetAddress),
  },
  duel: {
    label: "Duel",
    envVar: "NEXT_PUBLIC_DUEL_ADDRESS",
    abi: duelAbi,
    address: addressFor(env.duelAddress, duelAddress),
  },
} as const satisfies Record<string, ContractEntry<Abi>>;

export type ContractName = keyof typeof contracts;

/** A contract's address has not been configured. */
export class ContractNotConfiguredError extends Error {
  readonly code = "CONTRACT_NOT_CONFIGURED";
  readonly envVar: string;

  constructor(label: string, envVar: string) {
    super(`${label} has no address. Set ${envVar} and rebuild the app.`);
    this.name = "ContractNotConfiguredError";
    this.envVar = envVar;
  }
}

/**
 * A contract ready to call: `{ address, abi }` spreads straight into viem's read and write calls
 * and into `sendTx`.
 * @throws {ContractNotConfiguredError} when it has no address.
 */
export function deployed<TName extends ContractName>(
  name: TName,
): { readonly address: Address; readonly abi: (typeof contracts)[TName]["abi"] } {
  const entry = contracts[name];
  if (entry.address === undefined) throw new ContractNotConfiguredError(entry.label, entry.envVar);
  return { address: entry.address, abi: entry.abi };
}

/** The names of the given contracts that have no address, in the order given. */
export function missingContracts(names: readonly ContractName[]): ContractName[] {
  return names.filter((name) => contracts[name].address === undefined);
}

/**
 * Sepolia test tokens. Their ABIs are standard (ERC-20, ERC-7984) and belong with the code that
 * uses them. Both are undefined on a local node unless the variables are set.
 */
export const tokens = {
  /** Confidential USDT mock: an ERC-7984 wrapper around `usdt`. */
  cusdt: env.cusdtAddress,
  /** USDT mock: mintable, 6 decimals. */
  usdt: env.usdtAddress,
} as const;

/**
 * Gas limits for Smoke. Sepolia's host contracts charge several times what a local node does for the
 * same encrypted operations (the Night's enter costs 4.0M on Sepolia against 1.1M locally), so these
 * are set well above the local measurements. Unused gas is not charged.
 */
export const SMOKE_GAS = {
  draw: 1_500_000n,
  publish: 600_000n,
  prove: 1_000_000n,
} as const;

/**
 * Gas limits for the Night and for getting chips. A guest must hold `limit * maxFeePerGas` before a
 * node accepts the transaction; at Sepolia's fees (about 0.001 gwei base) even the largest limit
 * reserves well under 0.0001 ETH, so the limits favour headroom.
 *
 * Measured on Sepolia with `npm run play-night:sepolia` (December 14, 2026, night 1 on
 * 0x63Dcd03dc6Ac54889F0A8E64d81220F8EaAac50A): faucet drip 3,220,777; enter 4,020,661; act room 0
 * 3,982,929; act room 1 3,987,456; last act 5,264,681; proveNight 457,643 with the 13-signer key network.
 * A limit that is too low shows up as a reverted transaction with `gasUsed == gas`.
 */
export const NIGHT_GAS = {
  enter: 6_000_000n,
  /** Rooms 0 and 1: resolve the room and deal the next one. */
  act: 6_000_000n,
  /** Room 2: resolve, score the call, pay through the ledger and open 21 handles. */
  actLast: 8_000_000n,
  /** Recovers every key-network signature in the proof and replays the night in plain Solidity. */
  prove: 1_200_000n,
  /** Mints, wraps and deposits through the confidential token into the ledger. */
  drip: 5_000_000n,
} as const;

/**
 * Gas limits for the Duel and the party table. Generous placeholders until the Duel is measured on
 * Sepolia; unused gas is not charged, and a guest only needs `limit * maxFeePerGas` in hand, which at
 * Sepolia's fees is far below what the sponsor sends.
 *
 * Which `play` closes a lap, and which `sit` fills a table, depends on what the other seats send
 * first, so the driver sends every play with `closingPlay` and every sit with `fillingSit`: a lower
 * limit that turned out to be the closing one would run out of gas. `play` and `sit` are kept for
 * scripts that know the order.
 */
export const DUEL_GAS = {
  /** Opens a table; two-seat tables also escrow through the ledger. */
  open: 6_000_000n,
  /** Takes a seat that does not fill the table. */
  sit: 6_000_000n,
  /** Takes the last seat: escrows, draws every number and grants each to every other seat. */
  fillingSit: 10_000_000n,
  /** Seals a STAY or PASS and a call, when the lap stays open. */
  play: 5_000_000n,
  /** The play that completes the lap and resolves its pot under encryption. */
  closingPlay: 12_000_000n,
  /** Closes a lap whose clock ran out. */
  closeLap: 12_000_000n,
  glance: 2_000_000n,
  show: 1_000_000n,
  /** Resolves the call pot, pays through the ledger and opens every hidden value. */
  settle: 14_000_000n,
  /** Recovers the key network's signatures and replays the table in plain Solidity. */
  prove: 3_000_000n,
  /** Cancels a table that never filled; two-seat tables refund each escrow. */
  cancel: 6_000_000n,
} as const;
