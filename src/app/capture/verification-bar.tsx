"use client";

/**
 * The guided sequence on the camera page: Pallet Build Verification (each layer from above, then
 * the four sides) or Inbound Pallet Audit (the four sides, then each layer from the top down). It
 * sets what the next photo is; each saved photo moves it on to the next step.
 */
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { VerdictIcon } from "@/components/verdict";
import type { LinePallet } from "@/lib/records/types";
import {
  DEFAULT_LAYERS,
  RESULT_LABEL,
  stepLabel,
  VERIFICATION_NAME,
  verification,
  verificationSteps,
  type Step,
  type StepCheck,
} from "@/lib/records/verification";
import type { Verdict } from "@/lib/results/types";

export interface VerifyRun {
  /** Changes with every start, so a photo from an earlier run never moves this one on. */
  run: number;
  palletId: string;
  steps: Step[];
  /** The step being photographed; steps.length once all are done. */
  at: number;
  done: ({ id: string; verdict: Verdict } | null)[];
  /** Carried on from photos saved before the page was opened: a finished one waits to be moved on, without counting down. */
  resumed?: true;
}

const RANK: Record<Verdict, number> = { pass: 0, review: 1, fail: 2 };

/** Seconds before a finished pallet moves on to the next by itself: longer when something was flagged, to retake it. */
export const AUTO_NEXT_S = { clean: 5, flagged: 10 } as const;

/**
 * Every step is taken: count down, then finish this pallet and start the next of its session. "Stay" holds it here;
 * tapping a step to retake unmounts this, and saving the retake starts the count again. Fires once at most.
 */
function AutoNext({ seconds, label, busy, onNext, startHeld }: { seconds: number; label: string; busy: boolean; onNext: () => void; startHeld: boolean }) {
  const [left, setLeft] = useState(seconds);
  const [held, setHeld] = useState(startHeld);
  const [fired, setFired] = useState(false);
  const latest = useRef({ busy, onNext });
  useEffect(() => {
    latest.current = { busy, onNext };
  });
  useEffect(() => {
    if (held || fired) return;
    const tick = setInterval(() => setLeft((n) => Math.max(0, n - 1)), 1000);
    const due = setTimeout(() => {
      setFired(true);
      if (!latest.current.busy) latest.current.onNext();
    }, seconds * 1000);
    return () => {
      clearInterval(tick);
      clearTimeout(due);
    };
  }, [held, fired, seconds]);
  const now = () => {
    setFired(true);
    onNext();
  };
  const go = "mt-1 bg-foreground px-3 py-1 font-medium text-background disabled:opacity-50";
  if (held || fired)
    return (
      <div>
        <button type="button" onClick={onNext} disabled={busy} className={go}>
          Finish {label}, start the next
        </button>
      </div>
    );
  return (
    <div className="flex flex-col gap-2">
      <div className="h-1 w-full bg-white/10" aria-hidden>
        <div className="h-full bg-series-1 transition-[width] duration-1000 ease-linear" style={{ width: `${(left / seconds) * 100}%` }} />
      </div>
      <p className="font-mono text-xs uppercase tracking-wider text-zinc-300">
        <span className="sr-only">Moving on to the next pallet in {seconds} seconds.</span>
        <span aria-hidden>Next pallet in {left} s</span>
      </p>
      <div className="flex flex-wrap gap-2">
        <button type="button" onClick={now} disabled={busy} className={go}>
          Start the next now
        </button>
        <button type="button" onClick={() => setHeld(true)} className="mt-1 border border-zinc-600 px-3 py-1">
          Stay on {label}
        </button>
      </div>
    </div>
  );
}

export function startRun(pallet: LinePallet, layers: number, run: number): VerifyRun {
  const steps = verificationSteps(pallet.flow, layers);
  return { run, palletId: pallet.id, steps, at: 0, done: steps.map(() => null) };
}

/**
 * The sequence of a pallet that already has photos: each step a saved photo fills is done (the newest, as on the
 * pallet's page), and it carries on at the first step still missing, or ends if none is.
 */
export function resumeRun(pallet: LinePallet, layers: number, run: number, checks: readonly StepCheck[]): VerifyRun {
  const v = verification({ flow: pallet.flow, layersPlanned: layers }, checks);
  const done = v.steps.map((s) => (s.checkId && s.verdict ? { id: s.checkId, verdict: s.verdict } : null));
  const missing = done.findIndex((d) => d === null);
  return { run, palletId: pallet.id, steps: v.steps.map((s) => s.step), at: missing === -1 ? done.length : missing, done, resumed: true };
}

/** A photo for step `index` of run `run` was saved: record it and move to the next step not yet done. */
export function stepSaved(v: VerifyRun | null, run: number, index: number, id: string, verdict: Verdict): VerifyRun | null {
  if (!v || v.run !== run || index >= v.steps.length) return v;
  const done = v.done.map((d, i) => (i === index ? { id, verdict } : d));
  // Retaking an earlier step replaces it without jumping back; otherwise go to the next open step.
  let at = v.at;
  if (index === v.at) {
    at = v.at + 1;
    while (at < v.steps.length && done[at]) at++;
  }
  // A photo taken now: once the last step is in, the count to the next pallet runs again.
  return { run: v.run, palletId: v.palletId, steps: v.steps, done, at };
}

export function stepHint(step: Step, flow: LinePallet["flow"]): string {
  if (step.kind === "layer") {
    return flow === "build"
      ? `Straight down onto layer ${step.layer} once it is placed, the whole layer in frame.`
      : `Straight down onto layer ${step.layer} before it is picked, the whole layer in frame.`;
  }
  const where = { front: "the front", right: "the right side", back: "the back", left: "the left side" }[step.face];
  return `Face ${where} of the pallet, the whole stack in frame from the pallet up. ${step.face === "front" ? "The front is the side the labels or the operator face." : "Walk round to the right from the last side."}`;
}

export function VerificationBar({
  pallet,
  signedIn,
  run,
  onStart,
  onGo,
  onStop,
  onNext,
  busy,
}: {
  pallet: LinePallet | null;
  signedIn: boolean;
  run: VerifyRun | null;
  onStart: (layers: number) => void;
  /** Jump to a step (back, skip, or retake). */
  onGo: (index: number) => void;
  onStop: () => void;
  /** Finish this pallet and start the next one like it, with its own sequence. */
  onNext: () => void;
  busy: boolean;
}) {
  const [layers, setLayers] = useState<number | null>(null);
  if (!signedIn || !pallet) return null;
  const name = VERIFICATION_NAME[pallet.flow];
  const field = "border border-zinc-300 px-2 py-1 dark:border-zinc-700 dark:bg-zinc-900";

  if (!run) {
    const n = layers ?? pallet.layersPlanned ?? DEFAULT_LAYERS;
    return (
      <section className="panel flex flex-col gap-2 p-3 text-sm">
        <h2 className="font-medium">{name}</h2>
        <p className="text-zinc-600 dark:text-zinc-400">
          {pallet.flow === "build"
            ? "Each layer from above as it's placed, then the four sides at the end of the line."
            : "The four sides on arrival, then each layer from the top down, before it's picked."}{" "}
          Each photo saves to {pallet.label}; the next step comes up on its own.
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {pallet.layersPlanned ? (
            <span>
              {pallet.layersPlanned} layer{pallet.layersPlanned === 1 ? "" : "s"}
            </span>
          ) : (
          <label className="flex items-center gap-2">
            Layers
            <input
              type="number"
              min={1}
              max={20}
              value={n}
              onChange={(e) => {
                const v = Math.round(Number(e.target.value));
                if (v >= 1 && v <= 20) setLayers(v);
              }}
              className={`${field} w-16`}
            />
          </label>
          )}
          <button type="button" onClick={() => onStart(n)} className="bg-foreground px-3 py-1 font-medium text-background">
            Start {name}
          </button>
        </div>
      </section>
    );
  }

  const finished = run.at >= run.steps.length;
  const verdicts = run.done.filter((d): d is NonNullable<typeof d> => d !== null).map((d) => d.verdict);
  const worst = verdicts.reduce<Verdict | null>((a, b) => (a === null || RANK[b] > RANK[a] ? b : a), null);
  const skipped = run.done.filter((d) => d === null).length;
  const result = finished && skipped === 0 ? (worst === "fail" ? "rejected" : worst === "review" ? "review" : "verified") : null;
  const step = run.steps[run.at];

  return (
    <section className="panel flex flex-col gap-3 p-3 text-sm" aria-labelledby="verify-title">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="verify-title" className="font-medium">
          {name}: {pallet.label}
        </h2>
        <button type="button" onClick={onStop} className="text-zinc-500 underline">
          Stop
        </button>
      </div>
      {step ? (
        <div role="status" className="flex flex-col gap-1">
          <p className="text-base font-semibold">
            Step {run.at + 1} of {run.steps.length}: {stepLabel(step, pallet.flow)}
          </p>
          <p className="text-zinc-600 dark:text-zinc-400">{stepHint(step, pallet.flow)}</p>
        </div>
      ) : (
        <div role="status" className="flex flex-col gap-1">
          <p className="text-base font-semibold">
            {result ? `${RESULT_LABEL[result]}` : `Done, with ${skipped} step${skipped === 1 ? "" : "s"} skipped`}
          </p>
          <p className="text-zinc-600 dark:text-zinc-400">
            {result === "verified"
              ? "Every layer and side passed."
              : result
                ? "Open the pallet to see which cases and sides need attention."
                : "Tap a skipped step to take it now."}{" "}
            <Link href={`/pallets/${pallet.id}`} className="underline">
              See {pallet.label} in 3D
            </Link>
          </p>
          {skipped === 0 ? (
            <AutoNext
              key={run.run}
              seconds={worst === "pass" ? AUTO_NEXT_S.clean : AUTO_NEXT_S.flagged}
              label={pallet.label}
              busy={busy}
              onNext={onNext}
              startHeld={!!run.resumed}
            />
          ) : (
            <div>
              <button
                type="button"
                onClick={onNext}
                disabled={busy}
                className="mt-1 bg-foreground px-3 py-1 font-medium text-background disabled:opacity-50"
              >
                Finish {pallet.label}, start the next
              </button>
            </div>
          )}
        </div>
      )}
      <ol className="flex flex-wrap gap-1.5">
        {run.steps.map((s, i) => {
          const d = run.done[i];
          const current = i === run.at;
          return (
            <li key={i}>
              <button
                type="button"
                onClick={() => onGo(i)}
                aria-current={current ? "step" : undefined}
                title={`${stepLabel(s, pallet.flow)}${d ? "" : " (not taken)"}`}
                className={`flex items-center gap-1 border px-2 py-0.5 text-xs ${
                  current ? "border-foreground bg-foreground text-background" : "border-zinc-600 text-zinc-300"
                }`}
              >
                {d ? <VerdictIcon verdict={d.verdict} /> : null}
                {s.kind === "layer" ? `L${s.layer}` : { front: "Front", right: "Right", back: "Back", left: "Left" }[s.face]}
              </button>
            </li>
          );
        })}
      </ol>
      {step && (
        <div className="flex gap-3">
          {run.at > 0 && (
            <button type="button" onClick={() => onGo(run.at - 1)} className="underline">
              Back a step
            </button>
          )}
          <button type="button" onClick={() => onGo(run.at + 1)} className="underline">
            Skip this step
          </button>
        </div>
      )}
    </section>
  );
}
