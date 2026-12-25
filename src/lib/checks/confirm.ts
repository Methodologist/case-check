/**
 * Confirming a check's result: after looking at the photo, its owner says whether each part of the result
 * was right. The accuracy report counts these answers, which is the only way to know how the checks do on
 * real cases (test photos say how the models do on someone else's).
 *
 * A part is one check run on the photo: alignment (gaps, turned and shifted cases) or damage. Checks saved
 * before the two were kept apart have one part, their whole result. Each answer keeps the part's result it
 * was given for; once a re-check changes that result the answer is out of date and isn't counted.
 */
import { z } from "zod";
import type { Verdict } from "@/lib/results/types";

export type Part = "alignment" | "damage" | "result";
export type Answer = "right" | "wrong";

export const PARTS = ["alignment", "damage", "result"] as const satisfies readonly Part[];

export const PART_LABEL: Record<Part, string> = {
  alignment: "Gaps and placement",
  damage: "Damage",
  result: "Result",
};

const verdict = z.enum(["pass", "review", "fail"]);
const answered = z.object({ answer: z.enum(["right", "wrong"]), verdict });
export const confirmedShape = z.object({
  at: z.string(),
  parts: z.partialRecord(z.enum(PARTS), answered),
});
export type Confirmed = z.infer<typeof confirmedShape>;

/** The saved `confirmed` column, or null when it is empty or not in this shape. */
export function confirmedOf(raw: unknown): Confirmed | null {
  const r = confirmedShape.safeParse(raw);
  return r.success ? r.data : null;
}

export interface PartResult {
  part: Part;
  verdict: Verdict;
}

/**
 * The parts of a saved check that can be confirmed, with their current results. `checks` is details.checks:
 * a part that didn't run (null) can't be confirmed.
 */
export function partsOf(checks: unknown, whole: Verdict): PartResult[] {
  if (!checks || typeof checks !== "object") return [{ part: "result", verdict: whole }];
  const c = checks as Record<string, unknown>;
  const out: PartResult[] = [];
  for (const part of ["alignment", "damage"] as const) {
    const v = verdict.safeParse(c[part]);
    if (v.success) out.push({ part, verdict: v.data });
  }
  return out.length ? out : [{ part: "result", verdict: whole }];
}

/** What "right" and "wrong" mean for a result: a pass can only miss a problem, a flag can only be a false alarm. */
export function answerWords(v: Verdict): Record<Answer, string> {
  return v === "pass"
    ? { right: "Right, nothing wrong", wrong: "Wrong, it missed a problem" }
    : { right: "Right, a real problem", wrong: "Wrong, a false alarm" };
}

export type Status = Answer | "stale" | null;

/** The answer given for a part, "stale" if its result has changed since, or null if there is none. */
export function statusOf(confirmed: Confirmed | null, part: PartResult): Status {
  const a = confirmed?.parts[part.part];
  if (!a) return null;
  return a.verdict === part.verdict ? a.answer : "stale";
}

/**
 * The column after answering one part (null answer: take the answer back). Answers for parts the check no
 * longer has are dropped; null when nothing is left.
 */
export function withAnswer(confirmed: Confirmed | null, parts: PartResult[], part: Part, answer: Answer | null, at: string): Confirmed | null {
  const next: Confirmed["parts"] = {};
  for (const p of parts) {
    const old = confirmed?.parts[p.part];
    if (p.part === part) {
      if (answer) next[p.part] = { answer, verdict: p.verdict };
    } else if (old) next[p.part] = old;
  }
  return Object.keys(next).length ? { at, parts: next } : null;
}

/** True when every part of the check has a current answer. */
export const fullyConfirmed = (confirmed: Confirmed | null, parts: PartResult[]) => parts.every((p) => {
  const s = statusOf(confirmed, p);
  return s === "right" || s === "wrong";
});

/**
 * The four outcomes for one part across many checks. Flagged means review or fail: either way the check
 * asked a person to look.
 */
export interface Tally {
  /** Flagged, and it was a real problem. */
  caught: number;
  /** Passed, but there was a problem. */
  missed: number;
  /** Flagged, but the case was fine. */
  falseAlarm: number;
  /** Passed, and it was fine. */
  clearPass: number;
  /** Answered, but the result changed after (a re-check); not in the four above. */
  stale: number;
}

export const emptyTally = (): Tally => ({ caught: 0, missed: 0, falseAlarm: 0, clearPass: 0, stale: 0 });

export interface ConfirmRow {
  verdict: Verdict;
  /** details.checks */
  checks: unknown;
  confirmed: unknown;
}

export interface Accuracy {
  /** Checks with at least one current answer. */
  confirmedChecks: number;
  /** Every check looked at, answered or not. */
  totalChecks: number;
  parts: { part: Part; tally: Tally }[];
}

/** Sum the answers part by part. Parts with no answers at all are left out. */
export function tallyAccuracy(rows: readonly ConfirmRow[], totalChecks = rows.length): Accuracy {
  const by = new Map<Part, Tally>();
  let confirmedChecks = 0;
  for (const r of rows) {
    const c = confirmedOf(r.confirmed);
    if (!c) continue;
    let any = false;
    for (const p of partsOf(r.checks, r.verdict)) {
      const s = statusOf(c, p);
      if (!s) continue;
      const t = by.get(p.part) ?? emptyTally();
      by.set(p.part, t);
      if (s === "stale") {
        t.stale++;
        continue;
      }
      any = true;
      const flagged = p.verdict !== "pass";
      if (flagged) t[s === "right" ? "caught" : "falseAlarm"]++;
      else t[s === "right" ? "clearPass" : "missed"]++;
    }
    if (any) confirmedChecks++;
  }
  return { confirmedChecks, totalChecks, parts: PARTS.filter((p) => by.has(p)).map((part) => ({ part, tally: by.get(part)! })) };
}

/** A share as a whole percent, or null when there is nothing to divide by. */
export const share = (n: number, of: number): number | null => (of > 0 ? Math.round((n / of) * 100) : null);
