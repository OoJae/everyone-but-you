/**
 * Table ids as they appear in URLs, invite links and the paste box. Pure.
 */

/** The seat view of a table: also the invite link. */
export function duelPath(id: bigint): string {
  return `/duel/${id}`;
}

/** The verify page of a table. */
export function verifyDuelPath(id: bigint): string {
  return `/verify/duel/${id}`;
}

/** The full invite link, for copying. `origin` is the site's origin, such as `https://example.org`. */
export function inviteUrl(origin: string, id: bigint): string {
  return `${origin.replace(/\/+$/, "")}${duelPath(id)}`;
}

const ID = /^[1-9]\d{0,30}$/;

/** A table id from a path segment: a positive whole number with no sign, spaces or leading zeros. */
export function parseTableId(raw: string): bigint | null {
  const trimmed = raw.trim();
  return ID.test(trimmed) ? BigInt(trimmed) : null;
}

/**
 * A table id from whatever a player pastes: `12`, `#12`, `/duel/12`, or a whole invite link with any
 * origin, query or fragment. Anything else is null; a link to another page of the site is refused
 * rather than guessed at.
 */
export function parseInvite(raw: string): bigint | null {
  const text = raw.trim();
  if (text === "") return null;
  const bare = text.startsWith("#") ? text.slice(1) : text;
  const direct = parseTableId(bare);
  if (direct !== null) return direct;

  let path: string;
  try {
    path = new URL(text, "https://invite.invalid").pathname;
  } catch {
    return null;
  }
  const match = /^\/duel\/([^/]+)\/?$/.exec(path);
  return match?.[1] === undefined ? null : parseTableId(decodeURIComponent(match[1]));
}

/** The newest table ids, newest first: ids run from 1 to `count`. */
export function recentTableIds(count: bigint, limit: number): bigint[] {
  const ids: bigint[] = [];
  for (let id = count; id >= 1n && ids.length < limit; id -= 1n) ids.push(id);
  return ids;
}
