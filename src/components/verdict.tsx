import type { Verdict } from "@/lib/results/types";

const STYLE: Record<Verdict, { icon: string; label: string; dot: string }> = {
  pass: { icon: "✓", label: "Pass", dot: "bg-good text-white" },
  review: { icon: "!", label: "Review", dot: "bg-warning text-zinc-950" },
  fail: { icon: "✕", label: "Fail", dot: "bg-critical text-white" },
};

export const VERDICT_LABEL: Record<Verdict, string> = { pass: "Pass", review: "Review", fail: "Fail" };

/** A status: coloured icon plus a word, so it never relies on colour alone. */
export function VerdictBadge({ verdict, size = "md" }: { verdict: Verdict; size?: "sm" | "md" }) {
  const s = STYLE[verdict];
  const box = size === "sm" ? "size-4 text-[10px]" : "size-5 text-xs";
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap font-medium">
      <span aria-hidden className={`inline-flex ${box} items-center justify-center rounded-full font-bold ${s.dot}`}>
        {s.icon}
      </span>
      {s.label}
    </span>
  );
}

/**
 * One check's result as a pill, e.g. "Damage ! Review". `verdict` null means the check didn't run
 * (shown grey with "Not run", never as a pass).
 */
export function CheckBadge({ name, verdict, title }: { name: string; verdict: Verdict | null; title?: string }) {
  const s = verdict ? STYLE[verdict] : null;
  return (
    <span
      title={title}
      className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border border-zinc-300 px-2.5 py-0.5 text-xs font-medium dark:border-zinc-700"
    >
      <span className="text-zinc-600 dark:text-zinc-400">{name}</span>
      <span
        aria-hidden
        className={`inline-flex size-4 items-center justify-center rounded-full text-[10px] font-bold ${s ? s.dot : "bg-zinc-400 text-white dark:bg-zinc-600"}`}
      >
        {s ? s.icon : "–"}
      </span>
      {s ? s.label : "Not run"}
    </span>
  );
}

/** Just the coloured icon, for lists where the word would repeat; screen readers still hear it. */
export function VerdictIcon({ verdict }: { verdict: Verdict }) {
  const s = STYLE[verdict];
  return (
    <span className="inline-flex shrink-0 self-center">
      <span aria-hidden className={`inline-flex size-3.5 items-center justify-center rounded-full text-[9px] font-bold ${s.dot}`}>
        {s.icon}
      </span>
      <span className="sr-only">{s.label}:</span>
    </span>
  );
}

const ORDER: Verdict[] = ["pass", "review", "fail"];

export function worst(...verdicts: (Verdict | null | undefined)[]): Verdict | null {
  let w: Verdict | null = null;
  for (const v of verdicts) if (v && (w === null || ORDER.indexOf(v) > ORDER.indexOf(w))) w = v;
  return w;
}

/** SVG fill/stroke classes for drawings. */
export const VERDICT_SVG: Record<Verdict, { fill: string; stroke: string }> = {
  pass: { fill: "fill-good/20", stroke: "stroke-good" },
  review: { fill: "fill-warning/30", stroke: "stroke-warning" },
  fail: { fill: "fill-critical/25", stroke: "stroke-critical" },
};
