/**
 * Chips the deployment puts in the Night's house bankroll: the most one faucet call can give
 * (`Faucet.MAX_CHIPS_PER_CALL`). The house loses at most `MAX_OWED - ESCROW` chips on a night, so this
 * covers tens of thousands of nights that all go the players' way. Override with NIGHT_HOUSE_CHIPS.
 */
export const NIGHT_HOUSE_CHIPS_DEFAULT = 1_000_000;

/** The house bankroll to seed, from NIGHT_HOUSE_CHIPS or the default. */
export function nightHouseChips(): number {
  const raw = process.env.NIGHT_HOUSE_CHIPS?.trim();
  if (raw === undefined || raw === "") return NIGHT_HOUSE_CHIPS_DEFAULT;

  const chips = Number(raw);
  if (!Number.isInteger(chips) || chips < 1 || chips > NIGHT_HOUSE_CHIPS_DEFAULT) {
    throw new Error(`NIGHT_HOUSE_CHIPS must be a whole number from 1 to ${NIGHT_HOUSE_CHIPS_DEFAULT}, got "${raw}"`);
  }
  return chips;
}
