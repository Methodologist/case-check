import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";
import { LayerView, type LayerViewSlot } from "@/components/layer-view";
import { VerdictBadge } from "@/components/verdict";
import { combine, FINDING_LABELS, judgeLayer, LIMITS } from "@/lib/results/judge";
import { layerPattern, PALLET_48X40, PATTERNS } from "@/lib/results/patterns";
import type { Finding, SlotMeasurement } from "@/lib/results/types";

export const metadata: Metadata = {
  title: "How it works",
  description: "How a phone photo of a case, layer or pallet side becomes pass, review or fail, and how the two models are trained.",
};

/* ---------- The pipeline ---------- */

type Status = "Built" | "Next" | "Training";

const STEPS: { title: string; text: string; who: "Camera" | "Trained model" | "Fixed rules" | "Database" | "Server"; status: Status; note: string }[] = [
  {
    title: "Take a photo",
    text: "Of one case, a layer from above, or a side of the pallet.",
    who: "Camera",
    status: "Built",
    note: "Runs in the phone's browser.",
  },
  {
    title: "Set the scale",
    text: "A printed marker of known size turns pixels into millimetres.",
    who: "Fixed rules",
    status: "Built",
    note: "OpenCV finds the markers.",
  },
  {
    title: "Find and score cases",
    text: "One model outlines every case; a second scores each for damage from 0 to 1.",
    who: "Trained model",
    status: "Built",
    note: "Outlines: 0.976 mask mAP50 on test photos.",
  },
  {
    title: "Measure and judge",
    text: "Positions are compared with the stacking plan and the limits below: pass, review or fail, with the reason.",
    who: "Fixed rules",
    status: "Built",
    note: "Rules with named limits, tested.",
  },
  {
    title: "Save the result",
    text: "Photo, reason and time, tied to the pallet, layer and case.",
    who: "Database",
    status: "Built",
    note: "Postgres; each user sees only their own.",
  },
  {
    title: "Tell people and systems",
    text: "Failure emails, shift reports, a PASS, HOLD or REJECT line signal, and a read API for Claude and other systems.",
    who: "Server",
    status: "Built",
    note: "Email is off until a sender is set up; the line signal and PLC are simulated.",
  },
];

const STATUS_STYLE: Record<Status, string> = {
  Built: "border-good text-zinc-800 dark:text-zinc-200",
  Next: "border-zinc-400 border-dashed text-zinc-600 dark:text-zinc-400",
  Training: "border-series-1 border-dashed text-zinc-800 dark:text-zinc-200",
};

/* ---------- Worked layer example, judged by the real rules ---------- */

const PATTERN = PATTERNS["interlocked-10"];
const LAYER = layerPattern(PATTERN, 1);

// What the camera "found" for this example: small everyday wobble, one case pushed out of its
// slot and one case turned. The verdicts below are computed by judgeLayer, not written by hand.
const FOUND: SlotMeasurement[] = [
  { slot: 1, dxMm: 3, dyMm: -2, rotationDeg: 0.5 },
  { slot: 2, dxMm: -4, dyMm: 1, rotationDeg: -0.8 },
  { slot: 3, dxMm: 2, dyMm: 3, rotationDeg: 0.3 },
  { slot: 4, dxMm: -1, dyMm: 4, rotationDeg: 1.1 },
  { slot: 5, dxMm: 24, dyMm: 20, rotationDeg: 2.5 },
  { slot: 6, dxMm: 5, dyMm: -3, rotationDeg: -0.4 },
  { slot: 7, dxMm: -2, dyMm: -1, rotationDeg: 0.6 },
  { slot: 8, dxMm: 1, dyMm: 0, rotationDeg: 6 },
  { slot: 9, dxMm: -3, dyMm: 2, rotationDeg: -0.9 },
  { slot: 10, dxMm: 2, dyMm: -2, rotationDeg: 0.2 },
].map((s) => ({ ...s, present: true, caseId: null }));

const LAYER_FINDINGS = judgeLayer(FOUND, LAYER, PALLET_48X40);

function slotsFor(stage: "plan" | "found" | "judged"): LayerViewSlot[] {
  return FOUND.map((s) => {
    const own = LAYER_FINDINGS.filter((f) => f.slot === s.slot);
    return {
      slot: s.slot,
      present: stage !== "plan",
      dxMm: stage === "plan" ? 0 : s.dxMm,
      dyMm: stage === "plan" ? 0 : s.dyMm,
      rotationDeg: stage === "plan" ? 0 : s.rotationDeg,
      verdict: stage === "judged" ? combine(own) : null,
      title:
        stage === "plan"
          ? `Slot ${s.slot}: planned position`
          : stage === "found"
            ? `Slot ${s.slot}: found ${Math.round(Math.hypot(s.dxMm, s.dyMm))} mm from plan, turned ${Math.abs(s.rotationDeg)}°`
            : own.length
              ? own.map((f) => f.detail).join("; ")
              : `Slot ${s.slot}: within limits`,
    };
  });
}

/* ---------- Limits table, built from LIMITS ---------- */

// Keyed by every limit, so adding a limit in judge.ts without describing it here is a type error. `live`: run on
// real photos today; the rest have limits and tests but no camera measurement yet, so the table says so.
const LIMIT_ROWS: Record<keyof typeof LIMITS, { check: "Case" | "Layer" | "Pallet"; what: string; unit: string; live: boolean }> = {
  damageScore: { check: "Case", what: "Damage score (0 to 1)", unit: "", live: true },
  slotShiftMm: { check: "Layer", what: "Case moved from its slot", unit: "mm", live: true },
  slotRotationDeg: { check: "Layer", what: "Case turned", unit: "°", live: true },
  overhangMm: { check: "Layer", what: "Past the pallet edge", unit: "mm", live: true },
  tapeOffsetMm: { check: "Case", what: "Tape off the seam", unit: "mm", live: false },
  tapeAngleDeg: { check: "Case", what: "Tape crooked", unit: "°", live: false },
  bulgeMm: { check: "Case", what: "Top bulging", unit: "mm", live: false },
  sizeMm: { check: "Case", what: "Size different from the product", unit: "mm", live: false },
  leanDeg: { check: "Pallet", what: "Stack leaning", unit: "°", live: false },
};

const YES_NO_RULES: { check: "Case" | "Layer" | "Pallet"; what: string; verdict: "review" | "fail"; live: boolean }[] = [
  { check: "Layer", what: "A planned slot is empty", verdict: "fail", live: true },
  { check: "Case", what: "No label, or label on the wrong side", verdict: "fail", live: false },
  { check: "Pallet", what: "An outer case's label faces in", verdict: "fail", live: false },
];

const OBJECTIVES = [
  { title: "Check what nothing else checks", text: "Each case's condition and where it sits, building or breaking down." },
  { title: "Keep a record", text: "Every result with its photo, reason and time, tied to its pallet and slot." },
  { title: "Tell the right people", text: "Alerts on failures, a report each shift, answers in plain words." },
];

function fmt(n: number, unit: string) {
  return unit === "°" ? `${n}°` : unit ? `${n} ${unit}` : String(n);
}

/* ---------- Page ---------- */

export default function HowItWorksPage() {
  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-12 px-4 py-8">
      <header className="flex max-w-2xl flex-col gap-2">
        <h1 className="text-2xl font-semibold tracking-tight">How it works</h1>
        <p className="text-lg leading-8 text-zinc-600 dark:text-zinc-400">
          A photo goes in; pass, review or fail comes out, with the reason. Trained models find the cases and score damage. Fixed
          rules decide the rest.
        </p>
      </header>

      <Link
        href="/how-it-works/line"
        className="group grid overflow-hidden border border-[#3a7bc8] bg-[#3a7bc8]/10 transition-colors hover:bg-[#3a7bc8]/20 md:grid-cols-[3fr_2fr]"
      >
        <Image
          src="/images/line-walkthrough.webp"
          width={960}
          height={495}
          unoptimized
          priority
          alt="A robot palletizing line in 3D: a fenced robot cell with two pallet stations and a camera above each, then a pallet conveyor to a rotating-boom side check and a stretch wrapper."
          className="h-full w-full object-cover"
        />
        <span className="flex flex-col justify-center gap-2 p-5">
          <span className="font-mono text-xs tracking-wider text-[#6aa2e0] uppercase">On a real line · 3D walkthrough</span>
          <span className="text-xl font-semibold tracking-tight">Follow one pallet through a palletizing line</span>
          <span className="text-sm leading-6 text-zinc-600 dark:text-zinc-400">
            Scroll through the cell step by step: where the two cameras would go, what each one sees, then explore the whole line in
            3D.
          </span>
          <span className="mt-1 w-fit bg-[#3a7bc8] px-4 py-2 text-sm font-semibold text-white">
            Take the 3D walkthrough <span aria-hidden className="inline-block transition-transform group-hover:translate-x-1">→</span>
          </span>
        </span>
      </Link>

      <section aria-labelledby="objective" className="flex max-w-3xl flex-col gap-3">
        <h2 id="objective" className="text-xl font-semibold tracking-tight">
          The problem
        </h2>
        <p className="leading-7 text-zinc-600 dark:text-zinc-400">
          Palletizing lines check tape, barcode, label and weight, but nothing checks a case&apos;s condition or where it ended up. A
          crushed or turned case is found by hand once it&apos;s buried in a full pallet, and incoming pallets with shifted layers
          surface when a robot&apos;s pick goes wrong. When a check does fail, nothing keeps which case, why, or what it looked like.
        </p>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">The phone stands in for cameras mounted on the cell.</p>
        <ul className="grid gap-3 sm:grid-cols-3">
          {OBJECTIVES.map((o) => (
            <li key={o.title} className="flex flex-col gap-1 border border-zinc-200 p-4 dark:border-zinc-800">
              <span className="font-medium">{o.title}</span>
              <span className="text-sm text-zinc-600 dark:text-zinc-400">{o.text}</span>
            </li>
          ))}
        </ul>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          It adds to the line&apos;s checks rather than replacing them: the camera covers condition and placement, which they can&apos;t see.
        </p>
      </section>

      <section aria-labelledby="pipeline" className="flex flex-col gap-4">
        <h2 id="pipeline" className="text-xl font-semibold tracking-tight">
          From photo to result
        </h2>
        <ol className="grid gap-3 md:grid-cols-3">
          {STEPS.map((s, i) => (
            <li key={s.title} className="relative flex flex-col gap-2 border border-zinc-200 p-4 dark:border-zinc-800">
              <div className="flex items-center gap-2">
                <span className="inline-flex size-6 items-center justify-center bg-foreground text-xs font-bold text-background">
                  {i + 1}
                </span>
                <span className="font-medium">{s.title}</span>
              </div>
              <p className="text-sm text-zinc-600 dark:text-zinc-400">{s.text}</p>
              <p className="mt-auto pt-2 text-xs font-medium uppercase tracking-wide text-zinc-500">{s.who}</p>
              <p className={`border px-2 py-1 text-xs ${STATUS_STYLE[s.status]}`}>
                <span className="font-semibold">{s.status}:</span> {s.note}
              </p>
              {i < STEPS.length - 1 && (
                <span
                  aria-hidden
                  // Three to a row on wider screens: no arrow off the end of a row, the next row starts on the left.
                  className={`absolute -bottom-3 left-1/2 z-10 -translate-x-1/2 text-zinc-400 md:top-1/2 md:bottom-auto md:left-auto md:-right-3 md:translate-x-0 md:-translate-y-1/2 ${i % 3 === 2 ? "md:hidden" : ""}`}
                >
                  <span className="md:hidden">↓</span>
                  <span className="hidden md:inline">→</span>
                </span>
              )}
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="split" className="grid gap-4 md:grid-cols-2">
        <h2 id="split" className="sr-only">
          What the model does and what the rules do
        </h2>
        <div className="flex flex-col gap-2 border border-zinc-200 p-5 dark:border-zinc-800">
          <p className="text-xs font-medium uppercase tracking-wide text-zinc-500">Trained models</p>
          <p className="font-medium">Where is each case, and does it look damaged?</p>
          <ul className="list-disc pl-5 text-sm text-zinc-600 dark:text-zinc-400">
            <li>One outlines every case, even packed cases of one colour.</li>
            <li>One scores each case for damage, with a heatmap. It is the least certain check, so near the limit a person decides.</li>
            <li>Both run in the browser: photos aren&apos;t sent anywhere to be checked.</li>
          </ul>
        </div>
        <div className="flex flex-col gap-2 border border-zinc-200 p-5 dark:border-zinc-800">
          <p className="text-xs font-medium uppercase tracking-wide text-zinc-500">Fixed rules</p>
          <p className="font-medium">Is that within limits?</p>
          <ul className="list-disc pl-5 text-sm text-zinc-600 dark:text-zinc-400">
            <li>Measured positions against the stacking plan.</li>
            <li>No photos of bad pallets needed to catch a shifted, turned or missing case.</li>
            <li>Same answer every time; every reason names the limit crossed.</li>
          </ul>
        </div>
      </section>

      <section aria-labelledby="layer-example" className="flex flex-col gap-4">
        <div className="flex max-w-2xl flex-col gap-1">
          <h2 id="layer-example" className="text-xl font-semibold tracking-tight">
            Example: checking one layer
          </h2>
          <p className="text-zinc-600 dark:text-zinc-400">
            Ten 400 × 300 mm cases on a 48 × 40 in pallet, to scale. Hover a case for its numbers. The verdicts come from the app&apos;s own
            rules.
          </p>
        </div>
        <div className="grid gap-6 md:grid-cols-3">
          <Panel n={1} title="The plan">
            <LayerView
              pallet={PALLET_48X40}
              layer={LAYER}
              slots={slotsFor("plan")}
              caption="Dashed outlines: where each case should go."
            />
          </Panel>
          <Panel n={2} title="What the camera found">
            <LayerView
              pallet={PALLET_48X40}
              layer={LAYER}
              slots={slotsFor("found")}
              caption="Each case where it was measured: 5 is pushed off, 8 is turned."
            />
          </Panel>
          <Panel n={3} title="The verdict">
            <LayerView
              pallet={PALLET_48X40}
              layer={LAYER}
              slots={slotsFor("judged")}
              caption="Each case against the limits; the layer takes its worst result."
            />
          </Panel>
        </div>
        <Findings findings={LAYER_FINDINGS} label="This layer" />
      </section>

      <section aria-labelledby="limits" className="flex flex-col gap-4">
        <div className="flex max-w-2xl flex-col gap-1">
          <h2 id="limits" className="text-xl font-semibold tracking-tight">
            The limits
          </h2>
          <p className="text-zinc-600 dark:text-zinc-400">
            Above the first value a person looks; above the second, it fails. Exactly at a limit passes. Starting values, to tune
            on a real line.
          </p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[32rem] text-left text-sm">
            <thead className="border-b border-zinc-300 text-zinc-500 dark:border-zinc-700">
              <tr>
                <th className="py-2 pr-4 font-medium">Check</th>
                <th className="py-2 pr-4 font-medium">What is measured</th>
                <th className="py-2 pr-4 font-medium">
                  <VerdictBadge verdict="review" size="sm" /> above
                </th>
                <th className="py-2 font-medium">
                  <VerdictBadge verdict="fail" size="sm" /> above
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800">
              {(Object.keys(LIMIT_ROWS) as (keyof typeof LIMITS)[]).map((k) => {
                const row = LIMIT_ROWS[k];
                const lim = LIMITS[k];
                return (
                  <tr key={k} className={row.live ? undefined : "text-zinc-500"}>
                    <td className="py-2 pr-4 text-zinc-500">{row.check}</td>
                    <td className="py-2 pr-4">
                      {row.what}
                      {!row.live && <Planned />}
                    </td>
                    <td className="py-2 pr-4 tabular-nums">{fmt(lim.review, row.unit)}</td>
                    <td className="py-2 tabular-nums">{fmt(lim.fail, row.unit)}</td>
                  </tr>
                );
              })}
              {YES_NO_RULES.map((r) => (
                <tr key={r.what} className={r.live ? undefined : "text-zinc-500"}>
                  <td className="py-2 pr-4 text-zinc-500">{r.check}</td>
                  <td className="py-2 pr-4">
                    {r.what}
                    {!r.live && <Planned />}
                  </td>
                  <td colSpan={2} className="py-2">
                    Always <VerdictBadge verdict={r.verdict} size="sm" />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section aria-labelledby="training" className="flex flex-col gap-4">
        <div className="flex max-w-2xl flex-col gap-1">
          <h2 id="training" className="text-xl font-semibold tracking-tight">
            Training the two models
          </h2>
          <p className="text-zinc-600 dark:text-zinc-400">
            Neither needs photos of bad pallets: one only finds cases, the other only judges a case&apos;s condition. Both trained on
            one desktop graphics card.
          </p>
        </div>
        <ol className="grid gap-3 md:grid-cols-4">
          {[
            ["Public photos", "Outlines: about 7,700 stacked-carton photos (SCD). Damage: about 6,500 case pictures from five sets."],
            ["Prepare", "Resized, de-duplicated across sources, then split so no picture is in both training and test."],
            ["Train on the GPU", "YOLO segmentation for outlines; MobileNetV3 for damage."],
            ["Run on the phone", "Exported to ONNX: 11 MB and 12 MB files that run in the browser."],
          ].map(([title, text], i, all) => (
            <li key={title} className="relative flex flex-col gap-1 border border-zinc-200 p-4 dark:border-zinc-800">
              <p className="font-medium">{title}</p>
              <p className="text-sm text-zinc-600 dark:text-zinc-400">{text}</p>
              {i < all.length - 1 && (
                <span
                  aria-hidden
                  className="absolute -bottom-3 left-1/2 z-10 -translate-x-1/2 text-zinc-400 md:top-1/2 md:bottom-auto md:left-auto md:-right-3 md:translate-x-0 md:-translate-y-1/2"
                >
                  <span className="md:hidden">↓</span>
                  <span className="hidden md:inline">→</span>
                </span>
              )}
            </li>
          ))}
        </ol>
        <div className="flex flex-col gap-1 border border-dashed border-zinc-300 p-4 text-sm text-zinc-600 dark:border-zinc-700 dark:text-zinc-400">
          <p className="font-medium text-foreground">Next: a real line&apos;s own photos</p>
          <p>Photos from the line&apos;s cameras teach both models its cases and lighting; every saved result becomes training data.</p>
        </div>
        <p className="text-sm text-zinc-500">
          Outlines: 0.976 mask mAP50 on SCD&apos;s 1,000 test photos (96.8% precision, 94.6% recall). Damage: 383 of 406 damaged test
          cases flagged. SCD is CC BY-NC-SA 4.0 and Ultralytics YOLO is AGPL-3.0, so neither model is cleared for commercial use yet.
        </p>
      </section>

      <div className="flex flex-wrap gap-3">
        <Link href="/capture" className="bg-foreground px-4 py-2 font-medium text-background">
          Open the camera
        </Link>
        <Link href="/results" className="border border-zinc-300 px-4 py-2 dark:border-zinc-700">
          Open the dashboard
        </Link>
      </div>
    </main>
  );
}

function Planned() {
  return <span className="eyebrow ml-2 !text-[10px]">planned</span>;
}

function Panel({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <p className="flex items-center gap-2 font-medium">
        <span className="inline-flex size-6 items-center justify-center border border-zinc-400 text-xs font-bold">
          {n}
        </span>
        {title}
      </p>
      {children}
    </div>
  );
}

function Findings({ findings, label }: { findings: Finding[]; label: string }) {
  return (
    <div className="flex flex-col gap-2 border border-zinc-200 p-4 dark:border-zinc-800">
      <p className="flex items-center gap-3 font-medium">
        {label}: <VerdictBadge verdict={combine(findings)} />
      </p>
      {findings.length === 0 ? (
        <p className="text-sm text-zinc-600 dark:text-zinc-400">Everything within limits.</p>
      ) : (
        <ul className="flex flex-col gap-1.5 text-sm">
          {findings.map((f, i) => (
            <li key={i} className="flex flex-wrap items-baseline gap-x-2">
              <VerdictBadge verdict={f.verdict} size="sm" />
              <span className="font-medium">{FINDING_LABELS[f.code]}:</span>
              <span className="text-zinc-600 dark:text-zinc-400">{f.detail}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
