/**
 * The generated sample shift (results/sample.ts) in the common shape. Sample pallets are all built,
 * and their ids double as labels.
 */
import { buildSample, type SampleData } from "../results/sample";
import type { CheckResult } from "../results/types";
import type { CheckFilter, LineCheck, LinePallet, LineSource } from "./types";

function toCheck(r: CheckResult): LineCheck {
  const base = {
    id: r.id,
    kind: r.kind,
    verdict: r.verdict,
    capturedAt: r.capturedAt,
    palletId: r.palletId,
    findings: r.findings,
    hasPhoto: r.photo !== null,
    hasOverlay: false,
    overlayVersion: null,
    sample: true,
  };
  if (r.kind === "case") {
    const where = r.placedAt ? `stacked in layer ${r.placedAt.layer}, slot ${r.placedAt.slot}` : "rejected before stacking";
    return {
      ...base,
      layer: r.placedAt?.layer ?? null,
      summary: `Case ${r.verdict}, ${where}.`,
      casesFound: 1,
      details: { skuId: r.skuId, placedAt: r.placedAt, measurements: r.measurements },
    };
  }
  if (r.kind === "layer") {
    const filled = r.slots.filter((s) => s.present).length;
    return {
      ...base,
      layer: r.layer,
      summary: `Layer ${r.layer}: ${filled} of ${r.slots.length} slots filled, ${r.verdict}.`,
      casesFound: filled,
      details: { patternId: r.patternId, slots: r.slots },
    };
  }
  return {
    ...base,
    layer: null,
    summary: `Finished pallet ${r.verdict}: leaning ${r.leanDeg.toFixed(1)}°, ${r.labelsFacingOut} of ${r.outerCases} outer labels facing out.`,
    casesFound: r.outerCases,
    details: { leanDeg: r.leanDeg, outerCases: r.outerCases, labelsFacingOut: r.labelsFacingOut },
  };
}

export function matches(c: LineCheck, f: CheckFilter = {}): boolean {
  const t = Date.parse(c.capturedAt);
  return (
    (!f.kind || c.kind === f.kind) &&
    (!f.verdict || c.verdict === f.verdict) &&
    (!f.palletId || c.palletId === f.palletId) &&
    (!f.from || t >= Date.parse(f.from)) &&
    (!f.to || t < Date.parse(f.to))
  );
}

export function sampleSource(data: SampleData = buildSample()): LineSource {
  const checks = data.results.map(toCheck).toSorted((a, b) => b.capturedAt.localeCompare(a.capturedAt));
  const patternOf = (palletId: string) => {
    const layer = data.results.find((r) => r.palletId === palletId && r.kind === "layer");
    return layer?.kind === "layer" ? layer.patternId : null;
  };
  const pallets: LinePallet[] = data.pallets
    .map((p) => ({
      id: p.id,
      label: p.id,
      flow: "build" as const,
      patternId: patternOf(p.id),
      layersPlanned: p.layersPlanned,
      startedAt: p.startedAt,
      finishedAt: p.finishedAt,
      archivedAt: null, size: null, sessionId: null,
    }))
    .toSorted((a, b) => b.startedAt.localeCompare(a.startedAt));
  return {
    isSample: true,
    async listChecks(filter) {
      return checks.filter((c) => matches(c, filter));
    },
    async getCheck(id) {
      return checks.find((c) => c.id === id) ?? null;
    },
    async listPallets() {
      return pallets;
    },
    async getPallet(id) {
      return pallets.find((p) => p.id === id) ?? null;
    },
  };
}

let shared: LineSource | undefined;

/** One sample source for the whole process (the data is generated from a fixed seed). */
export function sharedSampleSource(): LineSource {
  shared ??= sampleSource();
  return shared;
}
