/**
 * A case's rectangle in the photo, as it is drawn: the front face's (what the checks measure) or the
 * whole case's (front and side faces both). Shared by the checks and the overlay, so the shading on a
 * photo stays inside the outline drawn round it.
 */
import type { Point } from "@/lib/scale";
import type { CartonResult } from "./carton-model";
import { caseRect, frontDeg, trustedEdgeDeg } from "./layer";
import { minAreaRect, rectAtAngle, type RotatedRect } from "./measure";
import { fitOutline } from "./outline-fit";

type Case = CartonResult["cartons"][number];

/**
 * The front face's rectangle in the photo and its edge points (the whole case when only one face
 * shows); with "whole", between the case's outer edges.
 */
export function frontRect(c: Case, span: "front" | "whole" = "front"): { rect: RotatedRect; points: readonly Point[] } | null {
  const f = c.faces;
  if (!f) {
    const rect = caseRect(c);
    return rect && { rect, points: c.outline.points };
  }
  const [x0, x1] = span === "front" ? f.front : [f.left, f.right];
  const inSpan = c.outline.points.filter((p) => p.x >= x0 - 1 && p.x <= x1 + 1);
  const points = inSpan.length >= 3 ? inSpan : c.outline.points;
  // Drawn at the angle the check used, so the box and its verdict can't disagree.
  const deg = frontDeg(c) ?? trustedEdgeDeg({ edge: c.frontEdge ?? c.edge });
  const rect = deg === null ? minAreaRect(points) : rectAtAngle(points, deg);
  return rect && { rect, points };
}

/**
 * The whole case's corners in the photo, between its outer edges (found from the photo, not the
 * mask), hugging its outline the way its drawn outline does. The mask spills past the case where the
 * model's shape is rough; these corners don't.
 */
export function caseCorners(c: Case): Point[] | null {
  const whole = frontRect(c, "whole");
  return whole && fitOutline(whole.points, whole.rect);
}
