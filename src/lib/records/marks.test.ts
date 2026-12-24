import { describe, expect, it } from "vitest";
import type { Finding, Verdict } from "../results/types";
import { gapShare, HEAT, heatOf } from "./marks";
import { buildStack, hotspots, newestPhotos } from "./stack";
import { hotspotScene, palletScene, type Scene } from "./stack-scene";
import type { LineCheck, LinePallet } from "./types";

let n = 0;
/** A photo of 2 x 2 cases (or 2 columns by `rows`), codes 1 to 4 in reading order, with these findings. */
const photo = (palletId: string, at: number | string, findings: Finding[] = [], rows = 2): LineCheck => {
  const layer = typeof at === "number" ? at : null;
  const name = (i: number) => (layer ? `${layer}-${i + 1}` : String(i + 1));
  const verdict: Verdict = findings.some((f) => f.verdict === "fail") ? "fail" : findings.length ? "review" : "pass";
  return {
    id: `c${++n}`,
    kind: layer ? "layer" : "pallet",
    verdict,
    capturedAt: `2026-12-21T10:${String(n % 60).padStart(2, "0")}:00Z`,
    palletId,
    layer,
    summary: "",
    findings,
    casesFound: 4,
    hasPhoto: true,
    hasOverlay: true,
    sample: false,
    details: {
      ...(layer ? {} : { side: at }),
      layout: { aspect: 1, cases: Array.from({ length: 2 * rows }, (_, i) => ({ ...boxOf(i, rows), v: "pass", name: name(i) })) },
    },
  };
};
const boxOf = (i: number, rows = 2) => ({ x: (i % 2) / 2, y: Math.floor(i / 2) / rows, w: 0.5, h: 1 / rows });
const pallet = (id: string, layersPlanned = 1): LinePallet => ({
  id, label: id, flow: "build", patternId: null, layersPlanned, size: null, startedAt: "2026-12-21T09:00:00Z", finishedAt: null, archivedAt: null, sessionId: null,
});
/** Damage on case i, seen in its top left corner. */
const damage = (i: number, verdict: "review" | "fail" = "review", spot = true): Finding => {
  const b = boxOf(i);
  return { code: "damage", verdict, detail: `Case ${i + 1}: damage`, area: b, ...(spot ? { spot: { x: b.x, y: b.y, w: b.w / 3, h: b.h / 3 } } : {}) };
};
const gap = (a: string, b: string, share: number, verdict: "review" | "fail" = "review"): Finding => ({ code: "case_shifted", verdict, share, detail: `Cases ${a} and ${b} aren't flush` });

const one = (checks: LineCheck[], layers = 1) => palletScene(buildStack({ layersPlanned: layers }, checks));
const average = (checks: LineCheck[], layers = 1) => {
  const ids = [...new Set(checks.map((c) => c.palletId!))];
  return hotspotScene(hotspots(newestPhotos(ids.map((id) => pallet(id, layers)), checks), null, layers));
};
const box = (s: Scene, id: string) => s.boxes.find((b) => b.id === id)!;
const splats = (s: Scene) => s.patches.filter((p) => p.kind === "splat");
const seamsOf = (s: Scene) => s.patches.filter((p) => p.kind === "seam");
const at = (heat: number[] | null, x: number, y: number) => heat![Math.floor(y * HEAT) * HEAT + Math.floor(x * HEAT)];

describe("one pallet", () => {
  it("splashes damage on the face it was seen on, where the photo shows it, and the case stays green", () => {
    const s = one([photo("A", 1, [damage(3)])]);
    expect(box(s, "L1c3")).toMatchObject({ tone: "pass", layer: 0, pick: { status: "Review", tone: "review" } });
    expect(box(s, "L1c0").tone).toBe("pass");
    expect(s.patches).toHaveLength(1);
    expect(s.patches[0]).toMatchObject({ id: "L1c3-damage-top", kind: "splat", face: "top", tone: "review", strength: 1, layer: 0, x: box(s, "L1c3").x });
    expect(at(s.patches[0].heat, 0.1, 0.1)).toBe(1);
    expect(at(s.patches[0].heat, 0.9, 0.9)).toBe(0);
  });

  it("puts what a side photo found on the case behind it", () => {
    // Seen facing the right side, the bottom left case of 2 rows is layer 1's front right.
    const s = one([photo("A", 1), photo("A", 2), photo("A", "right", [damage(2, "fail")])], 2);
    expect(s.patches.map((p) => [p.id, p.tone])).toEqual([["L1c3-damage-right", "fail"]]);
    expect(box(s, "L1c3")).toMatchObject({ tone: "pass", pick: { status: "Fail" } });
    expect(box(s, "L1c3").pick!.lines.join(" ")).toContain("Right side: Case 3: damage");
    expect(s.boxes.filter((b) => b.id.startsWith("rightm"))).toEqual([]);
  });

  it("glows a gap once along the edge where the cases meet, and down the side it reaches, whichever photos show it", () => {
    const narrow = one([photo("A", 1, [gap("1-3", "1-4", 0.05)])]);
    const both = one([photo("A", 1, [gap("1-3", "1-4", 0.05)]), photo("A", "front", [gap("1", "2", 0.1, "fail")], 1)]);
    const lines = (s: Scene) => s.boxes.filter((b) => b.id.startsWith("gap-"));
    expect(lines(narrow).map((b) => [b.id, b.tone, b.layer, b.pick?.title])).toEqual([["gap-L1c2-L1c3", "review", 0, "Gap between 1-3 and 1-4"]]);
    expect(lines(narrow)[0].x).toBeCloseTo(0); // between the two
    expect(lines(narrow)[0].z).toBeGreaterThan(0); // front row only
    // Front to back along the top, and down the front, which it reaches; not the back, which it doesn't.
    const glow = seamsOf(narrow);
    expect(glow.map((p) => [p.face, p.of, p.tone, p.layer])).toEqual([["top", "gap-L1c2-L1c3", "review", 0], ["front", "gap-L1c2-L1c3", "review", 0]]);
    expect(glow[0]).toMatchObject({ across: "u", x: expect.closeTo(0) });
    expect(glow[0].h).toBeGreaterThan(glow[0].w); // a band along the edge
    expect(glow[1].z).toBeGreaterThan(box(narrow, "L1c3").z + box(narrow, "L1c3").sz / 2);
    expect(lines(both).map((b) => b.tone)).toEqual(["fail"]);
    expect(seamsOf(both).map((p) => p.tone)).toEqual(["fail", "fail"]);
    expect([box(narrow, "L1c2").tone, box(narrow, "L1c3").tone, box(narrow, "L1c0").tone]).toEqual(["pass", "pass", "pass"]);
  });

  it("glows a gap between a front and a back case left to right, down the side it reaches", () => {
    const s = one([photo("A", 1, [gap("1-2", "1-4", 0.05)])]);
    expect(seamsOf(s).map((p) => [p.face, p.across])).toEqual([["top", "v"], ["right", "u"]]);
    expect(seamsOf(s)[0].w).toBeGreaterThan(seamsOf(s)[0].h);
  });

  it("colours the whole case for a problem of the whole of it, with a sign for what", () => {
    const s = one([photo("A", 1, [{ code: "case_rotated", verdict: "review", detail: "Case 1-1's front sits 5.0° off" }, { code: "top_bulging", verdict: "fail", detail: "Case 1-2 bulges" }])]);
    expect(box(s, "L1c0")).toMatchObject({ tone: "review", signs: [{ kind: "turned", tone: "review" }] });
    expect(box(s, "L1c1")).toMatchObject({ tone: "fail", signs: [] });
  });

  it("outlines a planned slot with no case in it", () => {
    const s = one([photo("A", 1, [{ code: "case_missing", verdict: "fail", detail: "Slot 9 is empty", slot: 9 }])]);
    expect(s.boxes.filter((b) => b.outline).map((b) => [b.tone, b.layer, b.pick?.status])).toEqual([["fail", 0, "Fail"]]);
  });

  it("puts every part of a layer in that layer, and the top's name on the top layer", () => {
    const s = one([photo("A", 1, [gap("1-1", "1-2", 0.05)]), photo("A", 2, [damage(0)])], 3);
    expect(s.boxes.filter((b) => /^L\d/.test(b.id) || b.id.startsWith("gap-")).map((b) => [b.id.slice(0, 2), b.layer])).toEqual(
      expect.arrayContaining([["L1", 0], ["L2", 1], ["L3", 2], ["ga", 0]]),
    );
    expect(s.boxes.filter((b) => b.id.startsWith("band-")).every((b) => b.layer === undefined)).toBe(true);
    expect(s.patches.map((p) => p.layer)).toEqual([1, 0, 0]);
    expect(s.tags.find((t) => t.id === "tag-top")?.layer).toBe(2);
  });
});

describe("the average of several pallets", () => {
  it("adds up where damage was seen, as strong as how many pallets had it, coloured by how many failed", () => {
    const corner = { ...damage(0), spot: { x: 0.4, y: 0.4, w: 0.1, h: 0.1 } };
    const s = average([photo("A", 1, [damage(0)]), photo("B", 1, [damage(0)]), photo("C", 1, [corner]), photo("D", 1)]);
    expect(s.patches.map((p) => [p.id, p.tone, p.strength, p.layer])).toEqual([["L1z0-0-damage-top", "review", 0.75, 0]]);
    const { heat } = s.patches[0];
    expect([at(heat, 0.1, 0.1), at(heat, 0.9, 0.9), at(heat, 0.5, 0.5)]).toEqual([1, 0.5, 0]); // two of them, one, none
    expect(box(s, "L1z0-0")).toMatchObject({ tone: "pass", label: "1-1 · 75%", pick: { status: "3 of 4 pallets (75%)", tone: "review" } });
    expect(box(s, "L1z0-0").strength).toBeUndefined();
    expect(average([photo("A", 1, [damage(0, "fail")]), photo("B", 1)]).patches[0].tone).toBe("fail");
  });

  it("marks the whole face when no photo saved where the damage was", () => {
    expect(splats(average([photo("A", 1, [damage(0, "review", false)])]))[0].heat).toBeNull();
    // One known spot is better than none.
    expect(splats(average([photo("A", 1, [damage(0, "review", false)]), photo("B", 1, [damage(0)])]))[0].heat).not.toBeNull();
  });

  it("averages a gap's width over the pallets that had it, and counts it out of all of them", () => {
    const s = average([photo("A", 1, [gap("1-1", "1-2", 0.04)]), photo("B", 1, [gap("1-1", "1-2", 0.06)]), photo("C", 1)]);
    const lines = s.boxes.filter((b) => b.id.startsWith("gap-"));
    expect(lines.map((b) => [b.pick?.title, b.pick?.status, b.pick?.lines.at(-1)])).toEqual([
      ["Gap between 1-1 and 1-2", "2 of 3 pallets (67%)", "5.0% of a case's width on average where there was one."],
    ]);
    // The glow is as strong, and as wide, as how often.
    const rare = average([photo("A", 1, [gap("1-1", "1-2", 0.05)]), ...["B", "C", "D", "E"].map((p) => photo(p, 1))]);
    expect(seamsOf(s).map((p) => [p.face, p.strength.toFixed(2)])).toEqual([["top", "0.67"], ["back", "0.67"]]);
    expect(seamsOf(rare)[0].strength).toBeCloseTo(0.2);
    expect(seamsOf(rare)[0].w).toBeLessThan(seamsOf(s)[0].w);
  });

  it("colours a case for a problem of the whole of it, nearer green the fewer pallets had it", () => {
    const turned: Finding = { code: "case_rotated", verdict: "review", detail: "Case 1-1's front sits 5.0° off" };
    const s = average([photo("A", 1, [turned]), photo("B", 1), photo("C", 1), photo("D", 1)]);
    expect(box(s, "L1z0-0")).toMatchObject({ tone: "review", strength: 0.25, signs: [{ kind: "turned", tone: "review" }] });
  });

  it("puts a gap seen from the side between the two cases there, and one pallet's two photos count once", () => {
    // The left side seen facing it starts at the back: cases 1-1 and 1-3.
    const s = average([photo("A", 1), photo("A", "left", [gap("1", "2", 0.05)], 1), photo("B", 1, [gap("1-1", "1-2", 0.05)]), photo("B", "back", [gap("1", "2", 0.05)], 1)]);
    expect(s.boxes.filter((b) => b.id.startsWith("gap-")).map((b) => [b.pick?.title, b.pick?.status])).toEqual([
      ["Gap between 1-1 and 1-2", "1 of 2 pallets (50%)"],
      ["Gap between 1-1 and 1-3", "1 of 2 pallets (50%)"],
    ]);
  });

  it("says what was found and from where", () => {
    const s = average([photo("A", 1, [damage(2), gap("1-3", "1-4", 0.05)]), photo("B", 1)]);
    expect(box(s, "L1z1-0").pick!.lines).toEqual(expect.arrayContaining(["Damage on 1, a gap beside it on 1.", "Found from above in 1 of 2."]));
  });
});

describe("heatOf and gapShare", () => {
  it("covers at least one square for a tiny spot", () => {
    expect(heatOf([{ x: 0.5, y: 0.5, w: 0.001, h: 0.001 }]).filter((v) => v > 0).length).toBeGreaterThan(0);
    expect(heatOf([]).every((v) => v === 0)).toBe(true);
  });
  it("reads a gap's width from an older check's text", () => {
    const f = (detail: string): Finding => ({ code: "case_shifted", verdict: "review", detail });
    expect(gapShare(f("Cases 2-1 and 2-2 aren't flush: 4.3% of a case width between their fronts (limit 4%)"))).toBeCloseTo(0.043);
    expect(gapShare(f("Slot 3: 20 mm from its planned spot"))).toBeNull();
  });
});
