/** How the stats page writes its figures. Pure. */
import type { Interval } from "./math.ts";

/** The text shown where a figure has no value yet. */
export const NO_VALUE = "–";

/** 0.6170 -> "61.7%". */
export function percent(rate: number | null, digits = 1): string {
  return rate === null ? NO_VALUE : `${(rate * 100).toFixed(digits)}%`;
}

/** A fixed number of decimals, without a "-0.00". */
export function decimal(value: number | null, digits = 2): string {
  if (value === null) return NO_VALUE;
  const text = value.toFixed(digits);
  return Number(text) === 0 ? (0).toFixed(digits) : text;
}

/** "+0.38", "-3.81", "0.00": a chip figure as a player reads it. */
export function signed(value: number | null, digits = 2): string {
  if (value === null) return NO_VALUE;
  const text = decimal(value, digits);
  return Number(text) > 0 ? `+${text}` : text;
}

/** "45.1% to 70.2%", or "-1.20 to +3.40" with `signed`. */
export function intervalText(interval: Interval | null, write: (value: number) => string): string {
  return interval === null ? NO_VALUE : `${write(interval.low)} to ${write(interval.high)}`;
}

/** A p-value: "< 0.001", "0.004", "0.43". */
export function pValueText(p: number | null): string {
  if (p === null) return NO_VALUE;
  if (p < 0.001) return "< 0.001";
  if (p < 0.01) return p.toFixed(3);
  return p.toFixed(2);
}

/** "1 night", "3 nights". */
export function plural(count: number, one: string, many = `${one}s`): string {
  return `${count} ${count === 1 ? one : many}`;
}
