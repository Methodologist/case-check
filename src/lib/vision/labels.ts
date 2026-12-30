/**
 * Barcode and QR labels on a case throw off what is measured from its picture: a label's straight, sharp
 * edges can be taken for the case's outer edge or for the crease between two faces, and they vote in the
 * case's angle (a label stuck on a little crooked pulls it its own way). Once the labels are found (the codes
 * read, and the shapes OpenCV's finder saw), each case carrying one is measured again on the model's grey
 * input with the label left out. A code is only part of its label (the paper round it carries text and a
 * margin, and its edges are as sharp), so what is left out is grown from the code out to the paper's edge.
 * The same labels are left out of the case's damage score (damageWithout): a label's print is no tear.
 * Cases without a label keep what the model's worker measured.
 */
import { quadBox, type Quad } from "@/lib/checks/codes";
import type { CartonResult } from "./carton-model";
import { INPUT_SIZE, type Box } from "./carton-seg";
import { damageWithout } from "./damage";
import { edgeAngle, type MaskPixels } from "./edge-angle";
import { facesToPhoto, frontMask, splitFaces } from "./faces";

/** Room left round a code, as a share of its size: its edge, blur, and the quiet zone's border. */
const LABEL_MARGIN = 0.15;
/** How far a label's paper may reach past its code, on each side, as a share of the code's size. */
const MAX_PAPER = 3;
/** Least difference in grey between a label's paper and the case for the paper to be followed. */
const MIN_PAPER_CONTRAST = 20;
/** Share of a strip that must look like label (paper or its print, not cardboard) for the label to reach it. */
const PAPER_SHARE = 0.6;

type Rect = [number, number, number, number];

const overlaps = (a: Rect, b: Rect) => a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3];

/** The value `q` of the way up the sorted values (0.5: the median). */
function quantile(values: number[], q: number): number {
  if (!values.length) return 0;
  values.sort((a, b) => a - b);
  return values[Math.min(values.length - 1, Math.floor(values.length * q))];
}

/**
 * The label round a code: from the code's rectangle (on the model's input), outwards one pixel at a time on
 * each side while the strip just past it still looks like label: far enough from the case's own shade
 * (`card`) to be paper or print on it. Stops at the case's box and MAX_PAPER code-sizes out. A code printed
 * straight on the cardboard (its quiet zone no lighter than the case) stays as it is.
 */
export function labelExtent(gray: Float32Array, width: number, code: Rect, box: Rect, card: number): Rect {
  const [cx0, cy0, cx1, cy1] = code.map(Math.round);
  const at = (x: number, y: number) => gray[Math.min(width - 1, Math.max(0, y)) * width + Math.min(width - 1, Math.max(0, x))];
  // The paper's shade: the light part of the code's outer band (its quiet zone; a QR code's corner squares are dark).
  const band: number[] = [];
  const bw = Math.max(1, Math.round((cx1 - cx0) * 0.08)), bh = Math.max(1, Math.round((cy1 - cy0) * 0.08));
  for (let y = cy0; y <= cy1; y++) for (let x = cx0; x <= cx1; x++) if (x - cx0 < bw || cx1 - x < bw || y - cy0 < bh || cy1 - y < bh) band.push(at(x, y));
  const paper = quantile(band, 0.8);
  if (Math.abs(paper - card) < MIN_PAPER_CONTRAST) return code;
  const like = (g: number) => Math.abs(g - card) > 0.4 * Math.abs(paper - card);
  const reach = [(cx1 - cx0) * MAX_PAPER, (cy1 - cy0) * MAX_PAPER];
  const lim: Rect = [Math.max(box[0], cx0 - reach[0]), Math.max(box[1], cy0 - reach[1]), Math.min(box[2], cx1 + reach[0]), Math.min(box[3], cy1 + reach[1])];
  let [x0, y0, x1, y1] = [cx0, cy0, cx1, cy1];
  const share = (xa: number, ya: number, xb: number, yb: number) => {
    let n = 0, hit = 0;
    for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) { n++; if (like(at(x, y))) hit++; }
    return n ? hit / n : 0;
  };
  for (let grew = true; grew; ) {
    grew = false;
    if (x0 - 1 >= lim[0] && share(x0 - 1, y0, x0 - 1, y1) >= PAPER_SHARE) { x0--; grew = true; }
    if (x1 + 1 <= lim[2] && share(x1 + 1, y0, x1 + 1, y1) >= PAPER_SHARE) { x1++; grew = true; }
    if (y0 - 1 >= lim[1] && share(x0, y0 - 1, x1, y0 - 1) >= PAPER_SHARE) { y0--; grew = true; }
    if (y1 + 1 <= lim[3] && share(x0, y1 + 1, x1, y1 + 1) >= PAPER_SHARE) { y1++; grew = true; }
  }
  return [x0, y0, x1, y1];
}

/**
 * The result with each labelled case's edge angle, faces and front-face angle measured without its labels
 * (quads as shares of the photo), and its damage score taken without them. Unchanged when there are no labels or no grey input (live frames).
 */
export function withoutLabels(result: CartonResult, labels: readonly Quad[]): CartonResult {
  if (!labels.length || !result.gray || !result.width || !result.height) return result;
  const { scale, padX, padY } = result.letterbox;
  // Labels on the model's input, a little larger than found.
  const rects: Rect[] = labels.map((q) => {
    const [x0, y0, x1, y1] = quadBox(q);
    const mx = (x1 - x0) * LABEL_MARGIN;
    const my = (y1 - y0) * LABEL_MARGIN;
    return [
      (x0 - mx) * result.width * scale + padX - 1,
      (y0 - my) * result.height * scale + padY - 1,
      (x1 + mx) * result.width * scale + padX + 1,
      (y1 + my) * result.height * scale + padY + 1,
    ];
  });
  const { width: mw, height: mh } = result.maskSize;
  let gray: Float32Array | null = null;
  const cartons = result.cartons.map((c) => {
    const box: Rect = [c.box[0] * scale + padX, c.box[1] * scale + padY, c.box[2] * scale + padX, c.box[3] * scale + padY];
    const codes = rects.filter((r) => overlaps(r, box));
    if (!codes.length) return c;
    gray ??= Float32Array.from(result.gray!);
    // The case's own shade (its middle grey), then each label grown out to its paper's edge, with a few pixels to spare
    // (a photo blurs an edge over two or three of them, and the blurred part still reads as a line).
    const sample: number[] = [];
    for (let y = Math.ceil(box[1]); y < box[3]; y += 2) for (let x = Math.ceil(box[0]); x < box[2]; x += 2) sample.push(gray[y * INPUT_SIZE + x]);
    const card = quantile(sample, 0.5);
    const labelled = codes.map((r) => labelExtent(gray!, INPUT_SIZE, r, box, card)).map(([a, b, cc, d]): Rect => [a - 3, b - 3, cc + 3, d + 3]);
    // The labels in photo pixels, for the damage score.
    const inPhoto = labelled.map(([a, b, cc, d]): Box => [(a - padX) / scale, (b - padY) / scale, (cc - padX) / scale, (d - padY) / scale]);
    const damage = c.damage && damageWithout(c.damage, c.box, inPhoto);
    const ignore = (x: number, y: number) => labelled.some(([a, b, cc, d]) => x >= a && x <= cc && y >= b && y <= d);
    const x0 = Math.max(0, Math.floor(box[0]));
    const y0 = Math.max(0, Math.floor(box[1]));
    const w = Math.min(INPUT_SIZE, Math.ceil(box[2])) - x0;
    const h = Math.min(INPUT_SIZE, Math.ceil(box[3])) - y0;
    if (w < 2 || h < 2) return { ...c, damage };
    // The case's mask at the input's resolution (from its grid), and the same with its labels cut out.
    const on = new Uint8Array(w * h);
    const open = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) {
      const gy = Math.min(mh - 1, Math.floor(((y0 + y) * mh) / INPUT_SIZE));
      for (let x = 0; x < w; x++) {
        const gx = Math.min(mw - 1, Math.floor(((x0 + x) * mw) / INPUT_SIZE));
        if (!c.mask[gy * mw + gx]) continue;
        on[y * w + x] = 1;
        if (!ignore(x0 + x, y0 + y)) open[y * w + x] = 1;
      }
    }
    const px: MaskPixels = { on, x0, y0, w, h };
    const cut: MaskPixels = { ...px, on: open };
    const faces = splitFaces(gray, INPUT_SIZE, INPUT_SIZE, px, ignore);
    return {
      ...c,
      damage,
      edge: edgeAngle(gray, INPUT_SIZE, INPUT_SIZE, cut),
      faces: faces && facesToPhoto(faces, result.letterbox),
      frontEdge: faces ? edgeAngle(gray, INPUT_SIZE, INPUT_SIZE, frontMask(cut, faces)) : null,
    };
  });
  return { ...result, cartons };
}
