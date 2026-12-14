/**
 * Small pieces shared by the verify and break-it pages: hashes and addresses in monospace, linked to
 * the block explorer when the network has one. Styling comes only from verify.module.css.
 */
import type { ReactNode } from "react";
import { explorerAddressUrl, explorerTxUrl } from "../../lib/chain.ts";
import styles from "./verify.module.css";

/** `0x1234…abcd`. */
export function shortHex(value: string, head = 6, tail = 4): string {
  return value.length <= head + tail + 1 ? value : `${value.slice(0, head)}…${value.slice(-tail)}`;
}

export function Mono({ children, title }: { children: ReactNode; title?: string }) {
  return (
    <code className={styles.mono} title={title}>
      {children}
    </code>
  );
}

export function TxLink({ hash, label }: { hash: string; label?: string }) {
  const url = explorerTxUrl(hash);
  const text = label ?? shortHex(hash, 10, 8);
  return url === undefined ? (
    <Mono title={hash}>{text}</Mono>
  ) : (
    <a className={styles.link} href={url} target="_blank" rel="noreferrer" title={hash}>
      <Mono>{text}</Mono>
    </a>
  );
}

export function AddressLink({ address }: { address: string }) {
  const url = explorerAddressUrl(address);
  return url === undefined ? (
    <Mono title={address}>{shortHex(address)}</Mono>
  ) : (
    <a className={styles.link} href={url} target="_blank" rel="noreferrer" title={address}>
      <Mono>{shortHex(address)}</Mono>
    </a>
  );
}

/** A yes/no fact, worded so it reads without colour. */
export function Fact({ ok, children }: { ok: boolean; children: ReactNode }) {
  return <span className={ok ? styles.yes : styles.no}>{children}</span>;
}
