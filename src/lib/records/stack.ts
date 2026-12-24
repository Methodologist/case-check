/**
 * A pallet's checks as a stack of layers and four sides, for the 3D pallet view, and the same
 * problems added up across many pallets ("where do problems keep happening?").
 *
 * Positions on a layer are fractions of the layer (x along the pallet's length, left to right as
 * the overhead camera sees it; y from the far edge to the near one). They come from, best first:
 * 1. "measured": every case the camera found, saved with the photo (details.layout, photos saved
 *    from December 2026 on), scaled so the cases fill the layer;
 * 2. "planned": the pallet pattern's slots, for a layer checked against the corner markers (or the
 *    sample data), moved by the measured offset where it was saved;
 * 3. "approximate": older photos without either: one block for the whole layer, with each problem
 *    that has a place in the photo marked where it was seen.
 * On a side, positions are fractions of that side: u from left to right as seen facing it, v from
 * the top down.
 */
import { layerPattern, PATTERNS } from "../results/patterns";
import type { Area, Finding, Verdict } from "../results/types";
import { caseMarks, gapShare, MarkCounter, NO_MARKS, type Box01, type CaseMarks, type CaseTally, type GapSeen, type GapTally, type Place, type ZoneCount } from "./marks";
import type { Flow, LineCheck, LinePallet } from "./types";
import { FACES, faceOf, layerCount, type Face } from "./verification";

export type { Box01, ZoneCount } from "./marks";

export interface StackCase extends Box01 {
  /** null: the camera saw the case but no check could judge it. */
  verdict: Verdict | null;
  title: string;
  /** The case's number as drawn on its photo (or its slot), shown on the box; none for a whole-layer block. */
  label?: string;
  reasons: string[];
  /** What is wrong with it and where, by how it is drawn. */
  marks: CaseMarks;
}

export interface StackSpot extends Box01 {
  verdict: Exclude<Verdict, "pass">;
  reason: string;
  /** A planned slot with no case in it. */
  missing?: boolean;
}

export type Placement = "measured" | "planned" | "approximate";

export interface StackView {
  checkId: string;
  verdict: Verdict;
  capturedAt: string;
  placement: Placement;
  cases: StackCase[];
  /** Problems with a place in the photo but no case to pin them to ("approximate" only). */
  spots: StackSpot[];
  /** Gaps between two of the cases. */
  gaps: GapSeen[];
  /** Problems with no place at all (for example a gap between two fronts on an older photo). */
  unplaced: string[];
  summary: string;
  /**
   * The cases' real shape, width over depth (or over height on a side), as the camera saw them;
   * null when no case positions were saved.
   */
  aspect: number | null;
}

export interface StackModel {
  /** Index 0 is layer 1 (the bottom); null where no layer photo was saved. */
  layers: (StackView | null)[];
  sides: Record<Face, StackView | null>;
  /** Side photos saved without saying which side (before the guided sequence). */
  unsortedSides: number;
}

/** What the camera page saves about every case it found (details.layout). */
export interface SavedLayout {
  /** Photo width / height, so boxes keep their shape. */
  aspect: number;
  /** name: the case's code as the photo called it ("2-3"); missing on photos saved before codes. */
  cases: { x: number; y: number; w: number; h: number; v: Verdict | null; name?: string; slot?: number }[];
}

/** A case's code: "3", or layer and position "2-3". */
const CODE = /^\d{1,3}(?:-\d{1,3})?$/;

const RANK: Record<Verdict, number> = { pass: 0, review: 1, fail: 2 };
export const worse = (a: Verdict | null, b: Verdict | null): Verdict | null => (a === null ? b : b === null ? a : RANK[b] > RANK[a] ? b : a);
const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const isVerdict = (v: unknown): v is Verdict => v === "pass" || v === "review" || v === "fail";
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);

/** details.layout, checked: saved data is never trusted to have the right shape. */
export function readLayout(details: Record<string, unknown> | undefined): SavedLayout | null {
  const raw = details?.layout as Partial<SavedLayout> | undefined;
  if (!raw || !num(raw.aspect) || raw.aspect <= 0 || !Array.isArray(raw.cases) || raw.cases.length === 0) return null;
  const cases: SavedLayout["cases"] = [];
  for (const c of raw.cases) {
    if (!c || !num(c.x) || !num(c.y) || !num(c.w) || !num(c.h) || c.w <= 0 || c.h <= 0) return null;
    cases.push({
      x: c.x,
      y: c.y,
      w: c.w,
      h: c.h,
      v: isVerdict(c.v) ? c.v : null,
      ...(typeof c.name === "string" && CODE.test(c.name) ? { name: c.name } : {}),
      ...(num(c.slot) ? { slot: c.slot } : {}),
    });
  }
  return { aspect: raw.aspect, cases };
}

/** The case codes a finding names, as in the text: "Case 2-3 ...", "Cases 1 and 2 ...". */
export function casesNamed(detail: string): string[] {
  const m = detail.match(/\bCases? (\d+(?:-\d+)?)(?: and (\d+(?:-\d+)?))?/);
  return m ? [m[1], ...(m[2] ? [m[2]] : [])] : [];
}

const center = (a: Area | Box01) => ({ x: a.x + a.w / 2, y: a.y + a.h / 2 });
const inside = (p: { x: number; y: number }, b: Box01) => p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h;

/**
 * The boxes rescaled so together they fill 0..1 both ways, and the real shape of what they cover
 * (width over height, in photo pixels), so the drawing can be given that shape back.
 */
function fill(boxes: readonly Box01[], aspect: number): { boxes: Box01[]; aspect: number } {
  const xs = boxes.flatMap((b) => [b.x * aspect, (b.x + b.w) * aspect]);
  const ys = boxes.flatMap((b) => [b.y, b.y + b.h]);
  const x0 = Math.min(...xs);
  const y0 = Math.min(...ys);
  const sx = Math.max(...xs) - x0 || 1;
  const sy = Math.max(...ys) - y0 || 1;
  return { boxes: boxes.map((b) => ({ x: (b.x * aspect - x0) / sx, y: (b.y - y0) / sy, w: (b.w * aspect) / sx, h: b.h / sy })), aspect: sx / sy };
}

/** How many groups a row of centres falls into: a new group wherever the step is over half a case. */
function groups(centres: number[], size: number): number {
  const sorted = centres.toSorted((a, b) => a - b);
  let n = sorted.length ? 1 : 0;
  for (let i = 1; i < sorted.length; i++) if (sorted[i] - sorted[i - 1] > size / 2) n++;
  return n;
}

const median = (vs: number[]) => {
  const s = vs.toSorted((a, b) => a - b);
  return s.length ? (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2) : 0;
};

/** Rows and columns the cases of one photo sit in, e.g. 2 x 2 for four cases in a square. */
export function gridOf(cases: readonly Box01[]): { rows: number; cols: number } | null {
  if (!cases.length) return null;
  const cols = groups(cases.map((c) => c.x + c.w / 2), median(cases.map((c) => c.w)));
  const rows = groups(cases.map((c) => c.y + c.h / 2), median(cases.map((c) => c.h)));
  return { rows: Math.min(rows, 12), cols: Math.min(cols, 12) };
}

/** Which of the photo's cases a finding is about: by slot, by its place in the photo, or by the case numbers it names. */
export function findingCases(f: Finding, layout: SavedLayout): number[] {
  if (f.slot !== undefined) {
    const i = layout.cases.findIndex((c) => c.slot === f.slot);
    if (i >= 0) return [i];
  }
  if (f.area) {
    const p = center(f.area);
    const i = layout.cases.findIndex((c) => inside(p, c));
    if (i >= 0) return [i];
  }
  // By the code saved with each case; photos saved before codes number their cases 1, 2, 3.
  const coded = layout.cases.some((c) => c.name);
  return casesNamed(f.detail)
    .map((s) => (coded ? layout.cases.findIndex((c) => c.name === s) : /^\d+$/.test(s) ? Number(s) - 1 : -1))
    .filter((i) => i >= 0 && i < layout.cases.length);
}

/**
 * Each case shown with the code saved with it, never worked out again here, so the 3D view always
 * agrees with the photo. Photos saved before codes keep their photo numbers, after the layer's
 * number on a layer ("2-4" for case 4 of layer 2's photo).
 */
function measured(check: LineCheck, layout: SavedLayout, title: (code: string) => string, layer: number | null): StackView {
  const { boxes, aspect } = fill(layout.cases, layout.aspect);
  const code = (i: number) => layout.cases[i].name ?? (layer === null ? String(i + 1) : `${layer}-${i + 1}`);
  const reasons: string[][] = layout.cases.map(() => []);
  const verdicts: (Verdict | null)[] = layout.cases.map((c) => c.v);
  const found: Finding[][] = layout.cases.map(() => []);
  const gaps: GapSeen[] = [];
  const between = new Set<Finding>();
  const spots: StackSpot[] = [];
  const unplaced: string[] = [];
  for (const f of check.findings) {
    const hit = findingCases(f, layout);
    const empty = !hit.length && layer !== null ? emptySlot(check, f, layer) : null;
    if (empty) spots.push(empty);
    else if (!hit.length) unplaced.push(f.detail);
    if (f.code === "case_shifted" && hit.length === 2) {
      between.add(f);
      gaps.push({ a: hit[0], b: hit[1], verdict: f.verdict, share: gapShare(f) });
    }
    for (const i of hit) {
      reasons[i].push(f.detail);
      found[i].push(f);
      verdicts[i] = worse(verdicts[i], f.verdict);
    }
  }
  const marks = found.map((fs, i): CaseMarks => {
    const v = verdicts[i];
    // Saved as a problem with nothing saying what: the case itself takes the colour.
    return fs.length ? caseMarks(fs, layout.cases[i], between) : v === "review" || v === "fail" ? { ...NO_MARKS, other: v } : NO_MARKS;
  });
  return {
    ...base(check, "measured"),
    cases: boxes.map((b, i) => ({ ...b, verdict: verdicts[i], title: title(code(i)), label: code(i), reasons: reasons[i], marks: marks[i] })),
    spots,
    gaps,
    unplaced,
    aspect,
  };
}

/** The pattern a layer was checked against; there is only one for photos so far. */
const patternOf = (check: LineCheck) => PATTERNS[typeof check.details?.patternId === "string" ? check.details.patternId : "interlocked-10"] ?? null;

/** Where a missing case should have been, from the plan; null when the finding isn't one. */
function emptySlot(check: LineCheck, f: Finding, layer: number): StackSpot | null {
  const pattern = f.code === "case_missing" && f.slot !== undefined ? patternOf(check) : null;
  const r = pattern && layerPattern(pattern, layer).slots[f.slot! - 1];
  if (!r) return null;
  const { lengthMm: L, widthMm: W } = pattern.pallet;
  return { x: r.x / L, y: r.y / W, w: r.w / L, h: r.h / W, verdict: f.verdict, reason: f.detail, missing: true };
}

function planned(check: LineCheck, layer: number): StackView | null {
  const pattern = patternOf(check);
  if (!pattern) return null;
  const { lengthMm: L, widthMm: W } = pattern.pallet;
  const saved = Array.isArray(check.details?.slots) ? (check.details.slots as { slot?: unknown; present?: unknown; dxMm?: unknown; dyMm?: unknown }[]) : [];
  const spots: StackSpot[] = [];
  const cases = layerPattern(pattern, layer).slots.flatMap((r, i): StackCase[] => {
    const slot = i + 1;
    const m = saved.find((s) => s?.slot === slot);
    const gone = check.findings.find((f) => f.slot === slot && f.code === "case_missing");
    if (m?.present === false || gone) {
      // No case to draw: mark the empty slot instead.
      spots.push({ x: r.x / L, y: r.y / W, w: r.w / L, h: r.h / W, verdict: gone?.verdict ?? "fail", reason: gone?.detail ?? `Slot ${slot}: case missing`, missing: true });
      return [];
    }
    const dx = num(m?.dxMm) ? m.dxMm : 0;
    const dy = num(m?.dyMm) ? m.dyMm : 0;
    const here = check.findings.filter((f) => f.slot === slot);
    return [
      {
        x: (r.x + dx) / L,
        y: (r.y + dy) / W,
        w: r.w / L,
        h: r.h / W,
        verdict: here.reduce<Verdict>((v, f) => worse(v, f.verdict) ?? v, "pass"),
        title: `Case ${layer}-${slot}, layer ${layer} (slot ${slot})`,
        label: `${layer}-${slot}`,
        reasons: here.map((f) => f.detail),
        marks: caseMarks(here, here.find((f) => f.code === "damage")?.area),
      },
    ];
  });
  const unplaced = check.findings.filter((f) => f.slot === undefined).map((f) => f.detail);
  return { ...base(check, "planned"), cases, spots, unplaced, aspect: L / W };
}

function approximate(check: LineCheck, title: string): StackView {
  const spots: StackSpot[] = [];
  const unplaced: string[] = [];
  for (const f of check.findings) {
    if (f.area) spots.push({ x: clamp01(f.area.x), y: clamp01(f.area.y), w: f.area.w, h: f.area.h, verdict: f.verdict, reason: f.detail });
    else unplaced.push(f.detail);
  }
  return {
    ...base(check, "approximate"),
    cases: [{ x: 0, y: 0, w: 1, h: 1, verdict: check.verdict, title, reasons: check.findings.map((f) => f.detail), marks: check.verdict === "pass" ? NO_MARKS : { ...NO_MARKS, other: check.verdict } }],
    spots,
    unplaced,
  };
}

function base(check: LineCheck, placement: Placement): StackView {
  return { checkId: check.id, verdict: check.verdict, capturedAt: check.capturedAt, placement, cases: [], spots: [], gaps: [], unplaced: [], summary: check.summary, aspect: null };
}

export function layerView(check: LineCheck, layer: number): StackView {
  const layout = readLayout(check.details);
  if (layout) return measured(check, layout, (c) => `Case ${c}, layer ${layer}`, layer);
  const isPlanned = check.details?.basis === "layer" || Array.isArray(check.details?.slots);
  return (isPlanned && planned(check, layer)) || approximate(check, `Layer ${layer}`);
}

export function sideView(check: LineCheck, face: Face): StackView {
  const layout = readLayout(check.details);
  const name = face === "front" ? "Front" : face === "back" ? "Back" : face === "left" ? "Left side" : "Right side";
  return layout ? measured(check, layout, (c) => `${name}, case ${c}`, null) : approximate(check, name);
}

const newestFirst = (a: LineCheck, b: LineCheck) => b.capturedAt.localeCompare(a.capturedAt);

/** One pallet as a stack. The newest photo of each layer and side counts (a retake replaces the one before). */
export function buildStack(pallet: Pick<LinePallet, "layersPlanned">, checks: readonly LineCheck[]): StackModel {
  const sorted = checks.toSorted(newestFirst);
  const layers = Array.from({ length: layerCount(pallet, checks) }, (_, i) => {
    const c = sorted.find((k) => k.kind === "layer" && k.layer === i + 1);
    return c ? layerView(c, i + 1) : null;
  });
  const sides = Object.fromEntries(
    FACES.map((face) => {
      const c = sorted.find((k) => faceOf(k) === face);
      return [face, c ? sideView(c, face) : null];
    }),
  ) as Record<Face, StackView | null>;
  const unsortedSides = sorted.filter((k) => k.kind === "pallet" && faceOf(k) === null).length;
  return { layers, sides, unsortedSides };
}

// ---------------------------------------------------------------------------------------------
// Across pallets

/** The grid used only when no photo of any layer or side saved its cases' positions: 3 x 3. */
export const ZONES = 3;

export interface ZoneMap {
  photos: number;
  /** Every photo by its own result, whether or not its cases could be placed. */
  whole: ZoneCount;
  /**
   * [row][col]. On a layer, row 0 is the far edge and col 0 the left as the overhead camera sees
   * it; on a side, row 0 is the top and col 0 the left as seen facing it. The grid is the one the
   * cases were found in (2 x 2 for four cases in a square), or 3 x 3 when no photo saved positions.
   */
  zones: ZoneCount[][];
  /**
   * Where the grid came from: "own" from this layer's or side's photos, "borrowed" from the other
   * layers or sides (nothing usable was captured here, so it shows blue), "none" the 3 x 3 stand-in.
   */
  grid: "own" | "borrowed" | "none";
  /** Photos placed by position only: they show fewer or more rows or columns than the pallet has. */
  rough: number;
  /** Photos that couldn't place their cases (older, nothing found, or another layout): left out, so the zones show blue. */
  unplaced: number;
}

export interface Hotspots {
  pallets: number;
  /** Index 0 is layer 1. */
  layers: ({
    layer: number;
    /**
     * [row][col] as in zones, but each case by pallet, whichever photos show it: a pallet counts once,
     * with a problem if its layer photo or any side photo found one on that case. This is the average shown.
     */
    cases: ZoneCount[][];
    /** [row][col]: what those problems were, and where on the case. */
    marks: CaseTally[][];
  } & ZoneMap)[];
  gaps: GapTally[];
  sides: Record<Face, ZoneMap>;
  /** The layers' real shape (width over depth) from the photos that saved it; null if none did. */
  aspect: number | null;
}

const emptyZones = (rows: number, cols: number): ZoneCount[][] =>
  Array.from({ length: rows }, () => Array.from({ length: cols }, () => ({ checks: 0, problems: 0, fails: 0 })));

export const zoneOf = (v: number, n: number) => Math.min(n - 1, Math.max(0, Math.floor(v * n)));

/**
 * The grid most of these photos show, or null if none saved positions. On a tie the fuller grid
 * wins: a case the model missed makes a grid smaller, never bigger.
 */
export function commonGrid(views: readonly StackView[]): Grid | null {
  const counts = new Map<string, number>();
  for (const v of views) {
    if (v.placement === "approximate") continue;
    const g = gridOf(v.cases);
    if (g) counts.set(`${g.rows}x${g.cols}`, (counts.get(`${g.rows}x${g.cols}`) ?? 0) + 1);
  }
  const [best] = [...counts]
    .map(([k, n]) => ({ n, rows: Number(k.split("x")[0]), cols: Number(k.split("x")[1]) }))
    .toSorted((a, b) => b.n - a.n || b.rows * b.cols - a.rows * a.cols);
  return best ? { rows: best.rows, cols: best.cols } : null;
}

/**
 * What one photo says of each zone: its worst there, "pass" where nothing was found, null where it can't
 * tell. A case the camera saw but no check could judge is null, so it never adds up as a pass. A photo
 * showing another grid (`rough`) tells only of the zones its cases fall in, not of the ones between them.
 */
function zoneResults(view: StackView, { rows, cols }: Grid, rough = false): (Verdict | null)[][] {
  const hit = new Map<string, Verdict | null>();
  const mark = (b: Box01, v: Verdict | null) => {
    const p = center(b);
    const key = `${zoneOf(p.y, rows)},${zoneOf(p.x, cols)}`;
    hit.set(key, worse(hit.get(key) ?? null, v));
  };
  for (const c of view.cases) mark(c, c.verdict);
  for (const s of view.spots) mark(s, s.verdict);
  return Array.from({ length: rows }, (_, r) =>
    Array.from({ length: cols }, (_, c) => {
      const v = hit.get(`${r},${c}`);
      return v === undefined ? (rough ? null : "pass") : v;
    }),
  );
}

/** Counts one result; null isn't one. */
function count(z: ZoneCount, v: Verdict | null): void {
  if (v === null) return;
  z.checks++;
  if (v !== "pass") z.problems++;
  if (v === "fail") z.fails++;
}

/** How cases are laid out: rows deep (or high, on a side) by columns wide. */
export type Grid = { rows: number; cols: number };

/**
 * One layer's or side's map. Only photos that placed their cases count; a photo that couldn't
 * (older, or nothing found) is left out, so where nothing usable was captured the zones show blue
 * ("No photos"), laid out in the grid borrowed from the rest of the pallet. With `only`, the map is
 * drawn in that grid; a photo showing another is left out, or with `rough` placed by position (a case
 * at the top of the photo is at the top of the side).
 */
function zoneMap(views: readonly StackView[], fallback: Grid | null, only: Grid | null = null, rough = false): ZoneMap {
  const placed = views.filter((v) => v.placement !== "approximate" && (!only || rough || shows(v, only)));
  const isRough = (v: StackView) => only !== null && !shows(v, only);
  const own = only && placed.length ? only : commonGrid(placed);
  const grid = own ?? fallback;
  const zones = emptyZones(grid?.rows ?? ZONES, grid?.cols ?? ZONES);
  for (const v of placed) zoneResults(v, { rows: zones.length, cols: zones[0].length }, isRough(v)).forEach((row, r) => row.forEach((x, c) => count(zones[r][c], x)));
  const having = (...vs: Verdict[]) => views.filter((v) => vs.includes(v.verdict)).length;
  const whole = { checks: views.length, problems: having("review", "fail"), fails: having("fail") };
  return { photos: views.length, whole, zones, grid: own ? "own" : grid ? "borrowed" : "none", rough: placed.filter(isRough).length, unplaced: views.length - placed.length };
}

function shows(view: StackView, grid: Grid): boolean {
  const g = gridOf(view.cases);
  return g !== null && g.rows === grid.rows && g.cols === grid.cols;
}

/**
 * The sides a case is on the outside of, and its column on each, counted from the left facing that side.
 * Rows are from the back, as on a layer.
 */
export function outerSides(row: number, col: number, rows: number, cols: number): { face: Face; col: number }[] {
  return [
    ...(row === rows - 1 ? [{ face: "front" as const, col }] : []),
    ...(col === cols - 1 ? [{ face: "right" as const, col: rows - 1 - row }] : []),
    ...(row === 0 ? [{ face: "back" as const, col: cols - 1 - col }] : []),
    ...(col === 0 ? [{ face: "left" as const, col: row }] : []),
  ];
}

/** The other way round: the case at this column of a side, by its row and column in the layer. */
export function caseBehind(face: Face, col: number, rows: number, cols: number): { row: number; col: number } {
  switch (face) {
    case "front":
      return { row: rows - 1, col };
    case "right":
      return { row: rows - 1 - col, col: cols - 1 };
    case "back":
      return { row: 0, col: cols - 1 - col };
    case "left":
      return { row: col, col: 0 };
  }
}

const OPPOSITE: Record<Face, Face> = { front: "back", back: "front", left: "right", right: "left" };

/** A photo that counts: the newest of its layer or side of its pallet. One of layer and face is set. */
export interface NewestPhoto {
  check: LineCheck;
  view: StackView;
  layer: number | null;
  face: Face | null;
}

/**
 * The photos the problem maps count: only the newest of each layer and side of a pallet; layer
 * photos saved without a pallet count on their own. Archived pallets are left out entirely.
 */
export function newestPhotos(pallets: readonly LinePallet[], checks: readonly LineCheck[], flow?: Flow): NewestPhoto[] {
  const chosen = new Set(pallets.filter((p) => !p.archivedAt && (!flow || p.flow === flow)).map((p) => p.id));
  const seen = new Set<string>();
  const out: NewestPhoto[] = [];
  for (const c of checks.toSorted(newestFirst)) {
    if (c.palletId ? !chosen.has(c.palletId) : !!flow) continue;
    const face = c.kind === "pallet" && c.palletId ? faceOf(c) : null;
    const layer = c.kind === "layer" ? c.layer : null;
    if (layer === null && !face) continue;
    const key = c.palletId ? `${c.palletId}:${face ?? `L${layer}`}` : `solo:${c.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(face ? { check: c, view: sideView(c, face), layer: null, face } : { check: c, view: layerView(c, layer!), layer, face: null });
  }
  return out;
}

/**
 * Problems by place over these photos: how many pallets had a problem at each case, and for each layer
 * number and each side, how often its own photos found one there. With `only`, every layer is drawn in that grid, and a layer photo that
 * shows another (it missed a row, say) isn't placed: its positions would land on the wrong cases.
 * At least `high` layers are drawn, so one nobody photographed still shows, as not captured. The
 * sides follow the same size, one row per layer; a side photo showing another number of rows is placed
 * by position, as a pallet's own page does.
 */
export function hotspots(photos: readonly NewestPhoto[], only: Grid | null = null, high = 0): Hotspots {
  const layerViews = new Map<number, StackView[]>();
  const sideViews = Object.fromEntries(FACES.map((f) => [f, [] as StackView[]])) as Record<Face, StackView[]>;
  const used = new Set<string>();
  for (const { check, view, layer, face } of photos) {
    if (face) sideViews[face].push(view);
    else layerViews.set(layer!, [...(layerViews.get(layer!) ?? []), view]);
    if (check.palletId) used.add(check.palletId);
  }
  const top = Math.max(high, ...layerViews.keys());
  const allLayers = [...layerViews.values()].flat().filter((v) => !only || shows(v, only));
  const aspects = allLayers.flatMap((v) => (v.placement === "measured" && v.aspect ? [v.aspect] : []));
  // A layer with nothing usable takes the grid most layers were found in.
  const layerGrid = only ?? commonGrid(allLayers);
  // A side is the outer faces of the layers' own cases, so it always takes their grid: one row per layer.
  const known = (face: Face): Grid | null =>
    layerGrid && top ? { rows: top, cols: face === "front" || face === "back" ? layerGrid.cols : layerGrid.rows } : null;
  // With no layers to go by, a side with nothing usable takes the opposite side's grid, else the other sides'.
  const sideGrid = (face: Face): Grid | null =>
    commonGrid(sideViews[OPPOSITE[face]]) ?? commonGrid(FACES.filter((f) => f !== face).flatMap((f) => sideViews[f]));
  const layers = Array.from({ length: top }, (_, i) => ({ layer: i + 1, ...zoneMap(layerViews.get(i + 1) ?? [], layerGrid, only) }));
  // Each pallet's cases: the worst its layer photo and the side photos showing that case found.
  const cases = layers.map((l) => emptyZones(l.zones.length, l.zones[0].length));
  const counter = new MarkCounter();
  for (const mine of Map.groupBy(photos, (p) => p.check.palletId ?? p.check.id).values()) {
    const placed = mine.filter((p) => p.view.placement !== "approximate");
    const sides = new Map<Face, (Verdict | null)[][]>();
    for (const { face, view } of placed) {
      const grid = face && known(face);
      if (grid) sides.set(face, zoneResults(view, grid, !shows(view, grid)));
    }
    layers.forEach(({ layer, zones }, i) => {
      const grid = { rows: zones.length, cols: zones[0].length };
      const own = placed.find((p) => p.layer === layer && (!only || shows(p.view, only)));
      const above = own && zoneResults(own.view, grid);
      cases[i].forEach((row, r) =>
        row.forEach((z, c) => {
          const seen = outerSides(r, c, grid.rows, grid.cols).map((s) => sides.get(s.face)?.[top - 1 - i][s.col] ?? null);
          count(z, seen.reduce(worse, above?.[r][c] ?? null));
        }),
      );
    });
    for (const p of placed) markPhoto(p);
    counter.next();
  }
  /** Puts what one photo found on the cases it is of. */
  function markPhoto({ view, layer, face }: NewestPhoto) {
    if (layer !== null && only && !shows(view, only)) return;
    const grid = face ? known(face) : { rows: layers[layer! - 1].zones.length, cols: layers[layer! - 1].zones[0].length };
    if (!grid) return;
    const at = (b: Box01): Place | null => {
      const m = center(b);
      const r = zoneOf(m.y, grid.rows);
      const c = zoneOf(m.x, grid.cols);
      if (!face) return { i: layer! - 1, r, c };
      const i = top - 1 - r;
      const behind = caseBehind(face, c, layers[i].zones.length, layers[i].zones[0].length);
      return behind.row < 0 || behind.col < 0 ? null : { i, r: behind.row, c: behind.col };
    };
    const places = view.cases.map(at);
    view.cases.forEach((c, k) => places[k] && counter.add(places[k], face ?? "top", c.marks));
    for (const s of view.spots) {
      const p = s.missing ? at(s) : null;
      if (p) counter.addMissing(p, s.verdict);
    }
    for (const g of view.gaps) {
      const [a, b] = [places[g.a], places[g.b]];
      if (a && b) counter.addGap(a, b, g.verdict, g.share);
    }
  }
  return {
    pallets: used.size,
    layers: layers.map((l, i) => ({ ...l, cases: cases[i], marks: cases[i].map((row, r) => row.map((z, c) => counter.tally({ i, r, c }, z.checks))) })),
    gaps: counter.tallyGaps(({ i, r, c }) => cases[i][r]?.[c]?.checks ?? 0),
    sides: Object.fromEntries(FACES.map((f) => [f, zoneMap(sideViews[f], known(f) ?? sideGrid(f), known(f), true)])) as Record<Face, ZoneMap>,
    aspect: aspects.length ? median(aspects) : null,
  };
}
