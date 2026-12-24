/**
 * Cases in reading order: the row furthest from the camera's bottom edge first, each row left to
 * right. Numbering cases this way gives the same position the same number on every layer (on a
 * 2 x 2 layer: 1 back left, 2 back right, 3 front left, 4 front right), whatever order the model
 * happened to list them in, as long as the photos are taken from the same side.
 *
 * A case starts a new row when its centre is more than half a case height below the current row's.
 */
export type Corners = readonly [x0: number, y0: number, x1: number, y1: number];

export function readingOrder(boxes: readonly Corners[]): number[] {
  if (boxes.length < 2) return boxes.map((_, i) => i);
  const items = boxes.map((b, i) => ({ i, cx: (b[0] + b[2]) / 2, cy: (b[1] + b[3]) / 2, h: b[3] - b[1] }));
  const heights = items.map((t) => t.h).toSorted((a, b) => a - b);
  const half = heights[Math.floor(heights.length / 2)] / 2;
  const rows: (typeof items)[] = [];
  for (const t of items.toSorted((a, b) => a.cy - b.cy)) {
    const row = rows.at(-1);
    const rowY = row ? row.reduce((s, r) => s + r.cy, 0) / row.length : -Infinity;
    if (row && t.cy - rowY <= half) row.push(t);
    else rows.push([t]);
  }
  return rows.flatMap((r) => r.toSorted((a, b) => a.cx - b.cx).map((t) => t.i));
}

/**
 * Each case's place in the layer's grid, numbered like reading order (back row first, left to
 * right) but counting the grid's cells, not the cases found: on a 2 x 2 layer whose back right case
 * the model missed, front left is still 3, not 2. Rows group like readingOrder; columns group the
 * case centres across the whole photo, a new column starting more than half a case width along.
 */
export function gridPositions(boxes: readonly Corners[]): number[] {
  if (!boxes.length) return [];
  const half = (vs: number[]) => vs.toSorted((a, b) => a - b)[Math.floor(vs.length / 2)] / 2;
  const band = (centres: number[], gap: number): number[] => {
    // The band each centre falls in, bands starting where the next centre is more than `gap` past the band's mean.
    const order = centres.map((c, i) => ({ c, i })).toSorted((a, b) => a.c - b.c);
    const out = new Array<number>(centres.length);
    let k = -1;
    let sum = 0;
    let count = 0;
    for (const { c, i } of order) {
      if (k < 0 || c - sum / count > gap) {
        k++;
        sum = 0;
        count = 0;
      }
      sum += c;
      count++;
      out[i] = k;
    }
    return out;
  };
  const row = band(boxes.map((b) => (b[1] + b[3]) / 2), half(boxes.map((b) => b[3] - b[1])));
  const col = band(boxes.map((b) => (b[0] + b[2]) / 2), half(boxes.map((b) => b[2] - b[0])));
  const cols = Math.max(...col) + 1;
  return boxes.map((_, i) => row[i] * cols + col[i] + 1);
}
