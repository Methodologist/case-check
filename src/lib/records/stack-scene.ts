/**
 * Stack models (stack.ts) as plain boxes for the 3D view: one pallet's cases coloured by their
 * check, or the zones of every layer and side coloured by how often they had problems. Plain data,
 * so a server page can work it out and hand it to the browser.
 *
 * Units are metres on a 48 x 40 inch pallet. x runs along the pallet's length (left to right from
 * the front), y is up, z runs from the back (-) to the front (+), so the front side faces +z.
 */
import type { Verdict } from "../results/types";
import type { CaseSize } from "./types";
import { heatOf, type CaseMarks, type CaseTally, type MarkFace, type Problem, type ZoneCount } from "./marks";
import { gridOf, outerSides, worse, zoneOf, type Hotspots, type StackCase, type StackModel, type StackView, type ZoneMap } from "./stack";
import { FACE_LABEL, FACES, type Face } from "./verification";

export type Tone = "pass" | "review" | "fail" | "none" | "pallet" | "empty";

export interface Pick {
  title: string;
  /** e.g. "Fail" or "3 of 12 photos" */
  status: string;
  tone: Tone;
  lines: string[];
  href?: string;
}

export interface SceneBox {
  id: string;
  /** Centre. */
  x: number;
  y: number;
  z: number;
  /** Size. */
  sx: number;
  sy: number;
  sz: number;
  tone: Tone;
  pick?: Pick;
  /** A short text shown on the box: a case's number, and on averages the share of pallets with a problem there. */
  label?: string;
  /** Shown beside the label: the case is turned, or off its planned slot. */
  signs?: { kind: "turned" | "shifted"; tone: Tone }[];
  /** Only its edges, for a case that isn't there. */
  outline?: boolean;
  /** The layer it belongs to, from 0 at the bottom: tapping it pulls that layer out. */
  layer?: number;
  /**
   * How often, 0 to 1, for a case coloured by a problem: drawn that far from green towards its tone, so a
   * case with a problem on few pallets stays nearly green. Full colour when not given.
   */
  strength?: number;
}

/**
 * A name for one camera angle, floating beside the stack: "Front · Pass" on the floor in front of
 * the front side, "Top · 3 of 3 layers" above the stack.
 */
export interface SceneTag {
  id: string;
  /** The angle: "Front", "Right", "Back", "Left" or "Top". */
  text: string;
  /** How that angle went, e.g. "Pass", "No photo", "12 photos". */
  note: string;
  x: number;
  y: number;
  z: number;
  /** Which way the angle looks out (a side's outward direction, or up): shown only while that side can be seen. */
  facing: [number, number, number];
  /** Moves with this layer when it is pulled out. */
  layer?: number;
}

/**
 * Something drawn flat on a face: a damage splat where it was seen, or the glow along the edge where two
 * cases meet that marks a gap between them.
 */
export interface ScenePatch {
  id: string;
  kind: "splat" | "seam";
  face: MarkFace;
  /** The middle of the patch. */
  x: number;
  y: number;
  z: number;
  /** Its size, as seen facing it. */
  w: number;
  h: number;
  tone: Tone;
  /** How often, 0 to 1 (1 on a single pallet): drawn stronger the more often. */
  strength: number;
  /** Splat: HEAT x HEAT shares from the face's top left (heatOf); null: somewhere on this face, the spot wasn't saved. */
  heat: number[] | null;
  /** Seam: which way the glow fades out from the edge, across its width (u) or its height (v). */
  across?: "u" | "v";
  /** Seam: the gap's box, whose details a tap on the glow shows. */
  of?: string;
  layer?: number;
}

export interface Scene {
  boxes: SceneBox[];
  patches: ScenePatch[];
  tags: SceneTag[];
  /** Top of the stack, for aiming the camera. */
  height: number;
  /** One layer's height: measured from the side photos where they agree (layerHeight), else LAYER_H. */
  layerH: number;
  /** Where the cases' height came from, in a sentence, shown under the view. */
  heightNote?: string;
}

export const PALLET = { length: 1.219, width: 1.016, base: 0.14 } as const;

/** Length (x) and width (z) of the drawn layers. */
export interface Footprint {
  L: number;
  W: number;
}

/**
 * The layers drawn in the shape the camera saw (width over depth), with the longer side the
 * length of a pallet; a 48 x 40 inch pallet when no photo saved its cases' positions.
 */
export function footprint(aspect: number | null): Footprint {
  if (!aspect || !Number.isFinite(aspect)) return { L: PALLET.length, W: PALLET.width };
  const a = Math.min(3, Math.max(1 / 3, aspect));
  return a >= 1 ? { L: PALLET.length, W: PALLET.length / a } : { L: PALLET.length * a, W: PALLET.length };
}

const middle = (vs: number[]) => {
  const s = vs.toSorted((a, b) => a - b);
  return s.length ? s[Math.floor(s.length / 2)] : null;
};
/** A layer's height when no side photo measured it. */
export const LAYER_H = 0.28;
/** Side photos whose layer heights are further apart than this (largest over smallest) disagree, and none is used. */
const AGREE = 1.3;
/** A measured layer is kept within these, so one odd photo can't flatten the stack or make a tower of it. */
const LAYER_RANGE = { min: 0.04, max: 0.8 } as const;

export interface LayerHeight {
  layerH: number;
  measured: boolean;
  note: string;
}

const GUESS = "Case height is a standard guess";
const FROM_BESIDE = "A side photo has to be taken from beside the stack, level with its middle: from above it shows the tops, not the height.";

/**
 * How tall one layer is: from the cases' size where the owner set it (realSize, which draws the pallet at its real
 * size and notes when the photos disagree with it), else from the side photos. The layer photos give the cases' width and depth; a side photo gives
 * the shape of that side (width over height). The front and back are as wide as the drawn layer is long, the left
 * and right as wide as it is deep, so each side's photo gives the stack's height, and with its rows of cases one
 * layer's. A photo is only used when it shows as many rows as the pallet has layers, and as many cases across as
 * the layers do on that side; and only when the sides agree, so photos taken from above (which show the tops at a
 * quarter turn) don't squash the stack. Otherwise LAYER_H, saying why.
 */
export function layerHeight(model: { layers: StackModel["layers"]; sides: StackModel["sides"] }, fp: Footprint, caseSize?: CaseSize | null): LayerHeight {
  if (!caseSize) return sideHeight(model, fp);
  // fp is the real footprint (realSize) here, in metres, so a measured side's height is in metres too.
  const photos = sideHeight(model, fp);
  const layerH = caseSize.heightMm / 1000;
  const notes = [sizeNote(caseSize)];
  const advice = orient(topShape(model.layers), caseSize) ?? facing(topAcross(model.layers), caseSize);
  if (advice) notes.push(advice);
  if (photos.measured && Math.max(photos.layerH, layerH) / Math.min(photos.layerH, layerH) > AGREE) {
    notes.push(`The side photos measure the cases ${(photos.layerH / layerH).toFixed(1)} times as tall as that: check the height.`);
  }
  return { layerH, measured: true, note: notes.join(" ") };
}

const medianOf = (vs: number[]) => {
  const s = vs.toSorted((a, b) => a - b);
  return s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2;
};

/** How long the cases' tops look against how wide, from above, in the layer photos (their middle); null with none. */
function topShape(layers: StackModel["layers"]): number | null {
  const seen = layers.flatMap((v) =>
    v?.placement === "measured" && v.aspect ? v.cases.map((k) => Math.max(k.w * v.aspect!, k.h) / Math.min(k.w * v.aspect!, k.h)).filter((x) => Number.isFinite(x) && x > 0) : [],
  );
  return seen.length ? medianOf(seen) : null;
}

const fit = (shape: number, a: number, b: number) => Math.abs(Math.log(Math.max(a, b) / Math.min(a, b) / shape));

const sizeNote = (c: CaseSize) => `Cases drawn at the case size set: ${c.lengthMm} × ${c.widthMm} × ${c.heightMm} mm (length × width × height, as they sit).`;

/**
 * Whether the cases sit the way the size was typed: a case's label gives its three sides, not which one stands up, but
 * the layer photos show the shape of the tops. The size is drawn as typed, so every change shows; when the tops are
 * clearly another pair of its sides, this says which order to type, or that no side is that shape. Null when it fits.
 */
export function orient(shape: number | null, c: CaseSize): string | null {
  if (!shape) return null;
  const [a, b, h] = [c.lengthMm, c.widthMm, c.heightMm];
  if (Math.exp(fit(shape, a, b)) <= AGREE) return null;
  const seen = `From above, the cases look ${shape.toFixed(1)} times as long as they are wide`;
  const other = [
    { top: [a, h], up: b },
    { top: [b, h], up: a },
  ].toSorted((x, y) => fit(shape, x.top[0], x.top[1]) - fit(shape, y.top[0], y.top[1]))[0];
  if (Math.exp(fit(shape, other.top[0], other.top[1])) > AGREE) return `${seen}, but no side of the size set is that shape: check the size.`;
  const [l, w] = other.top.toSorted((x, y) => y - x);
  return `${seen}, like their ${l} × ${w} mm side: if they stand on it, enter ${l} × ${w} × ${other.up} mm.`;
}

/**
 * An average of many pallets at its real size: its grid of cases, each the case size set as typed. With how the case
 * tops look in the photos (their shape over the grid), long side to short and across over front to back.
 */
function realGrid(h: Hotspots, c: CaseSize): { fp: Footprint; shape: number | null; across: number | null } {
  const rows = h.layers[0]?.zones.length ?? 1;
  const cols = h.layers[0]?.zones[0]?.length ?? 1;
  const each = h.aspect ? (h.aspect * rows) / cols : null;
  return { fp: { L: (cols * c.lengthMm) / 1000, W: (rows * c.widthMm) / 1000 }, shape: each === null ? null : Math.max(each, 1 / each), across: each };
}

/**
 * The pallet drawn at its real size, in metres, from the cases' known size: vision says where each case is and which
 * way it lies, the size set says how big it is: its length across the front and width front to back, as typed, except
 * a case lying the other way to most of its layer (turned), which gets them swapped. So each case gives millimetres
 * per unit of its photo both ways, and
 * with the photo's shape the layer's real length and depth. With no layer photo, the default pallet.
 */
export function realSize(layers: StackModel["layers"], c: CaseSize): Footprint {
  const lengths: number[] = [];
  const depths: number[] = [];
  for (const v of layers) {
    const g = v && layerGrid(v);
    if (!v || !g) continue;
    if (g.clean) {
      lengths.push(g.cols.n * c.lengthMm);
      depths.push(g.rows.n * c.widthMm);
      continue;
    }
    const a = v.aspect!;
    const across = v.cases.map((k, n) => (g.turned[n] ? c.widthMm : c.lengthMm) / (k.w * a));
    const deep = v.cases.map((k, n) => (g.turned[n] ? c.lengthMm : c.widthMm) / k.h);
    lengths.push(a * medianOf(across));
    depths.push(medianOf(deep));
  }
  return lengths.length ? { L: medianOf(lengths) / 1000, W: medianOf(depths) / 1000 } : { L: PALLET.length, W: PALLET.width };
}

/** Which band of a row of centres each falls in: a new band wherever the step is over half a case. */
function bands(centres: number[], size: number): { n: number; of: number[] } {
  const order = centres.map((v, k) => [v, k]).toSorted((x, y) => x[0] - y[0]);
  const of: number[] = Array(centres.length).fill(0);
  let n = 0;
  order.forEach(([v, k], m) => {
    if (m > 0 && v - order[m - 1][0] > size / 2) n++;
    of[k] = n;
  });
  return { n: centres.length ? n + 1 : 0, of };
}

/**
 * A measured layer's cases as a grid: which are turned (lying the other way to most of them in the photo), the
 * column and row each is in, and whether it is a clean grid (every cell one case, none turned).
 */
function layerGrid(v: StackView): { turned: boolean[]; cols: ReturnType<typeof bands>; rows: ReturnType<typeof bands>; clean: boolean } | null {
  if (v.placement !== "measured" || !v.aspect || !v.cases.length || v.cases.some((k) => !(k.w > 0 && k.h > 0))) return null;
  const a = v.aspect;
  const most = medianOf(v.cases.map((k) => Math.log((k.w * a) / k.h))) >= 0;
  const turned = v.cases.map((k) => k.w * a >= k.h !== most);
  const cols = bands(v.cases.map((k) => k.x + k.w / 2), medianOf(v.cases.map((k) => k.w)));
  const rows = bands(v.cases.map((k) => k.y + k.h / 2), medianOf(v.cases.map((k) => k.h)));
  const cells = new Set(v.cases.map((_, k) => `${cols.of[k]},${rows.of[k]}`));
  const clean = !turned.some(Boolean) && cells.size === v.cases.length && cols.n * rows.n === v.cases.length;
  return { turned, cols, rows, clean };
}

/**
 * Each case of a measured layer at exactly the case size set (length and width the other way when turned): on a clean
 * grid in its cell, so the rows and columns line up; otherwise centred where the photo found it. Null to draw the
 * photo's own boxes (no case size, or no positions saved).
 */
function placeCases(v: StackView, c: CaseSize | null | undefined, { L, W }: Footprint): { x: number; z: number; sx: number; sz: number }[] | null {
  const g = c ? layerGrid(v) : null;
  if (!c || !g) return null;
  return v.cases.map((k, n) => {
    const [sx, sz] = g.turned[n] ? [c.widthMm / 1000, c.lengthMm / 1000] : [c.lengthMm / 1000, c.widthMm / 1000];
    const x = g.clean ? -L / 2 + (g.cols.of[n] + 0.5) * sx : -L / 2 + (k.x + k.w / 2) * L;
    const z = g.clean ? -W / 2 + (g.rows.of[n] + 0.5) * sz : -W / 2 + (k.y + k.h / 2) * W;
    return { x, z, sx: shrink(sx), sz: shrink(sz) };
  });
}

/** How wide the layer photos' cases look across against front to back, the most of them (their middle); null with none. */
function topAcross(layers: StackModel["layers"]): number | null {
  const seen = layers.flatMap((v) => (v?.placement === "measured" && v.aspect ? v.cases.map((k) => (k.w * v.aspect!) / k.h).filter((x) => Number.isFinite(x) && x > 0) : []));
  return seen.length ? Math.exp(medianOf(seen.map(Math.log))) : null;
}

/** Shapes nearer square than this don't say which way a case faces. */
const FACING = 1.15;

/** When the photos show most cases facing the other way to the length and width typed: which way to swap them. */
function facing(across: number | null, c: CaseSize): string | null {
  if (!across || Math.max(across, 1 / across) < FACING || Math.max(c.lengthMm, c.widthMm) / Math.min(c.lengthMm, c.widthMm) < FACING) return null;
  if (across >= 1 === c.lengthMm >= c.widthMm) return null;
  return `The layer photos show most cases with their ${across >= 1 ? "longer" : "shorter"} side across the front: swap length and width to match.`;
}

/** One layer's height from the side photos alone (see layerHeight). */
function sideHeight(model: { layers: StackModel["layers"]; sides: StackModel["sides"] }, { L, W }: Footprint): LayerHeight {
  const n = model.layers.length;
  const top = model.layers.find((v) => v?.placement === "measured");
  const tops = top ? gridOf(top.cases) : null;
  const heights: { face: Face; h: number }[] = [];
  const skipped: string[] = [];
  for (const face of FACES) {
    const v = model.sides[face];
    const grid = v?.placement === "measured" && v.aspect ? gridOf(v.cases) : null;
    if (!v?.aspect || !grid) continue;
    const name = FACE_LABEL[face].toLowerCase();
    const lengthwise = face === "front" || face === "back";
    const across = tops && (lengthwise ? tops.cols : tops.rows);
    if (grid.rows !== n) skipped.push(`the ${name} photo shows ${plural(grid.rows, "row")} of cases, the pallet has ${plural(n, "layer")}`);
    else if (across && grid.cols !== across) skipped.push(`the ${name} photo shows ${grid.cols} cases across, the layers ${across}`);
    else heights.push({ face, h: (lengthwise ? L : W) / v.aspect / grid.rows });
  }
  const why = skipped.length ? `: ${skipped.join("; ")}.` : ".";
  if (!heights.length) return { layerH: LAYER_H, measured: false, note: skipped.length ? `${GUESS}${why} ${FROM_BESIDE}` : `${GUESS}: no side photo with its cases found has been saved.` };
  const sorted = heights.toSorted((a, b) => a.h - b.h);
  const [low, high] = [sorted[0], sorted.at(-1)!];
  if (high.h / low.h > AGREE) {
    const times = (high.h / low.h).toFixed(1);
    return {
      layerH: LAYER_H,
      measured: false,
      note: `${GUESS}: the side photos disagree (the ${FACE_LABEL[high.face].toLowerCase()} photo makes the cases ${times} times as tall as the ${FACE_LABEL[low.face].toLowerCase()} photo does). ${FROM_BESIDE}`,
    };
  }
  const mid = sorted.length % 2 ? sorted[(sorted.length - 1) / 2].h : (sorted[sorted.length / 2 - 1].h + sorted[sorted.length / 2].h) / 2;
  const names = heights.map((k) => FACE_LABEL[k.face].toLowerCase());
  const list = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0];
  return {
    layerH: Math.min(LAYER_RANGE.max, Math.max(LAYER_RANGE.min, mid)),
    measured: true,
    note: `Case height measured from the ${list} ${names.length > 1 ? "photos" : "photo"}${skipped.length ? ` (not used: ${skipped.join("; ")})` : ""}.`,
  };
}
/** Space left between neighbouring boxes, so each case reads as its own block. */
const GAP = 0.014;
/** How far marks stand off a side, so they don't flicker into it. */
const OFF = 0.008;
/** A side photo's problem with no case drawn behind it is a raised patch this share of the case's size. */
const MARK = 0.55;
/** A gap's line in the crack: at least this thick, so a narrow one still shows, and at most this. */
const LINE = { min: 0.018, max: 0.06 };
/** The glow along a gap's edge, across both cases: this wide when it happened rarely, up to this when always. */
const SEAM = { min: 0.1, max: 0.3 };
/** How far in from the stack's side a gap's end still counts as reaching it, as a share of that side. */
const REACH = 0.15;

const VERDICT_WORD: Record<Verdict, string> = { pass: "Pass", review: "Review", fail: "Fail" };
const PLACEMENT_NOTE = {
  measured: "Cases drawn where the camera found them.",
  planned: "Cases drawn at their planned slots, moved by the measured offset.",
  approximate: "An older photo: case positions weren't saved, so problems are marked where they were seen in the photo.",
} as const;

const shrink = (size: number) => Math.max(size - GAP, size * 0.6);

/** Where a side's u (0 left to 1 right, facing it) lands, and which way the side faces. */
function onFace(face: Face, u: number, w: number, { L, W }: Footprint) {
  switch (face) {
    case "front":
      return { x: -L / 2 + (u + w / 2) * L, z: W / 2 + OFF, sx: shrink(w * L), sz: 0.01 };
    case "back":
      return { x: L / 2 - (u + w / 2) * L, z: -W / 2 - OFF, sx: shrink(w * L), sz: 0.01 };
    case "right":
      return { x: L / 2 + OFF, z: W / 2 - (u + w / 2) * W, sx: 0.01, sz: shrink(w * W) };
    case "left":
      return { x: -L / 2 - OFF, z: -W / 2 + (u + w / 2) * W, sx: 0.01, sz: shrink(w * W) };
  }
}

/** How far a side's name sits out from the pallet, on the floor. */
const TAG_OUT = 0.2;

/** A side's name on the floor in front of it, and the top's name above the stack. */
function faceTag(face: Face, note: string, { L, W }: Footprint): SceneTag {
  const at = {
    front: { x: 0, z: W / 2 + TAG_OUT, facing: [0, 0, 1] },
    back: { x: 0, z: -W / 2 - TAG_OUT, facing: [0, 0, -1] },
    right: { x: L / 2 + TAG_OUT, z: 0, facing: [1, 0, 0] },
    left: { x: -L / 2 - TAG_OUT, z: 0, facing: [-1, 0, 0] },
  }[face] as { x: number; z: number; facing: [number, number, number] };
  return { id: `tag-${face}`, text: face[0].toUpperCase() + face.slice(1), note, y: 0.01, ...at };
}
/** Just above the stack's front left corner: clear of the cases' numbers, and in sight from above. */
const topTag = (note: string, height: number, { L, W }: Footprint, layers: number): SceneTag => ({
  id: "tag-top",
  ...(layers ? { layer: layers - 1 } : {}),
  text: "Top",
  note,
  x: -L / 2,
  y: height + 0.1,
  z: W / 2,
  facing: [0, 1, 0],
});

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function palletBase(boxes: SceneBox[], { L, W }: Footprint) {
  boxes.push({ id: "pallet", x: 0, y: PALLET.base / 2, z: 0, sx: L, sy: PALLET.base, sz: W, tone: "pallet" });
}

/**
 * A thin sheet under a layer's cases, like a tier sheet: it hides what is drawn on the layer below, which
 * would otherwise show through the narrow gaps between these cases and look like it was on this layer.
 */
function sheet(i: number, { L, W }: Footprint, layerH = LAYER_H): SceneBox {
  return { id: `L${i + 1}-sheet`, x: 0, y: PALLET.base + i * layerH + 0.003, z: 0, sx: L - 2 * GAP, sy: 0.004, sz: W - 2 * GAP, tone: "pallet", layer: i };
}

const toneOf = (v: Verdict | null): Tone => v ?? "none";

/** A damage splat on one face of a box. */
function patchOn(b: SceneBox, face: MarkFace, tone: Tone, heat: number[] | null, strength = 1): ScenePatch {
  const at = { x: b.x, y: b.y, z: b.z };
  const off = 0.004;
  const base = { id: `${b.id}-damage-${face}`, kind: "splat" as const, face, tone, heat, strength, layer: b.layer, ...at };
  switch (face) {
    case "top":
      return { ...base, y: b.y + b.sy / 2 + off, w: b.sx, h: b.sz };
    case "front":
      return { ...base, z: b.z + b.sz / 2 + off, w: b.sx, h: b.sy };
    case "back":
      return { ...base, z: b.z - b.sz / 2 - off, w: b.sx, h: b.sy };
    case "right":
      return { ...base, x: b.x + b.sx / 2 + off, w: b.sz, h: b.sy };
    case "left":
      return { ...base, x: b.x - b.sx / 2 - off, w: b.sz, h: b.sy };
  }
}

/** A box's place and size. (`Pick` here is what a tap shows, not the utility type.) */
type Shape = { [K in "x" | "y" | "z" | "sx" | "sy" | "sz"]: number };

/** Where two neighbouring boxes meet: across which axis (p), the middle of the crack, and the stretch they share along it (q). */
function meeting(a: SceneBox, b: SceneBox) {
  const [p, sp, q, sq] = Math.abs(a.x - b.x) >= Math.abs(a.z - b.z) ? (["x", "sx", "z", "sz"] as const) : (["z", "sz", "x", "sx"] as const);
  const [lo, hi] = a[p] < b[p] ? [a, b] : [b, a];
  const from = lo[p] + lo[sp] / 2;
  const to = hi[p] - hi[sp] / 2;
  // Along the edge the two share; all of both if they don't line up.
  const ends = [a, b].map((k) => [k[q] - k[sq] / 2, k[q] + k[sq] / 2]);
  let [start, end] = [Math.max(ends[0][0], ends[1][0]), Math.min(ends[0][1], ends[1][1])];
  if (end <= start) [start, end] = [Math.min(ends[0][0], ends[1][0]), Math.max(ends[0][1], ends[1][1])];
  return { p, sp, q, sq, mid: (from + to) / 2, width: to - from, start, end };
}

/** The space between two neighbouring boxes, filled and standing out a little: the gap's line, to tap. */
function crack(a: SceneBox, b: SceneBox): Shape {
  const m = meeting(a, b);
  const thick = Math.min(LINE.max, Math.max(LINE.min, m.width));
  return { y: a.y + 0.001, sy: a.sy + 0.006, [m.p]: m.mid, [m.sp]: thick, [m.q]: (m.start + m.end) / 2, [m.sq]: m.end - m.start + 0.012 } as Shape;
}

/**
 * The glow marking a gap: along the top edges where the two cases meet, and down the stack's outside where
 * that edge reaches it. Wider the more often (strength).
 */
function seams(gap: SceneBox, a: SceneBox, b: SceneBox, strength: number, { L, W }: Footprint): ScenePatch[] {
  const m = meeting(a, b);
  const glow = SEAM.min + (SEAM.max - SEAM.min) * Math.min(1, Math.max(0, strength));
  const len = m.end - m.start;
  const base = { kind: "seam" as const, tone: gap.tone, strength, heat: null, of: gap.id, layer: gap.layer };
  const top = Math.max(a.y + a.sy / 2, b.y + b.sy / 2) + 0.005;
  const out: ScenePatch[] = [];
  const side = (face: Face, at: Partial<Record<"x" | "z", number>>) =>
    out.push({ ...base, id: `${gap.id}-seam-${face}`, face, x: m.mid, z: m.mid, y: a.y, w: glow, h: a.sy, across: "u", ...at });
  if (m.p === "x") {
    // Side by side across the pallet's length: the edge runs front to back.
    out.push({ ...base, id: `${gap.id}-seam-top`, face: "top", x: m.mid, y: top, z: (m.start + m.end) / 2, w: glow, h: len, across: "u" });
    if (m.end >= W / 2 - REACH * W) side("front", { z: Math.max(a.z + a.sz / 2, b.z + b.sz / 2) + OFF });
    if (m.start <= -W / 2 + REACH * W) side("back", { z: Math.min(a.z - a.sz / 2, b.z - b.sz / 2) - OFF });
  } else {
    // One behind the other: the edge runs left to right.
    out.push({ ...base, id: `${gap.id}-seam-top`, face: "top", x: (m.start + m.end) / 2, y: top, z: m.mid, w: len, h: glow, across: "v" });
    if (m.end >= L / 2 - REACH * L) side("right", { x: Math.max(a.x + a.sx / 2, b.x + b.sx / 2) + OFF });
    if (m.start <= -L / 2 + REACH * L) side("left", { x: Math.min(a.x - a.sx / 2, b.x - b.sx / 2) - OFF });
  }
  return out;
}

const widthText = (share: number | null) => (share === null ? null : `${(share * 100).toFixed(share < 0.1 ? 1 : 0)}% of a case's width`);

/** A case drawn from its layer photo, gathering what the side photos say of it. */
interface Drawn {
  box: SceneBox;
  c: StackCase;
  layer: number;
  verdict: Verdict | null;
  marks: { face: MarkFace; m: CaseMarks }[];
  /** A gap beside it was drawn. */
  gap: boolean;
}

/** The drawn case a side photo's case is the outer face of. */
function caseOnSide(face: Face, m: StackCase, layers: number, drawn: readonly Drawn[]): Drawn | null {
  const u = m.x + m.w / 2;
  const layer = layers - 1 - zoneOf(m.y + m.h / 2, layers);
  // Along the side, and how far out towards it, in the layer's own fractions.
  const along = { front: u, back: 1 - u, right: 1 - u, left: u }[face];
  const lengthwise = face === "front" || face === "back";
  const out = (c: StackCase) => ({ front: c.y + c.h, back: -c.y, right: c.x + c.w, left: -c.x })[face];
  const here = drawn.filter((d) => {
    const [from, size] = lengthwise ? [d.c.x, d.c.w] : [d.c.y, d.c.h];
    return d.layer === layer && along >= from && along <= from + size;
  });
  return here.length ? here.reduce((a, b) => (out(b.c) > out(a.c) ? b : a)) : null;
}

/**
 * One pallet: each case where its layer photo found it, green unless something is wrong with the whole case
 * (turned, shifted, bulging), with damage splashed where it was seen and gaps glowing along the edges where
 * they were, whichever photo found them. A band per side shows how that side's photo went.
 */
export function palletScene(model: StackModel, caseSize?: CaseSize | null): Scene {
  const base = PALLET.base;
  // At its real size where the cases' size is set; otherwise in the shape the layers were photographed in.
  const fp = caseSize
    ? realSize(model.layers, caseSize)
    : footprint(middle(model.layers.flatMap((v) => (v?.placement === "measured" && v.aspect ? [v.aspect] : []))));
  const { L, W } = fp;
  const { layerH, note: heightNote } = layerHeight(model, fp, caseSize);
  const boxes: SceneBox[] = [];
  const patches: ScenePatch[] = [];
  const drawn: Drawn[] = [];
  const gaps = new Map<string, { a: Drawn; b: Drawn; verdict: Problem; share: number | null }>();
  const addGap = (a: Drawn | null | undefined, b: Drawn | null | undefined, verdict: Problem, share: number | null): boolean => {
    if (!a || !b || a === b || a.layer !== b.layer) return false;
    const key = [a.box.id, b.box.id].sort().join("|");
    const had = gaps.get(key);
    gaps.set(key, { a, b, verdict: had?.verdict === "fail" ? "fail" : verdict, share: Math.max(had?.share ?? 0, share ?? 0) || null });
    a.gap = b.gap = true;
    return true;
  };
  palletBase(boxes, fp);
  const n = model.layers.length;
  const height = base + n * layerH;
  const href = (v: StackView) => `/checks/${v.checkId}`;

  model.layers.forEach((view, i) => {
    const y0 = base + i * layerH;
    if (!view) {
      boxes.push({
        id: `L${i + 1}`,
        x: 0,
        y: y0 + layerH / 2,
        z: 0,
        sx: L,
        sy: layerH - GAP,
        sz: W,
        tone: "empty",
        layer: i,
        pick: { title: `Layer ${i + 1}`, status: "No photo yet", tone: "empty", lines: [] },
      });
      return;
    }
    if (i > 0) boxes.push(sheet(i, fp, layerH));
    // At exactly the case size where it is set; otherwise each case the size the photo found it.
    const exact = placeCases(view, caseSize, fp);
    const mine = view.cases.map((c, k): Drawn => {
      const reasons = c.reasons.length ? c.reasons : [c.verdict === null ? "No check could judge this case." : "Nothing found from above."];
      const box: SceneBox = {
        id: `L${i + 1}c${k}`,
        ...(exact?.[k] ?? { x: -L / 2 + (c.x + c.w / 2) * L, z: -W / 2 + (c.y + c.h / 2) * W, sx: shrink(c.w * L), sz: shrink(c.h * W) }),
        y: y0 + layerH / 2,
        sy: layerH - GAP,
        tone: toneOf(c.verdict),
        label: c.label,
        layer: i,
        pick: {
          title: c.title,
          status: "",
          tone: toneOf(c.verdict),
          lines: [...reasons, ...(k === 0 ? view.unplaced : []), PLACEMENT_NOTE[view.placement]],
          href: href(view),
        },
      };
      boxes.push(box);
      return { box, c, layer: i, verdict: c.verdict, marks: [{ face: "top", m: c.marks }], gap: false };
    });
    // An older photo's one block for the whole layer isn't a case a side photo could show.
    if (view.placement !== "approximate") drawn.push(...mine);
    else for (const d of mine) d.box.pick!.status = d.verdict ? VERDICT_WORD[d.verdict] : "Not checked";
    for (const g of view.gaps) addGap(mine[g.a], mine[g.b], g.verdict, g.share);
    view.spots.forEach((s, k) => {
      const at = { x: -L / 2 + (s.x + s.w / 2) * L, z: -W / 2 + (s.y + s.h / 2) * W, sx: Math.max(0.05, shrink(s.w * L)), sz: Math.max(0.05, shrink(s.h * W)) };
      boxes.push({
        id: `L${i + 1}s${k}`,
        ...at,
        ...(s.missing ? { y: y0 + layerH / 2, sy: layerH - GAP, outline: true } : { y: y0 + layerH + 0.006, sy: 0.012 }),
        tone: s.verdict,
        layer: i,
        pick: { title: s.missing ? `Layer ${i + 1}, missing case` : `Layer ${i + 1}`, status: VERDICT_WORD[s.verdict], tone: s.verdict, lines: [s.reason, PLACEMENT_NOTE[view.placement]], href: href(view) },
      });
    });
  });

  const stackH = n * layerH;
  const tags: SceneTag[] = [topTag(`${model.layers.filter(Boolean).length} of ${plural(n, "layer")}`, height, fp, n)];
  for (const face of FACES) {
    const view = model.sides[face];
    tags.push(faceTag(face, view ? VERDICT_WORD[view.verdict] : "No photo", fp));
    // A band along the pallet's base on this side: its photo's result, or blue if none yet.
    boxes.push({
      id: `band-${face}`,
      ...onFace(face, 0, 1, fp),
      y: base * 0.5,
      sy: base * 0.6,
      tone: view ? view.verdict : "empty",
      pick: view
        ? { title: FACE_LABEL[face], status: VERDICT_WORD[view.verdict], tone: view.verdict, lines: [view.summary, ...view.unplaced], href: href(view) }
        : { title: FACE_LABEL[face], status: "No photo yet", tone: "empty", lines: [] },
    });
    if (!view || stackH === 0) continue;
    // What this side found goes on the case it is the outer face of; with no such case, on the side itself.
    const loose: { x: number; y: number; w: number; h: number; verdict: Problem; reason: string }[] = [...view.spots];
    const seen = view.cases.map((c) => (view.placement === "approximate" ? null : caseOnSide(face, c, n, drawn)));
    view.cases.forEach((c, k) => {
      const d = seen[k];
      if (d) {
        d.verdict = worse(d.verdict, c.verdict);
        d.marks.push({ face, m: c.marks });
        d.box.pick!.lines.push(...c.reasons.map((r) => `${FACE_LABEL[face]}: ${r}`));
      } else if (view.placement !== "approximate" && (c.verdict === "review" || c.verdict === "fail")) {
        loose.push({ ...c, verdict: c.verdict, reason: c.reasons.join(" ") || VERDICT_WORD[c.verdict] });
      }
    });
    for (const g of view.gaps) addGap(seen[g.a], seen[g.b], g.verdict, g.share);
    loose.forEach((m, k) =>
      boxes.push({
        id: `${face}m${k}`,
        ...onFace(face, m.x + (m.w * (1 - MARK)) / 2, m.w * MARK, fp),
        y: base + stackH * (1 - m.y - m.h / 2),
        sy: Math.max(0.04, m.h * stackH * MARK),
        tone: m.verdict,
        pick: { title: FACE_LABEL[face], status: VERDICT_WORD[m.verdict], tone: m.verdict, lines: [m.reason, PLACEMENT_NOTE[view.placement]], href: href(view) },
      }),
    );
  }

  for (const { box, verdict, marks, gap } of drawn) {
    const all = marks.map((k) => k.m);
    const problem = verdict === "review" || verdict === "fail";
    // The case takes a colour only for a problem of the whole of it, or one nothing says the place of.
    const whole = all.reduce<Verdict | null>((w, m) => worse(worse(worse(w, m.turned), m.shifted), m.other), null);
    const marked = gap || all.some((m) => m.damage || m.turned || m.shifted || m.other);
    box.tone = verdict === null ? "none" : whole ? toneOf(whole) : problem && !marked ? toneOf(verdict) : "pass";
    box.pick = { ...box.pick!, status: verdict ? VERDICT_WORD[verdict] : "Not checked", tone: toneOf(verdict) };
    for (const { face, m } of marks) if (m.damage) patches.push(patchOn(box, face, m.damage.verdict, m.damage.spot && heatOf([m.damage.spot])));
    box.signs = (["turned", "shifted"] as const).flatMap((kind) => {
      const v = all.reduce<Verdict | null>((w, m) => worse(w, m[kind]), null);
      return v ? [{ kind, tone: v }] : [];
    });
  }
  for (const { a, b, verdict, share } of gaps.values()) {
    const width = widthText(share);
    const line: SceneBox = {
      id: `gap-${a.box.id}-${b.box.id}`,
      ...crack(a.box, b.box),
      tone: verdict,
      layer: a.layer,
      pick: { title: `Gap between ${a.c.label ?? a.c.title} and ${b.c.label ?? b.c.title}`, status: VERDICT_WORD[verdict], tone: verdict, lines: width ? [`${width} at its widest.`] : [] },
    };
    boxes.push(line);
    patches.push(...seams(line, a.box, b.box, 1, fp));
  }
  return { boxes, patches, tags, height, layerH, heightNote };
}

// ---------------------------------------------------------------------------------------------

/** Share of pallets that failed at a case at or above which it shows red. */
export const HOT_SHARE = 0.25;

/** The average as a colour; for a single pallet, exactly that pallet's own result. */
export function zoneTone(z: ZoneCount): Tone {
  if (z.checks === 0) return "none";
  if (z.problems === 0) return "pass";
  return z.fails / z.checks >= HOT_SHARE ? "fail" : "review";
}

/** Words for a position in a line of n: "left"/"right" for 2, "left"/"middle"/"right" for 3, else a count. */
function place(i: number, n: number, ends: [string, string], counted: (k: number) => string): string {
  if (n <= 1) return "";
  if (n === 2) return ends[i === 0 ? 0 : 1];
  if (n === 3) return i === 0 ? ends[0] : i === 2 ? ends[1] : "middle";
  return counted(i + 1);
}

const joinPlace = (row: string, col: string) => (row === "middle" && col === "middle" ? "middle" : [row, col].filter(Boolean).join(" ") || "whole layer");

/** "back left", "front right", "middle" for a position in a layer seen from above (rows from the back). */
export function layerZoneName(row: number, col: number, rows = 3, cols = 3): string {
  return joinPlace(
    place(row, rows, ["back", "front"], (k) => `row ${k} from the back`),
    place(col, cols, ["left", "right"], (k) => `column ${k} from the left`),
  );
}

/** "top left", "bottom right" for a position on a side seen facing it (rows from the top). */
export function sideZoneName(row: number, col: number, rows = 3, cols = 3): string {
  return joinPlace(
    place(row, rows, ["top", "bottom"], (k) => `row ${k} from the top`),
    place(col, cols, ["left", "right"], (k) => `column ${k} from the left`),
  );
}

/** "30%" of pallets had a problem here; nothing where none did. */
const shareLabel = (z: ZoneCount) => (z.problems ? `${Math.round((z.problems / z.checks) * 100)}%` : undefined);

function zonePick(title: string, z: ZoneCount): Pick {
  const tone = zoneTone(z);
  const pct = z.checks ? Math.round((z.problems / z.checks) * 100) : 0;
  return {
    title,
    status: z.checks ? `${z.problems} of ${plural(z.checks, "pallet")} (${pct}%)` : "Not captured",
    tone,
    lines: z.checks
      ? [
          z.problems
            ? `A problem was found here on ${plural(z.problems, "pallet")}: ${z.fails} failed, ${z.problems - z.fails} to review.`
            : "No problems found here.",
        ]
      : [],
  };
}

const allUnplaced = (side: ZoneMap) => side.photos > 0 && side.unplaced === side.photos;

/** What the problems of one case were: "Damage on 1, a gap beside it on 2." */
function whatFound(t: CaseTally): string[] {
  const parts = (
    [
      ["damage", t.damaged],
      ["a gap beside it", t.gap],
      ["turned", t.turned],
      ["off its planned slot", t.shifted],
      ["missing", t.missing],
      ["another problem", t.other],
    ] as const
  ).flatMap(([word, z]) => (z.problems ? [`${word} on ${z.problems}`] : []));
  const text = parts.join(", ");
  return text ? [`${text[0].toUpperCase()}${text.slice(1)}.`] : [];
}

/** Which camera angles found the problems of one case: "Found from above in 1 of 2, on the front in 1 of 2." */
function foundBy(h: Hotspots, i: number, row: number, col: number): string[] {
  const { zones } = h.layers[i];
  const above = zones[row][col];
  const parts = above.problems ? [`from above in ${above.problems} of ${above.checks}`] : [];
  let rough = false;
  for (const s of outerSides(row, col, zones.length, zones[0].length)) {
    const z = h.sides[s.face].zones[h.layers.length - 1 - i]?.[s.col];
    if (!z?.problems) continue;
    parts.push(`on the ${FACE_LABEL[s.face].toLowerCase()} in ${z.problems} of ${z.checks}`);
    rough ||= h.sides[s.face].rough > 0;
  }
  return [
    ...(parts.length ? [`Found ${parts.join(", ")}.`] : []),
    ...(rough ? ["A side photo showing another number of rows than the pallet has is matched to the cases by position."] : []),
  ];
}

/**
 * The average of many pallets, drawn like one of them: every case of every layer (3 x 3 zones where no
 * photo saved positions), green where little or nothing went wrong. Damage is splashed where it was seen
 * and gaps glow along the edges where they were, stronger the more pallets had them; a problem of the whole
 * case colours it, further from green the more pallets had one. A band per side shows how its photos went.
 */
export function hotspotScene(h: Hotspots, caseSize?: CaseSize | null): Scene {
  const base = PALLET.base;
  const real = caseSize ? realGrid(h, caseSize) : null;
  const fp = real?.fp ?? footprint(h.aspect);
  const layerH = caseSize ? caseSize.heightMm / 1000 : LAYER_H;
  const heightNote = caseSize ? [sizeNote(caseSize), orient(real!.shape, caseSize) ?? facing(real!.across, caseSize)].filter(Boolean).join(" ") : undefined;
  const { L, W } = fp;
  const boxes: SceneBox[] = [];
  const patches: ScenePatch[] = [];
  const at = new Map<string, SceneBox>();
  palletBase(boxes, fp);
  const n = h.layers.length;
  h.layers.forEach((layer, i) => {
    const rows = layer.zones.length;
    const cols = layer.zones[0].length;
    const word = layer.grid === "none" ? "zone" : "case";
    if (i > 0) boxes.push(sheet(i, fp, layerH));
    layer.cases.forEach((row, r) =>
      row.forEach((z, c) => {
        const t = layer.marks[r][c];
        const pick = zonePick(`Layer ${layer.layer}, ${layerZoneName(r, c, rows, cols)} ${word}`, z);
        pick.lines.push(...whatFound(t), ...foundBy(h, i, r, c));
        const marked = t.damaged.problems || t.whole.problems || t.gap.problems || t.missing.problems;
        // Coloured by problems of the whole case; by everything if nothing says where the problems were.
        const colour = t.whole.problems ? t.whole : z.problems && !marked ? z : null;
        const box: SceneBox = {
          id: `L${layer.layer}z${r}-${c}`,
          x: -L / 2 + ((c + 0.5) * L) / cols,
          y: base + i * layerH + layerH / 2,
          z: -W / 2 + ((r + 0.5) * W) / rows,
          sx: shrink(L / cols),
          sy: layerH - GAP,
          sz: shrink(W / rows),
          tone: colour ? zoneTone(colour) : zoneTone({ ...z, problems: 0 }),
          ...(colour ? { strength: colour.problems / colour.checks } : {}),
          layer: i,
          label: layer.grid === "none" ? shareLabel(z) : [`${layer.layer}-${r * cols + c + 1}`, shareLabel(z)].filter(Boolean).join(" · "),
          signs: (["turned", "shifted"] as const).flatMap((kind) => (t[kind].problems ? [{ kind, tone: zoneTone(t[kind]) }] : [])),
          pick,
        };
        at.set(`${layer.layer},${r},${c}`, box);
        if (t.missing.problems) {
          // Never there: only its outline. There on some pallets: the outline stands round the case.
          if (t.missing.problems === z.checks) Object.assign(box, { outline: true, tone: zoneTone(t.missing), strength: undefined });
          else boxes.push({ ...box, id: `${box.id}-missing`, sx: box.sx * 1.04, sy: box.sy * 1.04, sz: box.sz * 1.04, outline: true, tone: zoneTone(t.missing), strength: undefined, label: undefined, signs: undefined, pick: undefined });
        }
        boxes.push(box);
        for (const [face, d] of Object.entries(t.damage) as [MarkFace, NonNullable<CaseTally["damage"]["top"]>][]) {
          patches.push(patchOn(box, face, zoneTone(d), d.heat, d.checks ? d.problems / d.checks : 1));
        }
      }),
    );
  });
  for (const g of h.gaps) {
    const [a, b] = [at.get(`${g.layer},${g.row},${g.col}`), at.get(g.axis === "x" ? `${g.layer},${g.row},${g.col + 1}` : `${g.layer},${g.row + 1},${g.col}`)];
    if (!a || !b) continue;
    const width = widthText(g.share);
    const pick = zonePick(`Gap between ${a.label!.split(" · ")[0]} and ${b.label!.split(" · ")[0]}`, g.count);
    if (width) pick.lines.push(`${width} on average where there was one.`);
    const line: SceneBox = { id: `gap-${a.id}-${b.id}`, ...crack(a, b), tone: zoneTone(g.count), layer: g.layer - 1, pick };
    boxes.push(line);
    patches.push(...seams(line, a, b, g.count.checks ? g.count.problems / g.count.checks : 1, fp));
  }
  const stackH = n * layerH;
  const above = h.layers.reduce((s, l) => ({ checks: s.checks + l.whole.checks, problems: s.problems + l.whole.problems }), { checks: 0, problems: 0 });
  const note = (z: { checks: number; problems: number }) => (z.problems ? `${z.problems} of ${z.checks} flagged` : z.checks ? "No problems" : "Not captured");
  const tags: SceneTag[] = n ? [topTag(note(above), base + stackH, fp, n)] : [];
  for (const face of FACES) {
    const side = h.sides[face];
    if (!side.photos && !n) continue;
    const { whole } = side;
    tags.push(faceTag(face, note(whole), fp));
    const pick = zonePick(FACE_LABEL[face], whole);
    if (allUnplaced(side)) {
      pick.lines.push("These photos were saved without the cases' positions, so their problems can't be pinned to cases.");
    }
    boxes.push({ id: `band-${face}`, ...onFace(face, 0, 1, fp), y: base * 0.5, sy: base * 0.6, tone: whole.checks ? zoneTone(whole) : "empty", pick });
  }
  return { boxes, patches, tags, height: base + stackH, layerH, heightNote };
}
