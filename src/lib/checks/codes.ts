/**
 * Barcodes and QR codes read off a check's photo: how they are saved with the check (details.codes),
 * which case each one is on, and the list the pages show, grouped by what the code says, so a case
 * carrying a different code stands out. Also the codes OpenCV's finder saw where nothing could be read
 * (details.codesUnread), so a label that is there but unreadable shows as such, but only on a photo where some
 * code was read: with none read, the cases are taken as unlabelled (the finder also fires on stretch wrap's
 * streaks and tape). A list only: it never changes the check's verdict.
 */
import { z } from "zod";

/** Most codes kept from one photo. */
export const MAX_CODES = 100;
/** Longest code text kept (a GS1 label's text is well under this). */
export const MAX_CODE_TEXT = 300;

/** A code's four corners, as shares of the photo's width and height. */
export type Quad = [number, number][];

const quad = z.array(z.tuple([z.number().min(-1).max(2), z.number().min(-1).max(2)])).length(4);

/** One code as saved with a check. */
export interface SeenCode {
  /** The reader's name for its type, e.g. "ITF14", "QRCode". */
  format: string;
  /** What it says, as text (GS1 codes in their printed form, "(01)…"). */
  text: string;
  /** The name of the case it's printed on ("2-3"), or null when it isn't inside one case's outline. */
  case: string | null;
  /** Where it is in the photo (missing on codes saved before positions were kept). */
  quad?: Quad;
}

export const seenCode = z.object({
  format: z.string().min(1).max(40),
  text: z.string().max(MAX_CODE_TEXT),
  case: z.string().max(20).nullable(),
  quad: quad.optional(),
});

/** A code OpenCV's finder saw where the reader read nothing: a label that is there but couldn't be read. */
export interface UnreadCode {
  kind: "barcode" | "qr";
  case: string | null;
  quad: Quad;
}

export const unreadCode = z.object({ kind: z.enum(["barcode", "qr"]), case: z.string().max(20).nullable(), quad });

const savedUnread = z.array(unreadCode).max(MAX_CODES);

/**
 * The codes seen but not read with a check; empty when none (or saved before they were looked for), and empty
 * when no code was read on the photo: then its cases are taken as unlabelled (see labelled).
 */
export function unreadOf(details: Record<string, unknown>): UnreadCode[] {
  if (!labelled(codesOf(details))) return [];
  const parsed = savedUnread.safeParse(details.codesUnread);
  return parsed.success ? parsed.data : [];
}

/**
 * Whether a photo's cases are labelled at all: some code was read on it. With none read, a shape the finder saw
 * is taken as something else (stretch wrap's streaks, tape, print), not an unreadable label.
 */
export const labelled = (codes: readonly unknown[] | null | undefined): boolean => !!codes?.length;

/** What a photo shows when no code was read on it. */
export const NO_LABELS = "No labeled boxes shown";

/** Corners kept to four decimals (a tenth of a pixel on a 1000-pixel photo). */
export const roundQuad = (q: readonly { x: number; y: number }[]): Quad => q.map((p) => [Math.round(p.x * 1e4) / 1e4, Math.round(p.y * 1e4) / 1e4]);

/** A quad's bounding box, [x0, y0, x1, y1]. */
export function quadBox(q: Quad): [number, number, number, number] {
  const xs = q.map((p) => p[0]);
  const ys = q.map((p) => p[1]);
  return [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)];
}

export const quadCentre = (q: Quad): { x: number; y: number } => ({ x: q.reduce((s, p) => s + p[0], 0) / q.length, y: q.reduce((s, p) => s + p[1], 0) / q.length });

const inBox = (p: { x: number; y: number }, [x0, y0, x1, y1]: readonly number[]) => p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1;

const longSide = (q: Quad) => {
  const [x0, y0, x1, y1] = quadBox(q);
  return Math.max(x1 - x0, y1 - y0);
};

/**
 * Whether two shapes are the same label: the centre of either inside the other's box, or the centres closer
 * than half the bigger one's long side. (The reader gives a 1-D barcode's position as a thin line along the
 * row it read, which can sit just outside the finder's box round the bars.)
 */
export function sameLabel(a: Quad, b: Quad): boolean {
  if (inBox(quadCentre(a), quadBox(b)) || inBox(quadCentre(b), quadBox(a))) return true;
  const [ca, cb] = [quadCentre(a), quadCentre(b)];
  return Math.hypot(ca.x - cb.x, ca.y - cb.y) < 0.5 * Math.max(longSide(a), longSide(b));
}

/**
 * Whether the reader's corners are the whole code: true for 2-D codes (QR, DataMatrix, Aztec, PDF417), false for a
 * 1-D barcode, whose position is a line along the row read. Only the latter takes the finder's shape: beside other
 * QR codes the finder can join parts of two into one shape that isn't either.
 */
export const fullOutline = (format: string): boolean => /QR|DataMatrix|Aztec|PDF417|MaxiCode/i.test(format);

/** The finder's shape round a code that was read, if it found one: a fuller outline of the label than the reader's. */
export const finderShapeFor = <T extends { quad: Quad }>(read: Quad, shapes: readonly T[]): T | undefined => shapes.find((s) => sameLabel(read, s.quad));

/** The finder's shapes that the reader didn't read. Two finders can report one label: the later copy is dropped. */
export function notReadShapes<T extends { quad: Quad }>(shapes: readonly T[], read: readonly Quad[]): T[] {
  const out: T[] = [];
  for (const s of shapes) if (!read.some((r) => sameLabel(s.quad, r)) && !out.some((o) => sameLabel(s.quad, o.quad))) out.push(s);
  return out;
}

/**
 * Cases on which nothing was read and nothing was seen, when the photo has codes on other cases (labels
 * are in use, so these are worth a look). Empty when no code was read at all (a photo where labels face away).
 */
export function casesWithoutCode(names: readonly string[], codes: readonly SeenCode[], unread: readonly UnreadCode[]): string[] {
  if (!codes.some((c) => c.case !== null)) return [];
  return names.filter((n) => !codes.some((c) => c.case === n) && !unread.some((u) => u.case === n));
}

/** A letter for each distinct code (A for the most common), to tag it on the picture and in its list. */
export const codeLetter = (i: number): string => (i < 26 ? String.fromCharCode(65 + i) : String(i + 1));

const savedCodes = z.array(seenCode).max(MAX_CODES);

/** The codes saved with a check; null when it has none recorded (saved before codes were read, or the reader failed). */
export function codesOf(details: Record<string, unknown>): SeenCode[] | null {
  const parsed = savedCodes.safeParse(details.codes);
  return parsed.success ? parsed.data : null;
}

/** Control characters out (they don't print and can hide a difference), and the length capped. */
export const cleanText = (text: string): string =>
  // eslint-disable-next-line no-control-regex
  text.replace(/[\u0000-\u001f\u007f]/g, "␣").slice(0, MAX_CODE_TEXT);

const LABELS: Record<string, string> = {
  ITF14: "ITF-14",
  ITF: "ITF",
  Code128: "Code 128",
  Code39: "Code 39",
  Code93: "Code 93",
  EAN13: "EAN-13",
  EAN8: "EAN-8",
  UPCA: "UPC-A",
  UPCE: "UPC-E",
  DataBar: "GS1 DataBar",
  DataBarExp: "GS1 DataBar Expanded",
  QRCode: "QR",
  MicroQRCode: "Micro QR",
  DataMatrix: "DataMatrix",
  PDF417: "PDF417",
  Aztec: "Aztec",
};

/** A short, familiar name for a code type. */
export const formatLabel = (format: string): string => LABELS[format] ?? format.replace(/([a-z])([A-Z0-9])/g, "$1 $2");

/**
 * Which case a code is on: the smallest case outline (boxes as [x0, y0, x1, y1]) that holds the code's
 * centre, or -1 when none does.
 */
export function caseFor(at: { x: number; y: number }, boxes: readonly (readonly [number, number, number, number])[]): number {
  let best = -1;
  let bestArea = Infinity;
  boxes.forEach(([x0, y0, x1, y1], i) => {
    if (at.x < x0 || at.x > x1 || at.y < y0 || at.y > y1) return;
    const a = (x1 - x0) * (y1 - y0);
    if (a < bestArea) [best, bestArea] = [i, a];
  });
  return best;
}

/** The codes that say the same thing, together. */
export interface CodeGroup {
  text: string;
  /** Code types it was read as (usually one). */
  formats: string[];
  /** How many times it was read. */
  count: number;
  /** The cases it was on, in their natural order (1-2 before 1-10; layers' cases before the sides'); codes on no case aren't listed here. */
  cases: string[];
  /** Read but not on any one case. */
  offCase: number;
}

/** Case names in reading order, numbers by value: 1-2 before 1-10, "Back 2" before "Back 10". */
const byName = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });

/** Codes grouped by their text, the most common first (so the odd ones out come last). */
export function groupCodes(codes: readonly SeenCode[]): CodeGroup[] {
  const groups = new Map<string, CodeGroup>();
  for (const c of codes) {
    const g = groups.get(c.text) ?? { text: c.text, formats: [], count: 0, cases: [], offCase: 0 };
    g.count++;
    if (!g.formats.includes(c.format)) g.formats.push(c.format);
    if (c.case === null) g.offCase++;
    else if (!g.cases.includes(c.case)) g.cases.push(c.case);
    groups.set(c.text, g);
  }
  for (const g of groups.values()) g.cases.sort(byName);
  return [...groups.values()].sort((a, b) => b.count - a.count || a.text.localeCompare(b.text));
}

/** One line for the list's heading. */
export function codesHeadline(groups: readonly CodeGroup[]): string {
  const n = groups.reduce((s, g) => s + g.count, 0);
  if (!n) return NO_LABELS;
  if (groups.length === 1) return n === 1 ? "1 code read." : `${n} codes read, all the same.`;
  return `${n} codes read: ${groups.length} different.`;
}

/** A saved check, as far as its codes go. */
export interface CodeSource {
  kind: string;
  details: Record<string, unknown>;
}

/**
 * Every code across a pallet's photos, each case named so it can be found: a layer photo's cases are
 * already unique ("2-3"); in other photos the case number is prefixed with which photo (`where`, e.g.
 * "Front 3"). Also counts the photos read and those saved before codes were read.
 */
export function codesAcross(
  checks: readonly CodeSource[],
  where: (c: CodeSource) => string,
): { codes: SeenCode[]; failed: string[]; read: number; notRead: number } {
  const codes: SeenCode[] = [];
  const failed: string[] = [];
  let read = 0;
  for (const c of checks) {
    const seen = codesOf(c.details);
    if (!seen) continue;
    read++;
    const named = (n: string | null) => (n === null || c.kind === "layer" ? n : `${where(c)} ${n}`);
    for (const k of seen) codes.push({ format: k.format, text: k.text, case: named(k.case) });
    for (const u of unreadOf(c.details)) failed.push(named(u.case) ?? `${where(c)}, not on a case`);
  }
  return { codes, failed, read, notRead: checks.length - read };
}
