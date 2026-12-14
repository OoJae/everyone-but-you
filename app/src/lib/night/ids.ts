/** Night ids as they appear in URLs and forms. Pure. */

/** A night id from text: a positive whole number with no sign, spaces or leading zeros, else null. */
export function parseNightId(raw: string): bigint | null {
  const trimmed = raw.trim();
  return /^[1-9]\d{0,30}$/.test(trimmed) ? BigInt(trimmed) : null;
}

/** The verify page of a night. */
export function verifyPath(id: bigint): string {
  return `/verify/${id}`;
}

/** The ids of the most recent nights, newest first: `count` down to at most `limit` of them. */
export function recentNightIds(count: bigint, limit: number): bigint[] {
  const ids: bigint[] = [];
  for (let id = count; id >= 1n && ids.length < limit; id -= 1n) ids.push(id);
  return ids;
}
