/**
 * The guided photo sequence that confirms a whole pallet, and its result.
 *
 * Building a pallet ("Pallet Build Verification"): a top-down photo of each layer as it is placed,
 * then one photo of each side of the finished pallet at the end of the line. Breaking one down
 * ("Inbound Pallet Audit"): the four sides on arrival, then each layer from the top down, before it
 * is picked.
 *
 * A step is done when a check for it is saved to the pallet; a retake replaces the earlier one (the
 * newest check for a step counts). The result is the worst verdict among the steps, so one failed
 * layer or side fails the whole pallet.
 */
import type { Verdict } from "../results/types";
import type { Flow, LineCheck, LinePallet } from "./types";

/** The four sides of a pallet, in the order they are photographed (walking round to the right). */
export const FACES = ["front", "right", "back", "left"] as const;
export type Face = (typeof FACES)[number];

export const FACE_LABEL: Record<Face, string> = { front: "Front", right: "Right side", back: "Back", left: "Left side" };

/** Layers asked for when a pallet doesn't say how many it has. */
export const DEFAULT_LAYERS = 3;

export const VERIFICATION_NAME: Record<Flow, string> = {
  build: "Pallet Build Verification",
  breakdown: "Inbound Pallet Audit",
};

export type Step = { kind: "layer"; layer: number } | { kind: "pallet"; face: Face };

/** What of a saved check says which step it fills, and how it went (GET /api/pallets/<id> sends only this). */
export type StepCheck = Pick<LineCheck, "id" | "kind" | "layer" | "verdict" | "capturedAt" | "details">;

/** The steps in the order they are taken. */
export function verificationSteps(flow: Flow, layers: number): Step[] {
  const n = Math.max(1, Math.min(50, Math.round(layers)));
  const sides: Step[] = FACES.map((face) => ({ kind: "pallet", face }));
  const up: Step[] = Array.from({ length: n }, (_, i) => ({ kind: "layer", layer: i + 1 }));
  // Breaking down, the robot picks from the top, so the top layer is checked first.
  return flow === "build" ? [...up, ...sides] : [...sides, ...up.toReversed()];
}

export function stepLabel(step: Step, flow: Flow): string {
  if (step.kind === "pallet") return FACE_LABEL[step.face];
  return flow === "build" ? `Layer ${step.layer} from above` : `Layer ${step.layer} from above, before picking`;
}

/** Which side a saved check shows, if it was taken as a step of the sequence (details.side). */
export function faceOf(check: Pick<LineCheck, "kind" | "details">): Face | null {
  const side = check.details?.side;
  return check.kind === "pallet" && typeof side === "string" && (FACES as readonly string[]).includes(side) ? (side as Face) : null;
}

export function sameStep(a: Step, b: Step): boolean {
  return a.kind === "layer" ? b.kind === "layer" && a.layer === b.layer : b.kind === "pallet" && a.face === b.face;
}

/** The step a saved check fills, or null (a case check, or a side photo saved without its side). */
export function stepOf(check: Pick<LineCheck, "kind" | "layer" | "details">): Step | null {
  if (check.kind === "layer") return check.layer === null ? null : { kind: "layer", layer: check.layer };
  if (check.kind === "pallet") {
    const face = faceOf(check);
    return face ? { kind: "pallet", face } : null;
  }
  return null;
}

/** How many layers the sequence covers: the pallet's planned count, or more if more were photographed. */
export function layerCount(pallet: Pick<LinePallet, "layersPlanned">, checks: readonly Pick<LineCheck, "layer">[]): number {
  const seen = Math.max(0, ...checks.map((c) => c.layer ?? 0));
  return Math.max(pallet.layersPlanned ?? DEFAULT_LAYERS, seen);
}

export type VerificationResult = "verified" | "review" | "rejected";

export const RESULT_LABEL: Record<VerificationResult, string> = {
  verified: "Verified",
  review: "Needs review",
  rejected: "Rejected",
};

export interface Verification {
  name: string;
  steps: { step: Step; label: string; checkId: string | null; verdict: Verdict | null }[];
  done: number;
  total: number;
  complete: boolean;
  /** The worst verdict so far among the steps done; null before the first. */
  verdict: Verdict | null;
  /** Only once every step is done. */
  result: VerificationResult | null;
}

const RANK: Record<Verdict, number> = { pass: 0, review: 1, fail: 2 };

export function verification(pallet: Pick<LinePallet, "flow" | "layersPlanned">, checks: readonly StepCheck[]): Verification {
  const steps = verificationSteps(pallet.flow, layerCount(pallet, checks)).map((step) => {
    // Newest wins: a retake replaces the photo before it.
    const newest = checks
      .filter((c) => {
        const s = stepOf(c);
        return s !== null && sameStep(s, step);
      })
      .toSorted((a, b) => b.capturedAt.localeCompare(a.capturedAt))[0];
    return { step, label: stepLabel(step, pallet.flow), checkId: newest?.id ?? null, verdict: newest?.verdict ?? null };
  });
  const verdicts = steps.map((s) => s.verdict).filter((v): v is Verdict => v !== null);
  const verdict = verdicts.length ? verdicts.reduce((a, b) => (RANK[b] > RANK[a] ? b : a)) : null;
  const done = verdicts.length;
  const complete = done === steps.length;
  return {
    name: VERIFICATION_NAME[pallet.flow],
    steps,
    done,
    total: steps.length,
    complete,
    verdict,
    result: complete ? (verdict === "fail" ? "rejected" : verdict === "review" ? "review" : "verified") : null,
  };
}
