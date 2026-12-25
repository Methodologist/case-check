import Link from "next/link";
import { CheckBadge } from "@/components/verdict";
import { withFrom } from "@/lib/back-link";
import { answerWords, confirmedOf, fullyConfirmed, PART_LABEL, partsOf, statusOf, type Answer } from "@/lib/checks/confirm";
import type { Verdict } from "@/lib/results/types";
import { confirmPart } from "./actions";

/**
 * "Was this right?": the owner's answer for each part of the result, after looking at the photo. The
 * accuracy figures on Reports are counted from these. Plain forms, so it works before the page's
 * scripts load.
 */
export function ConfirmParts({
  id,
  verdict,
  checks,
  confirmed,
  next,
}: {
  id: string;
  verdict: Verdict;
  checks: unknown;
  confirmed: unknown;
  /** The newest other check nobody has answered for, to go on to. */
  next: string | null;
}) {
  const parts = partsOf(checks, verdict);
  const c = confirmedOf(confirmed);
  const done = fullyConfirmed(c, parts);
  const button = "border px-3 py-1.5 text-sm transition";
  const on = "border-accent bg-accent/15 text-white";
  const off = "border-hairline text-zinc-300 hover:bg-white/5";

  return (
    <section aria-labelledby="confirm-heading" className="panel flex flex-col gap-4 p-4">
      <header className="flex flex-col gap-1">
        <p className="eyebrow">Accuracy</p>
        <h2 id="confirm-heading" className="text-lg font-semibold">
          Was this right?
        </h2>
        <p className="text-sm text-zinc-500">
          Look at the photo, then answer each part. Your answers make the accuracy figures on{" "}
          <Link href="/reports" className="underline">
            Reports
          </Link>
          .
        </p>
      </header>
      <ul className="flex flex-col gap-3">
        {parts.map((p) => {
          const s = statusOf(c, p);
          const words = answerWords(p.verdict);
          const old = s === "stale" ? c?.parts[p.part] : null;
          return (
            <li key={p.part} className="flex flex-col gap-2">
              <CheckBadge name={PART_LABEL[p.part]} verdict={p.verdict} />
              <form className="flex flex-wrap gap-2">
                {(["right", "wrong"] as Answer[]).map((a) => (
                  <button key={a} type="submit" formAction={confirmPart.bind(null, id, p.part, a)} aria-pressed={s === a} className={`${button} ${s === a ? on : off}`}>
                    {s === a && <span aria-hidden>■ </span>}
                    {words[a]}
                  </button>
                ))}
                {(s === "right" || s === "wrong" || s === "stale") && (
                  <button type="submit" formAction={confirmPart.bind(null, id, p.part, null)} className="px-2 py-1.5 text-sm text-zinc-500 underline">
                    Take back
                  </button>
                )}
              </form>
              {old && (
                <p className="text-sm text-warning">
                  You answered when this was {old.verdict}; it has been re-checked since, so that answer isn&apos;t counted. Answer again.
                </p>
              )}
            </li>
          );
        })}
      </ul>
      <p className="text-sm">
        {done && <span className="mr-3 text-good">✓ Answered</span>}
        {next ? (
          <Link href={withFrom(`/checks/${next}`, "/checks?todo=1")} className="font-mono text-xs uppercase tracking-[0.12em] underline">
            Next check to answer →
          </Link>
        ) : (
          <span className="text-zinc-500">Every other check has an answer.</span>
        )}
      </p>
    </section>
  );
}
