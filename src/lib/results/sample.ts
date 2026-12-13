/**
 * Sample data: one simulated night shift, so the dashboard has something to show before real
 * captures exist. It is generated, not hand-written: measurements are drawn with a fixed random
 * seed (the same every run), a few faults are injected on purpose, and every verdict comes from
 * the real rules in judge.ts. Everything here is marked `sample: true` and has no photo.
 */
import type { CaseCheck, CaseMeasurements, CheckResult, LayerCheck, Pallet, PalletCheck, Side, Sku, SlotMeasurement } from "./types";
import { combine, judgeCase, judgeLayer, judgePallet } from "./judge";
import { type PalletPattern, type Rect, interlockedTen, layerPattern } from "./patterns";

export const SAMPLE_SKU: Sku = {
  id: "SKU-1042",
  name: "Sample case 400 × 300 × 250 mm",
  lengthMm: 400,
  widthMm: 300,
  heightMm: 250,
  labelSide: "front",
};

/** Small, fast, seeded random numbers (mulberry32), so the sample is identical every run. */
export function seededRandom(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gaussian(rand: () => number, sd: number): number {
  const u = Math.max(rand(), 1e-12);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rand()) * sd;
}

/** Slots whose case touches the outside of the case block: their labels are seen on the finished pallet. */
export function outerSlots(slots: readonly Rect[]): number[] {
  const minX = Math.min(...slots.map((r) => r.x));
  const minY = Math.min(...slots.map((r) => r.y));
  const maxX = Math.max(...slots.map((r) => r.x + r.w));
  const maxY = Math.max(...slots.map((r) => r.y + r.h));
  const eps = 0.5;
  return slots
    .map((r, i) => ({ r, slot: i + 1 }))
    .filter(({ r }) => r.x - minX < eps || r.y - minY < eps || maxX - (r.x + r.w) < eps || maxY - (r.y + r.h) < eps)
    .map(({ slot }) => slot);
}

interface Shift {
  palletIds: string[];
  layersPerPallet: number;
  /** Cases placed on the last pallet so far; it is still being built. */
  lastPalletCases: number;
  start: string;
}

const SHIFT: Shift = {
  palletIds: ["P-1001", "P-1002", "P-1003"],
  layersPerPallet: 5,
  lastPalletCases: 24,
  start: "2026-12-11T23:00:00.000Z",
};

export interface SampleData {
  skus: Sku[];
  pallets: Pallet[];
  results: CheckResult[];
  pattern: PalletPattern;
}

export function buildSample(seed = 1042, shift: Shift = SHIFT): SampleData {
  const rand = seededRandom(seed);
  const pattern = interlockedTen();
  const sku = SAMPLE_SKU;
  const results: CheckResult[] = [];
  const pallets: Pallet[] = [];
  let clock = Date.parse(shift.start);
  const tick = (minS: number, maxS: number) => {
    clock += Math.round((minS + rand() * (maxS - minS)) * 1000);
    return new Date(clock).toISOString();
  };
  const sides: Side[] = ["back", "left", "right"];

  function measureCase(): CaseMeasurements {
    const m: CaseMeasurements = {
      lengthMm: sku.lengthMm + gaussian(rand, 2),
      widthMm: sku.widthMm + gaussian(rand, 2),
      tapeOffsetMm: gaussian(rand, 1.3),
      tapeAngleDeg: gaussian(rand, 0.6),
      bulgeMm: Math.abs(gaussian(rand, 1.5)),
      labelSide: sku.labelSide,
      barcode: `0${Math.floor(rand() * 1e11)}`.padStart(12, "0"),
      damageScore: Math.min(1, Math.abs(gaussian(rand, 0.08))),
    };
    // About one case in twelve gets a fault, the kind a sealer or a conveyor actually causes.
    if (rand() < 1 / 12) {
      const fault = Math.floor(rand() * 8);
      if (fault === 0) m.tapeOffsetMm = (rand() < 0.5 ? -1 : 1) * (5 + rand() * 6);
      if (fault === 1) m.tapeAngleDeg = (rand() < 0.5 ? -1 : 1) * (3 + rand() * 3);
      if (fault === 2) m.bulgeMm = 6 + rand() * 6;
      if (fault === 3) m.damageScore = 0.4 + rand() * 0.5;
      if (fault === 4) m.labelSide = null;
      if (fault === 5) m.labelSide = sides[Math.floor(rand() * sides.length)];
      if (fault === 6) m.barcode = null;
      if (fault === 7) m.widthMm = sku.widthMm - (10 + rand() * 10);
    }
    return m;
  }

  shift.palletIds.forEach((palletId, p) => {
    const isLast = p === shift.palletIds.length - 1;
    const perLayer = pattern.layers[0].slots.length;
    const casesToPlace = isLast ? shift.lastPalletCases : shift.layersPerPallet * perLayer;
    const startedAt = tick(30, 60);
    let seq = 0;
    let placed = 0;

    for (let layer = 1; layer <= shift.layersPerPallet && placed < casesToPlace; layer++) {
      const lp = layerPattern(pattern, layer);
      const slotCases: (string | null)[] = [];
      for (let slot = 1; slot <= lp.slots.length && placed < casesToPlace; slot++) {
        // Keep checking cases until one is good enough to stack; rejected ones are diverted.
        for (;;) {
          seq++;
          const measurements = measureCase();
          const findings = judgeCase(measurements, sku);
          const verdict = combine(findings);
          const stacked = verdict !== "fail";
          const c: CaseCheck = {
            id: `c-${palletId.slice(2)}-${String(seq).padStart(3, "0")}`,
            kind: "case",
            verdict,
            capturedAt: tick(14, 26),
            photo: null,
            findings,
            palletId,
            sample: true,
            skuId: sku.id,
            placedAt: stacked ? { layer, slot } : null,
            measurements,
          };
          results.push(c);
          if (stacked) {
            slotCases.push(c.id);
            placed++;
            break;
          }
        }
      }
      if (slotCases.length < lp.slots.length) break; // layer still being built

      // The layer from above. Usually tidy; now and then the robot leaves a case shifted or turned.
      const slots: SlotMeasurement[] = slotCases.map((caseId, i) => ({
        slot: i + 1,
        present: true,
        dxMm: gaussian(rand, 3),
        dyMm: gaussian(rand, 3),
        rotationDeg: gaussian(rand, 0.8),
        caseId,
      }));
      if (rand() < 0.3) {
        const s = slots[Math.floor(rand() * slots.length)];
        if (rand() < 0.6) {
          const r = lp.slots[s.slot - 1];
          const outward = r.y < pattern.pallet.widthMm / 2 ? -1 : 1;
          s.dyMm = outward * (18 + rand() * 22);
        } else {
          s.rotationDeg = (rand() < 0.5 ? -1 : 1) * (5 + rand() * 6);
        }
      }
      const findings = judgeLayer(slots, lp, pattern.pallet);
      const l: LayerCheck = {
        id: `l-${palletId.slice(2)}-${layer}`,
        kind: "layer",
        verdict: combine(findings),
        capturedAt: tick(5, 10),
        photo: null,
        findings,
        palletId,
        sample: true,
        layer,
        patternId: pattern.id,
        slots,
      };
      results.push(l);
    }

    let finishedAt: string | null = null;
    if (!isLast) {
      const leanDeg = gaussian(rand, 0.5);
      const outerCases = pattern.layers.reduce((n, lp, i) =>
        n + outerSlots(lp.slots).length * Math.ceil((shift.layersPerPallet - i) / pattern.layers.length), 0);
      const labelsFacingOut = outerCases - (rand() < 0.3 ? 1 : 0);
      const findings = judgePallet(leanDeg, outerCases, labelsFacingOut);
      finishedAt = tick(20, 40);
      const pc: PalletCheck = {
        id: `p-${palletId.slice(2)}`,
        kind: "pallet",
        verdict: combine(findings),
        capturedAt: finishedAt,
        photo: null,
        findings,
        palletId,
        sample: true,
        leanDeg,
        outerCases,
        labelsFacingOut,
      };
      results.push(pc);
      tick(240, 360); // pallet swap
    }
    pallets.push({ id: palletId, skuId: sku.id, layersPlanned: shift.layersPerPallet, startedAt, finishedAt });
  });

  return { skus: [sku], pallets, results, pattern };
}
