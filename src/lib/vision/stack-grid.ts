/**
 * Stack grid: does each outline belong to the load?
 *
 * Seen from the side, a load is rows of cases. The full rows (the "core") set where the load is:
 * its bottom, its top and its sides. Two mistakes the model makes show up against that grid:
 *
 * - Something below the bottom full row is the pallet or the floor (a pallet block looks a lot like
 *   a small light case). A case can't sit under the bottom layer, so it is left out, never judged.
 * - One case outlined as two narrow pieces: within a row, two neighbours that are each much
 *   narrower than the row's typical case, but together about one case wide with no gap, are joined.
 *
 * Above the top full row is different: a partial top layer is normal. Something there counts if it
 * rests on the load, within its sides; otherwise (a box on a shelf behind, say) it is left out.
 *
 * Widths are compared within each row, not down columns, because interlocked layers alternate
 * long and short faces, so columns don't line up from one row to the next.
 */
import type { Box } from "./carton-seg";
import type { Carton, CartonResult } from "./carton-model";
import { MIN_ALIGN_SCORE } from "./faces";

export const GRID = {
  /** A core row has at least this share of the fullest row's cases (and at least 2). */
  coreShare: 0.5,
  /** Above the load: the outline's bottom must be within this many case heights of the load's top. */
  restOn: 0.5,
  /** And its centre within this many case widths of the load's sides. */
  sideSlack: 0.5,
  /** Join two neighbours only if each is narrower than this share of the row's typical case... */
  pieceMax: 0.75,
  /** ...together they span this range of it... */
  joinMin: 0.8,
  joinMax: 1.25,
  /** ...and the space between them is at most this share of it. */
  joinGap: 0.1,
} as const;

export type IgnoredReason = "below" | "above";

export const IGNORED_TEXT: Record<IgnoredReason, string> = {
  below: "Ignored: below the load (pallet or floor)",
  above: "Ignored: not resting on the load",
};

export interface StackGrid {
  /** Indexes of outlines that belong to the load, in their original order. */
  keep: number[];
  ignored: { index: number; reason: IgnoredReason }[];
  /** Pairs of neighbouring outlines that are one case, left then right. */
  joins: [number, number][];
}

interface Row {
  members: number[];
  y0: number;
  y1: number;
}

const width = (b: Box) => b[2] - b[0];
const height = (b: Box) => b[3] - b[1];
const centreX = (b: Box) => (b[0] + b[2]) / 2;
const centreY = (b: Box) => (b[1] + b[3]) / 2;

function median(xs: number[]): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Rows of outlines, top to bottom, each left to right: boxes overlapping by at least half their height. */
export function groupRows(boxes: readonly Box[]): Row[] {
  const order = boxes.map((_, i) => i).sort((i, j) => centreY(boxes[i]) - centreY(boxes[j]));
  const rows: Row[] = [];
  for (const i of order) {
    const [, y0, , y1] = boxes[i];
    const row = rows.find((r) => Math.min(r.y1, y1) - Math.max(r.y0, y0) >= 0.5 * Math.min(r.y1 - r.y0, y1 - y0));
    if (row) {
      row.members.push(i);
      // The row's span is the average, so one tall outline doesn't pull the next row in.
      row.y0 = (row.y0 * (row.members.length - 1) + y0) / row.members.length;
      row.y1 = (row.y1 * (row.members.length - 1) + y1) / row.members.length;
    } else rows.push({ members: [i], y0, y1 });
  }
  rows.sort((a, b) => (a.y0 + a.y1) - (b.y0 + b.y1));
  for (const r of rows) r.members.sort((i, j) => boxes[i][0] - boxes[j][0]);
  return rows;
}

/**
 * Fit the load's grid. Only confident outlines (MIN_ALIGN_SCORE) decide where the core rows are, so
 * a row of faint guesses can't become the load. With no row of 2 or more, there is no grid to fit
 * and everything is kept.
 */
export function fitStackGrid(cases: readonly { box: Box; score?: number }[], minScore = MIN_ALIGN_SCORE): StackGrid {
  const all = cases.map((_, i) => i);
  const boxes = cases.map((c) => c.box);
  const rows = groupRows(boxes);
  const strong = (i: number) => (cases[i].score ?? 1) >= minScore;
  const counts = rows.map((r) => r.members.filter(strong).length);
  const most = Math.max(0, ...counts);
  if (most < 2) return { keep: all, ignored: [], joins: [] };

  const need = Math.max(2, Math.ceil(most * GRID.coreShare));
  const core = rows.flatMap((_, k) => (counts[k] >= need ? [k] : []));
  const first = core[0];
  const last = core[core.length - 1];
  const coreCases = core.flatMap((k) => rows[k].members);
  const caseH = median(coreCases.map((i) => height(boxes[i])));
  const caseW = median(coreCases.map((i) => width(boxes[i])));
  const loadTop = Math.min(...rows[first].members.map((i) => boxes[i][1]));
  const loadBottom = Math.max(...rows[last].members.map((i) => boxes[i][3]));
  const left = median(core.map((k) => boxes[rows[k].members[0]][0]));
  const right = median(core.map((k) => boxes[rows[k].members[rows[k].members.length - 1]][2]));

  const ignored: StackGrid["ignored"] = [];
  rows.forEach((r, k) => {
    for (const i of r.members) {
      const b = boxes[i];
      if (k > last && centreY(b) > loadBottom) ignored.push({ index: i, reason: "below" });
      else if (k < first) {
        const rests = b[3] >= loadTop - GRID.restOn * caseH;
        const within = centreX(b) >= left - GRID.sideSlack * caseW && centreX(b) <= right + GRID.sideSlack * caseW;
        if (!rests || !within) ignored.push({ index: i, reason: "above" });
      }
    }
  });
  const out = new Set(ignored.map((g) => g.index));

  const joins: [number, number][] = [];
  for (const r of rows) {
    const members = r.members.filter((i) => !out.has(i));
    if (members.length < 3) continue; // too few to know the row's typical case
    const w = median(members.map((i) => width(boxes[i])));
    for (let m = 0; m + 1 < members.length; m++) {
      const a = boxes[members[m]], b = boxes[members[m + 1]];
      const span = Math.max(a[2], b[2]) - Math.min(a[0], b[0]);
      if (
        width(a) < GRID.pieceMax * w &&
        width(b) < GRID.pieceMax * w &&
        span >= GRID.joinMin * w &&
        span <= GRID.joinMax * w &&
        b[0] - a[2] <= GRID.joinGap * w
      ) {
        joins.push([members[m], members[m + 1]]);
        m++; // each outline joins at most once
      }
    }
  }
  return { keep: all.filter((i) => !out.has(i)), ignored, joins };
}

/** One case from two outlines: everything combined, angles from the bigger piece. */
export function joinCartons(a: Carton, b: Carton): Carton {
  const big = a.outline.areaPx >= b.outline.areaPx ? a : b;
  return {
    box: [Math.min(a.box[0], b.box[0]), Math.min(a.box[1], b.box[1]), Math.max(a.box[2], b.box[2]), Math.max(a.box[3], b.box[3])],
    score: Math.max(a.score, b.score),
    mask: a.mask.map((v, p) => (v || b.mask[p] ? 1 : 0)),
    outline: { points: [...a.outline.points, ...b.outline.points], areaPx: a.outline.areaPx + b.outline.areaPx },
    edge: big.edge,
    // One front across both pieces; whether a side shows is unknown, so no crease is claimed.
    faces:
      a.faces && b.faces
        ? {
            left: Math.min(a.faces.left, b.faces.left),
            right: Math.max(a.faces.right, b.faces.right),
            crease: null,
            side: null,
            front: [Math.min(a.faces.front[0], b.faces.front[0]), Math.max(a.faces.front[1], b.faces.front[1])],
          }
        : null,
    frontEdge: big.frontEdge,
    // Not judged: each piece was scored from a crop of half the case, and the damage model, trained
    // on whole cases, reads the cut as damage. The page says the case wasn't checked.
    damage: null,
  };
}

export interface GridApplied {
  /** The result with ignored outlines removed and split ones joined, numbered as before. */
  result: CartonResult;
  ignored: { box: Box; reason: IgnoredReason }[];
  /** Indexes into the new result.cartons of cases that were joined from two outlines. */
  joined: number[];
}

/** Apply the grid to a model result: what the stack checks and the saved count then use. */
export function applyStackGrid(result: CartonResult): GridApplied {
  const grid = fitStackGrid(result.cartons);
  const partner = new Map<number, number>();
  for (const [a, b] of grid.joins) partner.set(a, b).set(b, -1);
  const cartons: Carton[] = [];
  const joined: number[] = [];
  for (const i of grid.keep) {
    const p = partner.get(i);
    if (p === -1) continue; // the right-hand piece, already joined into its neighbour
    if (p !== undefined) {
      joined.push(cartons.length);
      cartons.push(joinCartons(result.cartons[i], result.cartons[p]));
    } else cartons.push(result.cartons[i]);
  }
  return {
    result: { ...result, cartons },
    ignored: grid.ignored.map((g) => ({ box: result.cartons[g.index].box, reason: g.reason })),
    joined,
  };
}
