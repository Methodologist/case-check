/**
 * Pallets grouped by size (2 x 2 x 2, 2 x 2 x 3, ...: length by width by height, in cases), each with its own
 * problem map and numbers, so a trouble spot of one size isn't blurred by the others and shows up
 * across every saved pallet of that size. The length and width are the ones set on the saved pallet, or
 * read from its photos until they are; the height is its number of layers. Pallets of one size with different cases
 * (their case size, where set) are groups of their own, so cases of different sizes are never averaged together.
 */
import { savedKey, savedPallets, sessionKey, type SavedPallet } from "../checks/pallets";
import type { FindingCode } from "../results/types";
import { commonGrid, hotspots, newestPhotos, type Grid, type Hotspots, type NewestPhoto, type StackView, type ZoneCount } from "./stack";
import { layerZoneName, sideZoneName } from "./stack-scene";
import type { CaseSize, Flow, LineCheck, LinePallet, PalletSize } from "./types";
import { FACE_LABEL, FACES } from "./verification";

export interface TroubleSpot {
  /** "2-4"; none when the size isn't known, so no case can be named. */
  code: string | null;
  place: string;
  problems: number;
  checks: number;
}

export interface PalletType {
  /**
   * "2x2x3" (length x width x height, in cases), then "@286x152x222" where its pallets' case size is set (millimetres);
   * or "unknown" for pallets with no length and width set and no photo that shows them.
   */
  key: string;
  /** The pallets' case size, where set: the model is drawn at it. */
  caseSize: CaseSize | null;
  /** Null only when no height was planned and no layer photographed, or the rest is unknown. */
  layers: number | null;
  grid: Grid | null;
  map: Hotspots;
  /** Pallets with a layer or side photo, and the sessions they are from. */
  pallets: number;
  sessions: number;
  photos: number;
  /** When its newest photo was taken (ISO): the size worked on most recently comes first. */
  latest: string;
  pass: number;
  review: number;
  fail: number;
  /** Photos with at least one finding of each sort; one photo can count in several. */
  alignment: number;
  damage: number;
  missing: number;
  /** The cases with a problem on the most pallets, worst first. */
  worst: TroubleSpot[];
}

const ALIGNMENT: ReadonlySet<FindingCode> = new Set(["case_shifted", "case_rotated", "overhang", "pallet_lean"]);
const DAMAGE: ReadonlySet<FindingCode> = new Set(["damage", "top_bulging"]);
const WORST_SHOWN = 3;

/** The key of the size group a pallet is in (PalletType.key). */
export const palletKey = (k: KnownSize | undefined) =>
  k ? `${sizeKey(k)}${k.caseSize ? `@${k.caseSize.lengthMm}x${k.caseSize.widthMm}x${k.caseSize.heightMm}` : ""}` : "unknown";
/** The pallet size alone (no case size): the heading a size's groups go under. */
export const sizeKey = (k: Pick<KnownSize, "size" | "layers">) => `${k.size.wide}x${k.size.deep}x${k.layers ?? "any"}`;

function troubleSpots(map: Hotspots): TroubleSpot[] {
  const spots: TroubleSpot[] = [];
  const add = (zones: ZoneCount[][], name: (r: number, c: number, rows: number, cols: number) => Pick<TroubleSpot, "code" | "place">) =>
    zones.forEach((row, r) =>
      row.forEach((z, c) => {
        if (z.problems) spots.push({ ...name(r, c, zones.length, row.length), problems: z.problems, checks: z.checks });
      }),
    );
  for (const l of map.layers) {
    add(l.cases, (r, c, rows, cols) => ({
      code: l.grid === "none" ? null : `${l.layer}-${r * cols + c + 1}`,
      place: `Layer ${l.layer}, ${layerZoneName(r, c, rows, cols)}`,
    }));
  }
  // A side's problems are already on its cases, unless there are no known cases to put them on.
  if (map.layers.every((l) => l.grid === "none")) for (const f of FACES) add(map.sides[f].zones, (r, c, rows, cols) => ({ code: null, place: `${FACE_LABEL[f]}, ${sideZoneName(r, c, rows, cols)}` }));
  // By how many pallets, not by share: one bad pallet out of one isn't a pattern.
  return spots.toSorted((a, b) => b.problems - a.problems || b.problems / b.checks - a.problems / a.checks).slice(0, WORST_SHOWN);
}

export interface KnownSize {
  size: PalletSize;
  /** Layers high: as planned, else the highest one photographed. */
  layers: number | null;
  /** Where the length and width are from: "set" by the owner, or read from the "photos". */
  from: "set" | "photos";
  /** The saved pallet's case size, where set. */
  caseSize: CaseSize | null;
}

/**
 * Every pallet's size, by pallet id. A size belongs to the saved pallet, not to one pallet or photo:
 * the one its owner set, else the layout most layer photos of all its pallets show. Pallets with
 * neither are left out. The height is the pallet's own planned layers, where it has them.
 */
export function palletSizes(pallets: readonly LinePallet[], checks: readonly LineCheck[]): Map<string, KnownSize> {
  const saved = new Map<string, { pallets: LinePallet[]; views: StackView[]; top: number }>();
  const views = Map.groupBy(newestPhotos(pallets, checks).filter((n) => n.layer !== null && n.check.palletId), (n) => n.check.palletId!);
  for (const p of pallets.toSorted((a, b) => b.startedAt.localeCompare(a.startedAt))) {
    const g = saved.get(savedKey(p)) ?? { pallets: [], views: [], top: 0 };
    const mine = views.get(p.id) ?? [];
    g.pallets.push(p);
    g.views.push(...mine.map((n) => n.view));
    g.top = Math.max(g.top, ...mine.map((n) => n.layer!));
    saved.set(savedKey(p), g);
  }
  const out = new Map<string, KnownSize>();
  for (const g of saved.values()) {
    const set = g.pallets.find((p) => p.size)?.size ?? null;
    const grid = set ? null : commonGrid(g.views);
    const size = set ?? (grid && { wide: grid.cols, deep: grid.rows });
    if (!size) continue;
    const layers = g.pallets.find((p) => p.layersPlanned)?.layersPlanned ?? (g.top || null);
    // Set on every session of the saved pallet; the newest that has it, in case one missed it.
    const caseSize = g.pallets.find((p) => p.caseSize)?.caseSize ?? null;
    for (const p of g.pallets) out.set(p.id, { size: p.size ?? size, layers: p.layersPlanned ?? layers, from: set ? "set" : "photos", caseSize });
  }
  return out;
}

/**
 * The kinds of cell (palletizing, depalletizing) that have pallets, the one worked on most recently first: by the newest
 * photo of its pallets or the newest pallet started, whichever is later. Archived pallets don't make a kind recent, but
 * a kind with only archived pallets is still listed, last. A tie keeps the order given.
 */
export function flowsByRecent(flows: readonly Flow[], pallets: readonly LinePallet[], checks: readonly LineCheck[]): Flow[] {
  const flowOf = new Map(pallets.filter((p) => !p.archivedAt).map((p) => [p.id, p.flow]));
  const latest = new Map<Flow, string>();
  const seen = (f: Flow | undefined, at: string) => {
    if (f && at > (latest.get(f) ?? "")) latest.set(f, at);
  };
  for (const p of pallets) if (!p.archivedAt) seen(p.flow, p.startedAt);
  for (const c of checks) if (c.palletId) seen(flowOf.get(c.palletId), c.capturedAt);
  return flows.filter((f) => pallets.some((p) => p.flow === f)).toSorted((a, b) => (latest.get(b) ?? "").localeCompare(latest.get(a) ?? ""));
}

/**
 * The saved pallets under each size's key (PalletType.key), for a list beside its model.
 * A pallet with no photos yet is listed too, so a key here may have no PalletType. Archived ones are left out.
 */
export function palletsBySize<P extends LinePallet>(pallets: readonly P[], sizes: ReadonlyMap<string, KnownSize>): Map<string, SavedPallet<P>[]> {
  const bySize = Map.groupBy(pallets.filter((p) => !p.archivedAt), (p) => palletKey(sizes.get(p.id)));
  return new Map([...bySize].map(([key, ps]) => [key, savedPallets(ps)]));
}

/**
 * One group per pallet size, the one with the newest photo first (the pallet worked on most recently); pallets whose size
 * isn't known yet come last.
 * `loose` counts photos saved without a pallet: nothing says what size of pallet they are from, so
 * they are in no group.
 */
export function palletTypes(
  pallets: readonly LinePallet[],
  checks: readonly LineCheck[],
  sizes: ReadonlyMap<string, KnownSize> = palletSizes(pallets, checks),
): { types: PalletType[]; loose: number } {
  const groups = new Map<string, { known: KnownSize | undefined; photos: NewestPhoto[]; pallets: Set<string>; sessions: Set<string> }>();
  const sessionOf = new Map(pallets.map((p) => [p.id, sessionKey(p)]));
  let loose = 0;
  for (const n of newestPhotos(pallets, checks)) {
    const id = n.check.palletId;
    if (!id) {
      loose++;
      continue;
    }
    const known = sizes.get(id);
    const g = groups.get(palletKey(known)) ?? { known, photos: [], pallets: new Set<string>(), sessions: new Set<string>() };
    g.photos.push(n);
    g.pallets.add(id);
    g.sessions.add(sessionOf.get(id)!);
    groups.set(palletKey(known), g);
  }
  const having = (photos: readonly NewestPhoto[], codes: ReadonlySet<FindingCode>) =>
    photos.filter((n) => n.check.findings.some((f) => codes.has(f.code))).length;

  const types = [...groups]
    .map(([key, { known, photos, pallets: counted, sessions }]): PalletType => {
      const grid = known ? { rows: known.size.deep, cols: known.size.wide } : null;
      const layers = known?.layers ?? null;
      const map = hotspots(photos, grid, layers ?? 0);
      const verdicts = (v: LineCheck["verdict"]) => photos.filter((n) => n.check.verdict === v).length;
      return {
        key,
        caseSize: known?.caseSize ?? null,
        layers,
        grid,
        map,
        pallets: counted.size,
        sessions: sessions.size,
        photos: photos.length,
        latest: photos.reduce((a, n) => (n.check.capturedAt > a ? n.check.capturedAt : a), ""),
        pass: verdicts("pass"),
        review: verdicts("review"),
        fail: verdicts("fail"),
        alignment: having(photos, ALIGNMENT),
        damage: having(photos, DAMAGE),
        missing: having(photos, new Set<FindingCode>(["case_missing"])),
        worst: troubleSpots(map),
      };
    })
    .toSorted((a, b) => Number(!a.grid) - Number(!b.grid) || b.latest.localeCompare(a.latest) || b.pallets - a.pallets || a.key.localeCompare(b.key));
  return { types, loose };
}
