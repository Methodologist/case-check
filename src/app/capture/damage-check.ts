/** The second check on each photo: the damage model's scores judged case by case. */
import { worst } from "@/components/verdict";
import { damageFinding, judgeDamage } from "@/lib/results/judge";
import type { Area, Finding, Verdict } from "@/lib/results/types";
import type { CartonResult } from "@/lib/vision/carton-model";
import type { Box } from "@/lib/vision/carton-seg";
import { damageSpot } from "@/lib/vision/damage";
import { inputPixelPx, touchesEdge } from "@/lib/vision/measure";
import type { DamageCheck, Orientation } from "./photo-check";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/** A box in photo pixels as fractions of the photo, for highlighting on saved pages. */
function areaOf(box: Box, result: CartonResult): Area {
  return {
    x: box[0] / result.width,
    y: box[1] / result.height,
    w: (box[2] - box[0]) / result.width,
    h: (box[3] - box[1]) / result.height,
  };
}

/** The slot a case was matched to in a layer check, if any. */
function slotOf(index: number, orientation: Orientation | null): number | null {
  if (orientation?.basis !== "layer") return null;
  const m = orientation.marks.find((k) => k.index === index)?.text.match(/^Slot (\d+)/);
  return m ? Number(m[1]) : null;
}

/**
 * The damage model's score on each case, judged against the damage limits. Cases cut off by the
 * photo's edge, too small, or outlined in two pieces (joinedCases, indexes into result.cartons) are
 * not judged; any such case keeps a passing photo at review.
 */
export function checkDamage(
  result: CartonResult,
  orientation: Orientation | null,
  joinedCases: number[],
  /** What each case is called ("2-3" on a layer); 1, 2, 3 in photo order if not given. */
  name: (i: number) => string = (i) => String(i + 1),
): { damage: DamageCheck | null; damageNote: string | null } {
  const run = result.damage;
  const n = result.cartons.length;
  if (n === 0 || run.status === "skipped") return { damage: null, damageNote: null };
  if (run.status === "missing") return { damage: null, damageNote: "The damage model isn't on this server, so damage wasn't checked." };
  if (run.status === "error") return { damage: null, damageNote: `The damage check failed: ${run.message}` };
  const findings: Finding[] = [];
  const flagged: string[] = [];
  // A case cut off by the photo's edge isn't judged: half a case can't be called intact or damaged,
  // and the model, trained on whole cases, reads the cut as damage.
  const edge = 2 * inputPixelPx(result.letterbox);
  const joinedSet = new Set(joinedCases);
  let cutOff = 0;
  let joined = 0;
  const cases = result.cartons.map((c, i) => {
    if (joinedSet.has(i)) {
      joined++; // scored in two halves, so not judged (see joinCartons)
      return null;
    }
    if (!c.damage) return null;
    if (touchesEdge(c.box, result.width, result.height, edge)) {
      cutOff++;
      return null;
    }
    const slot = slotOf(i, orientation);
    const who = slot ? `Case in slot ${slot}` : `Case ${name(i)}`;
    const f = damageFinding(c.damage.score, who, c.damage.lowest);
    if (f) {
      const spot = damageSpot(c.damage, c.box);
      findings.push({ ...f, area: areaOf(c.box, result), ...(spot ? { spot: areaOf(spot, result) } : {}), ...(slot ? { slot } : {}) });
      flagged.push(slot ? `slot ${slot}` : name(i));
    }
    return judgeDamage(c.damage.score, c.damage.lowest);
  });
  const judged = cases.filter((v): v is Verdict => v !== null);
  const small = n - judged.length - cutOff - joined;
  const skipped = [
    small ? `${plural(small, "case")} too small in the photo to check; move closer so each case fills more of it` : "",
    cutOff ? `${plural(cutOff, "case")} cut off by the edge of the photo, so not checked` : "",
    joined ? `${plural(joined, "case")} outlined in two pieces, so not checked` : "",
  ].filter(Boolean);
  if (!judged.length) {
    // Cases were found but none could be looked at: that needs a person, the same as one skipped
    // case beside passing ones (otherwise checking less would score better).
    return { damage: { verdict: "review", summary: `Damage: not checked. ${skipped.join(". ")}`, findings, cases }, damageNote: null };
  }
  // As with alignment, a case the check couldn't look at is never a pass.
  let verdict = worst(...judged) ?? "review";
  if (skipped.length && verdict === "pass") verdict = "review";
  const summary =
    `Damage: ${plural(judged.length, "case")} checked` +
    (flagged.length ? `; ${flagged.length} may be damaged (${flagged.join(", ")})` : ", none look damaged") +
    (skipped.length ? `. ${skipped.join(". ")}` : "");
  return { damage: { verdict, summary, findings, cases }, damageNote: null };
}
