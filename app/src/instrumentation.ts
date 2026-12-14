/**
 * Runs once when the server starts. On the Node runtime it wakes the house seat, so a table it was
 * playing when the server last stopped (a redeploy) is played to the end.
 */
export async function register(): Promise<void> {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { startHouse } = await import("./server/house.ts");
  startHouse();
}
