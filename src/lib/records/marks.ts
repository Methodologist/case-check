/**
 * What is wrong with a case and where, for drawing on the 3D pallets: damage as a splat where it was seen,
 * a gap as a glow along the edge between two cases, a problem of the whole case (turned, shifted, bulging)
 * as the case's colour, a missing one as an outline. The same for one pallet's photos and added up over many.
 */
import type { Finding, Verdict } from "../results/types";
import type { Face } from "./verification";

export type Problem = Exclude<Verdict, "pass">;

/** Fractions (0 to 1) of whatever it is part of, from the top left. */
export interface Box01 {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** How many checked something, how many of those had a problem, and how many of those failed. */
export interface ZoneCount {
  checks: number;
  problems: number;
  fails: number;
}

/** One case's problems in one photo, by how each is drawn. */
export interface CaseMarks {
  /** spot: where on the case, as fractions of it; null when the photo was saved without one. */
  damage: { verdict: Problem; spot: Box01 | null } | null;
  turned: Problem | null;
  /** Off its planned slot. */
  shifted: Problem | null;
  /** A problem with no mark of its own (a label, a bulge): the case itself takes the colour. */
  other: Problem | null;
}

/** A gap between two of a photo's cases (indexes into its cases). */
export interface GapSeen {
  a: number;
  b: number;
  verdict: Problem;
  /** Share of a case's width; null when it wasn't saved. */
  share: number | null;
}

export const NO_MARKS: CaseMarks = { damage: null, turned: null, shifted: null, other: null };

export const worseProblem = (a: Problem | null, b: Problem | null): Problem | null => (a === "fail" || b === "fail" ? "fail" : (a ?? b));

/** A gap's width as saved, or read back from the text of a check saved before it was. */
export function gapShare(f: Finding): number | null {
  if (f.share !== undefined) return f.share;
  const m = f.detail.match(/(\d+(?:\.\d+)?)% of a case width/);
  return m ? Number(m[1]) / 100 : null;
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** A finding's damage spot as fractions of its case (both given as fractions of the photo). */
function spotIn(f: Finding, box: Box01 | undefined): Box01 | null {
  if (!f.spot || !box || box.w <= 0 || box.h <= 0) return null;
  const x = clamp01((f.spot.x - box.x) / box.w);
  const y = clamp01((f.spot.y - box.y) / box.h);
  return { x, y, w: Math.min(1 - x, f.spot.w / box.w), h: Math.min(1 - y, f.spot.h / box.h) };
}

/**
 * One case's marks from the findings about it. `box` is the case in the photo. A gap's finding is about two
 * cases and drawn between them, so it is left out here (`between`).
 */
export function caseMarks(findings: readonly Finding[], box: Box01 | undefined, between: ReadonlySet<Finding> = new Set()): CaseMarks {
  let m = NO_MARKS;
  for (const f of findings) {
    if (between.has(f)) continue;
    if (f.code === "damage") m = { ...m, damage: { verdict: worseProblem(m.damage?.verdict ?? null, f.verdict)!, spot: spotIn(f, box) ?? m.damage?.spot ?? null } };
    else if (f.code === "case_rotated") m = { ...m, turned: worseProblem(m.turned, f.verdict) };
    else if (f.code === "case_shifted") m = { ...m, shifted: worseProblem(m.shifted, f.verdict) };
    else m = { ...m, other: worseProblem(m.other, f.verdict) };
  }
  return m;
}

/** A face is this many squares each way when damage spots are added up on it. */
export const HEAT = 12;

/** How many of these spots cover each square of the face, row by row from its top left, as a share of the most covered. */
export function heatOf(spots: readonly Box01[]): number[] {
  const heat = Array.from({ length: HEAT * HEAT }, (_, k) => {
    const x = ((k % HEAT) + 0.5) / HEAT;
    const y = (Math.floor(k / HEAT) + 0.5) / HEAT;
    // A spot thinner than a square still covers the one its middle is in.
    const near = (p: number, from: number, size: number) => Math.abs(p - (from + size / 2)) <= Math.max(size, 1 / HEAT) / 2;
    return spots.filter((s) => near(x, s.x, s.w) && near(y, s.y, s.h)).length;
  });
  const most = Math.max(...heat);
  return most ? heat.map((v) => v / most) : heat;
}

export type MarkFace = "top" | Face;

const none = (): ZoneCount => ({ checks: 0, problems: 0, fails: 0 });

/** One case's marks over many pallets: how many had each. `checks` is the pallets that case was checked on. */
export interface CaseTally {
  /** Per face the damage was seen on. heat: where on it (heatOf); null when no photo saved a spot. */
  damage: Partial<Record<MarkFace, ZoneCount & { heat: number[] | null }>>;
  /** Damage on any face, each pallet once. */
  damaged: ZoneCount;
  turned: ZoneCount;
  shifted: ZoneCount;
  missing: ZoneCount;
  /** A gap to at least one neighbour. */
  gap: ZoneCount;
  other: ZoneCount;
  /** Turned, shifted or another problem of the whole case, each pallet once: what colours the case. */
  whole: ZoneCount;
}

/** A gap between two neighbouring cases over many pallets. */
export interface GapTally {
  layer: number;
  /** "x": between columns col and col + 1 of this row. "z": between rows row and row + 1 of this column. */
  axis: "x" | "z";
  row: number;
  col: number;
  count: ZoneCount;
  /** Average width over the pallets that had it, as a share of a case's width. */
  share: number | null;
}

/** One pallet's marks for one case, from all its photos. */
interface PalletCase {
  damage: Map<MarkFace, { verdict: Problem; spots: Box01[] }>;
  turned: Problem | null;
  shifted: Problem | null;
  missing: Problem | null;
  gap: Problem | null;
  other: Problem | null;
}

/** Where a case is in the stack: its layer's index from the bottom, and its row (from the back) and column. */
export interface Place {
  i: number;
  r: number;
  c: number;
}

/** Collects one pallet's marks, then adds them to the totals, so each pallet counts once however many photos show a problem. */
export class MarkCounter {
  private readonly totals = new Map<string, CaseTally & { spots: Map<MarkFace, Box01[]> }>();
  private readonly gapTotals = new Map<string, { gap: Omit<GapTally, "count" | "share">; count: ZoneCount; shares: number[] }>();
  private cases = new Map<string, PalletCase>();
  private gaps = new Map<string, { gap: Omit<GapTally, "count" | "share">; verdict: Problem; share: number | null }>();

  private at(p: Place): PalletCase {
    const key = `${p.i},${p.r},${p.c}`;
    let e = this.cases.get(key);
    if (!e) this.cases.set(key, (e = { damage: new Map(), turned: null, shifted: null, missing: null, gap: null, other: null }));
    return e;
  }

  add(p: Place, face: MarkFace, m: CaseMarks): void {
    if (!m.damage && !m.turned && !m.shifted && !m.other) return;
    const e = this.at(p);
    if (m.damage) {
      const d = e.damage.get(face) ?? { verdict: m.damage.verdict, spots: [] };
      e.damage.set(face, { verdict: worseProblem(d.verdict, m.damage.verdict)!, spots: m.damage.spot ? [...d.spots, m.damage.spot] : d.spots });
    }
    e.turned = worseProblem(e.turned, m.turned);
    e.shifted = worseProblem(e.shifted, m.shifted);
    e.other = worseProblem(e.other, m.other);
  }

  addMissing(p: Place, v: Problem): void {
    const e = this.at(p);
    e.missing = worseProblem(e.missing, v);
  }

  /** Whether the two cases are next to each other: only then is there a line to draw between them. */
  addGap(a: Place, b: Place, verdict: Problem, share: number | null): boolean {
    if (a.i !== b.i || Math.abs(a.r - b.r) + Math.abs(a.c - b.c) !== 1) return false;
    const gap = { layer: a.i + 1, axis: a.r === b.r ? ("x" as const) : ("z" as const), row: Math.min(a.r, b.r), col: Math.min(a.c, b.c) };
    const key = Object.values(gap).join();
    const had = this.gaps.get(key);
    this.gaps.set(key, { gap, verdict: worseProblem(had?.verdict ?? null, verdict)!, share: had?.share && share ? Math.max(had.share, share) : (had?.share ?? share) });
    for (const p of [a, b]) {
      const e = this.at(p);
      e.gap = worseProblem(e.gap, verdict);
    }
    return true;
  }

  /** The pallet is done: count it. */
  next(): void {
    const count = (z: ZoneCount, v: Problem | null) => {
      if (!v) return;
      z.problems++;
      if (v === "fail") z.fails++;
    };
    for (const [key, e] of this.cases) {
      let t = this.totals.get(key);
      if (!t) this.totals.set(key, (t = { ...emptyTally(), spots: new Map() }));
      let any: Problem | null = null;
      for (const [face, d] of e.damage) {
        any = worseProblem(any, d.verdict);
        count((t.damage[face] ??= { ...none(), heat: null }), d.verdict);
        // Each pallet's own spots count once per square, however many photos of that face it has (only the newest is used).
        t.spots.set(face, [...(t.spots.get(face) ?? []), ...d.spots]);
      }
      count(t.damaged, any);
      for (const k of ["turned", "shifted", "missing", "gap", "other"] as const) count(t[k], e[k]);
      count(t.whole, worseProblem(worseProblem(e.turned, e.shifted), e.other));
    }
    for (const [key, g] of this.gaps) {
      const t = this.gapTotals.get(key) ?? { gap: g.gap, count: none(), shares: [] };
      count(t.count, g.verdict);
      if (g.share !== null) t.shares.push(g.share);
      this.gapTotals.set(key, t);
    }
    this.cases = new Map();
    this.gaps = new Map();
  }

  /** A case's totals; `checks` is on how many pallets it was checked. */
  tally(p: Place, checks: number): CaseTally {
    const t = this.totals.get(`${p.i},${p.r},${p.c}`);
    if (!t) return emptyTally();
    const { spots, ...rest } = t;
    const of = <T extends ZoneCount>(z: T): T => ({ ...z, checks });
    return {
      damage: Object.fromEntries(Object.entries(rest.damage).map(([f, z]) => [f, { ...of(z), heat: spots.get(f as MarkFace)?.length ? heatOf(spots.get(f as MarkFace)!) : null }])),
      damaged: of(rest.damaged),
      turned: of(rest.turned),
      shifted: of(rest.shifted),
      missing: of(rest.missing),
      gap: of(rest.gap),
      other: of(rest.other),
      whole: of(rest.whole),
    };
  }

  /** The gaps; `checksAt` gives on how many pallets a case was checked. */
  tallyGaps(checksAt: (p: Place) => number): GapTally[] {
    return [...this.gapTotals.values()]
      .map(({ gap, count, shares }) => {
        const a = { i: gap.layer - 1, r: gap.row, c: gap.col };
        const b = gap.axis === "x" ? { ...a, c: a.c + 1 } : { ...a, r: a.r + 1 };
        return {
          ...gap,
          count: { ...count, checks: Math.max(count.problems, checksAt(a), checksAt(b)) },
          share: shares.length ? shares.reduce((s, v) => s + v, 0) / shares.length : null,
        };
      })
      .toSorted((a, b) => a.layer - b.layer || a.row - b.row || a.col - b.col || a.axis.localeCompare(b.axis));
  }
}

const emptyTally = (): CaseTally => ({ damage: {}, damaged: none(), turned: none(), shifted: none(), missing: none(), gap: none(), other: none(), whole: none() });
