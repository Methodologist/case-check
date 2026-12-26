/**
 * A pallet's photos in the order its page lists them, which is the order they are taken: building, the cases, then
 * each layer from the bottom up, then the finished pallet's sides; breaking down, the incoming pallet's sides, then
 * each layer from the top down, then the cases. The pallet page lays out its sections from it, and a photo's own page
 * steps to the photo before and after it in the same order.
 */
import type { CheckKind } from "../results/types";
import type { Flow } from "./types";

interface Sectioned<R, L extends { layer: number; checks: R[] } = { layer: number; checks: R[] }> {
  pallet: { flow: Flow };
  /** Each layer's checks, bottom layer first (as palletReport gives them). */
  layers: L[];
  /** Checks with no layer: cases on their own and the pallet's sides. */
  otherChecks: R[];
}

/** The page's three parts: what comes before the layers, the layers in the order they are photographed, and after. */
export function pageSections<R extends { kind: CheckKind }, L extends { layer: number; checks: R[] }>(r: Sectioned<R, L>) {
  const breakdown = r.pallet.flow === "breakdown";
  const layers = breakdown ? r.layers.toReversed() : r.layers;
  const before = r.otherChecks.filter((c) => (breakdown ? c.kind === "pallet" : c.kind === "case"));
  const after = r.otherChecks.filter((c) => !before.includes(c));
  return { before, layers, after };
}

/** Every check of the pallet in page order, each with its layer (null for a side or a case). */
export function inPageOrder<R extends { kind: CheckKind }, L extends { layer: number; checks: R[] }>(r: Sectioned<R, L>): (R & { layer: number | null })[] {
  const { before, layers, after } = pageSections(r);
  return [
    ...before.map((c) => ({ ...c, layer: null })),
    ...layers.flatMap((l) => l.checks.map((c) => ({ ...c, layer: l.layer }))),
    ...after.map((c) => ({ ...c, layer: null })),
  ];
}

/** Where one check sits in a sequence, and the ones either side of it; null if it isn't in it. */
export function neighbours<T extends { id: string }>(seq: readonly T[], id: string) {
  const index = seq.findIndex((c) => c.id === id);
  if (index < 0) return null;
  return { index, total: seq.length, prev: seq[index - 1] ?? null, next: seq[index + 1] ?? null };
}
