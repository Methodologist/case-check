/**
 * A ceiling on how often one user can ask the assistant, so a stuck client can't keep spending. Counted per server
 * instance (in memory), so it is a cap on cost, not an exact count across instances.
 */
const LIMIT = 20;
const WINDOW_MS = 10 * 60 * 1000;
const recent = new Map<string, number[]>();

export function allowQuestion(userId: string, now = Date.now()): boolean {
  const times = (recent.get(userId) ?? []).filter((t) => now - t < WINDOW_MS);
  if (times.length >= LIMIT) {
    recent.set(userId, times);
    return false;
  }
  times.push(now);
  recent.set(userId, times);
  return true;
}
