/**
 * What the read-only demo may show of an owner's records: their pallets that aren't archived, and the checks
 * saved to those pallets. Archiving a pallet takes it out of the demo; photos saved without a pallet are never
 * in it. Wraps a source already limited to that owner (dbSource with an owner id).
 */
import type { CheckFilter, LineCheck, LinePallet, LineSource } from "./types";

export function demoView(source: LineSource): LineSource & { shows(check: Pick<LineCheck, "palletId">): Promise<boolean> } {
  // Read once per request: a demo source lives for one page.
  let shown: Promise<LinePallet[]> | undefined;
  const pallets = () => (shown ??= source.listPallets().then((ps) => ps.filter((p) => !p.archivedAt)));
  const visible = async () => new Set((await pallets()).map((p) => p.id));
  const shows = async (c: Pick<LineCheck, "palletId">) => c.palletId !== null && (await visible()).has(c.palletId);

  return {
    isSample: source.isSample,
    shows,
    listPallets: pallets,
    async getPallet(id) {
      return (await pallets()).find((p) => p.id === id) ?? null;
    },
    async listChecks(f: CheckFilter = {}) {
      const [checks, ids] = await Promise.all([source.listChecks(f), visible()]);
      return checks.filter((c) => c.palletId !== null && ids.has(c.palletId));
    },
    async getCheck(id) {
      const c = await source.getCheck(id);
      return c && (await shows(c)) ? c : null;
    },
  };
}
