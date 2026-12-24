import type { Metadata } from "next";
import Link from "next/link";
import type { ReactNode } from "react";
import { CaseView } from "@/components/case-view";
import { LayerView, type LayerViewSlot } from "@/components/layer-view";
import { TrainingExamples } from "@/components/training-examples";
import { VerdictBadge } from "@/components/verdict";
import { combine, FINDING_LABELS, judgeCase, judgeLayer, LIMITS } from "@/lib/results/judge";
import { layerPattern, PALLET_48X40, PATTERNS } from "@/lib/results/patterns";
import { SAMPLE_SKU } from "@/lib/results/sample";
import type { CaseMeasurements, Finding, SlotMeasurement } from "@/lib/results/types";

export const metadata: Metadata = {
  title: "How it works",
  description: "How a phone photo becomes a pass, review or fail result, and how the carton model is trained.",
};

/* ---------- The pipeline ---------- */

type Status = "Built" | "Next" | "Training";

const STEPS: { title: string; text: string; who: "Camera" | "Trained model" | "Fixed rules" | "Database" | "Server"; status: Status; note: string }[] = [
  {
    title: "Take a photo",
    text: "The phone points at one case, or down at a layer, or at the finished pallet.",
    who: "Camera",
    status: "Built",
    note: "Camera page works on the phone.",
  },
  {
    title: "Set the scale",
    text: "A printed marker of known size in the photo turns pixels into millimetres and fixes the pallet's corners.",
    who: "Fixed rules",
    status: "Built",
    note: "Marker found and measured on the camera page.",
  },
  {
    title: "Find each carton",
    text: "A small trained model outlines every carton it can see. That is all the model does.",
    who: "Trained model",
    status: "Built",
    note: "Trained: 0.976 mask mAP50 on the test photos.",
  },
  {
    title: "Measure and judge",
    text: "Each outline is compared with the stacking plan and the limits below, giving pass, review or fail with a reason.",
    who: "Fixed rules",
    status: "Built",
    note: "Rules written and tested.",
  },
  {
    title: "Save the result",
    text: "Photo, reason and time are saved to your private records, tied to the pallet and its place in it, and the dashboard totals them.",
    who: "Database",
    status: "Built",
    note: "Saved checks, pallets and the dashboard use real data.",
  },
  {
    title: "Tell people and other systems",
    text: "A failure emails its photo and reason; each shift gets a report; the line can poll PASS, HOLD or REJECT, and a line with a PLC profile runs the trigger and result handshake with a simulated Allen-Bradley PLC; Claude or another system can read the records with a key.",
    who: "Server",
    status: "Built",
    note: "Email waits on the sending setup; the line signal and the PLC are simulated.",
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

/* ---------- Worked case example ---------- */

const CASE_FOUND: CaseMeasurements = {
  lengthMm: 401,
  widthMm: 299,
  tapeOffsetMm: 7,
  tapeAngleDeg: 1.2,
  bulgeMm: 2,
  labelSide: SAMPLE_SKU.labelSide,
  barcode: "0001042",
  damageScore: 0.08,
};
const CASE_FINDINGS = judgeCase(CASE_FOUND, SAMPLE_SKU);

/* ---------- Limits table, built from LIMITS ---------- */

// Keyed by every limit, so adding a limit in judge.ts without describing it here is a type error.
const LIMIT_ROWS: Record<keyof typeof LIMITS, { check: "Case" | "Layer" | "Pallet"; what: string; unit: string }> = {
  tapeOffsetMm: { check: "Case", what: "Tape off the seam", unit: "mm" },
  tapeAngleDeg: { check: "Case", what: "Tape crooked", unit: "°" },
  bulgeMm: { check: "Case", what: "Top bulging", unit: "mm" },
  sizeMm: { check: "Case", what: "Size different from the SKU", unit: "mm" },
  damageScore: { check: "Case", what: "Damage score (0 to 1, from a model)", unit: "" },
  slotShiftMm: { check: "Layer", what: "Case moved from its slot", unit: "mm" },
  slotRotationDeg: { check: "Layer", what: "Case turned", unit: "°" },
  overhangMm: { check: "Layer", what: "Past the pallet edge", unit: "mm" },
  leanDeg: { check: "Pallet", what: "Stack leaning", unit: "°" },
};

const YES_NO_RULES: { check: "Case" | "Layer" | "Pallet"; what: string; verdict: "review" | "fail" }[] = [
  { check: "Case", what: "No label, or label on the wrong side", verdict: "fail" },
  { check: "Case", what: "Label found but barcode unreadable", verdict: "review" },
  { check: "Layer", what: "A planned slot is empty", verdict: "fail" },
  { check: "Pallet", what: "An outer case has its label facing in", verdict: "fail" },
];

const OBJECTIVES = [
  {
    title: "Check what nothing else checks",
    text: "Each case's condition, where each case sits in each layer, and the sides of a pallet, whether it is being built or broken down.",
  },
  {
    title: "Keep a record",
    text: "Every result with its photo, reason and time, tied to its pallet and its place in the pallet.",
  },
  {
    title: "Make it useful",
    text: "Tell the right person when something fails, report each shift, and answer questions in plain words.",
  },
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
          A phone photo goes in, and a result comes out: pass, review or fail, with the reason in plain words. A
          trained model only finds where the cartons are. Fixed, readable rules decide whether that is OK.
        </p>
      </header>

      <section aria-labelledby="objective" className="flex max-w-3xl flex-col gap-3">
        <h2 id="objective" className="text-xl font-semibold tracking-tight">
          Why it exists
        </h2>
        <p className="leading-7 text-zinc-600 dark:text-zinc-400">
          Robot cells build pallets from cases at the end of a packing line and break incoming pallets back down at
          the start of the next. The checks these lines have each look at one property of a case: the tape, the
          barcode, the label, sometimes the weight. Nothing looks at a case&apos;s condition or confirms where it
          ended up, so a crushed case or a turned one is found by hand once it is buried in a full pallet. Incoming
          pallets arrive leaning or with shifted layers, and the robot finds out when a pick goes wrong. When a check
          does fail, nothing keeps which case it was, why, or what it looked like.
        </p>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          The phone camera here stands in for cameras that would be mounted on the cell.
        </p>
        <ul className="grid gap-3 sm:grid-cols-3">
          {OBJECTIVES.map((o) => (
            <li key={o.title} className="flex flex-col gap-1 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
              <span className="font-medium">{o.title}</span>
              <span className="text-sm text-zinc-600 dark:text-zinc-400">{o.text}</span>
            </li>
          ))}
        </ul>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          It adds to what is already on the line rather than replacing it. Tape, barcode and weight checks keep doing
          their jobs; the camera covers condition and placement, which they can&apos;t see, and keeps the photo record.
        </p>
      </section>

      <section aria-labelledby="pipeline" className="flex flex-col gap-4">
        <h2 id="pipeline" className="text-xl font-semibold tracking-tight">
          From photo to result
        </h2>
        <ol className="grid gap-3 md:grid-cols-5">
          {STEPS.map((s, i) => (
            <li key={s.title} className="relative flex flex-col gap-2 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
              <div className="flex items-center gap-2">
                <span className="inline-flex size-6 items-center justify-center rounded-full bg-foreground text-xs font-bold text-background">
                  {i + 1}
                </span>
                <span className="font-medium">{s.title}</span>
              </div>
              <p className="text-sm text-zinc-600 dark:text-zinc-400">{s.text}</p>
              <p className="mt-auto pt-2 text-xs font-medium uppercase tracking-wide text-zinc-500">{s.who}</p>
              <p className={`rounded-md border px-2 py-1 text-xs ${STATUS_STYLE[s.status]}`}>
                <span className="font-semibold">{s.status}:</span> {s.note}
              </p>
              {i < STEPS.length - 1 && (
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
      </section>

      <section aria-labelledby="split" className="grid gap-4 md:grid-cols-2">
        <h2 id="split" className="sr-only">
          What the model does and what the rules do
        </h2>
        <div className="flex flex-col gap-2 rounded-lg border border-zinc-200 p-5 dark:border-zinc-800">
          <p className="text-xs font-medium uppercase tracking-wide text-zinc-500">Trained models</p>
          <p className="font-medium">Answer two questions: where is each carton, and does it look damaged?</p>
          <ul className="list-disc pl-5 text-sm text-zinc-600 dark:text-zinc-400">
            <li>The first learns carton outlines from thousands of labelled warehouse photos.</li>
            <li>
              The second looks at each case the first one found and scores visible damage from 0 to 1, with a heatmap of
              where it sees it. It is the least certain check, so a person makes the final call.
            </li>
            <li>Both run in the phone&apos;s browser, so photos don&apos;t need to be sent anywhere to be checked.</li>
          </ul>
        </div>
        <div className="flex flex-col gap-2 rounded-lg border border-zinc-200 p-5 dark:border-zinc-800">
          <p className="text-xs font-medium uppercase tracking-wide text-zinc-500">Fixed rules</p>
          <p className="font-medium">Answer the other one: is that OK?</p>
          <ul className="list-disc pl-5 text-sm text-zinc-600 dark:text-zinc-400">
            <li>Compare what was measured with the stacking plan and the limits.</li>
            <li>No photos of bad pallets are needed to catch a shifted, turned or missing case.</li>
            <li>Same answer every time, and every reason says which limit was crossed.</li>
          </ul>
        </div>
      </section>

      <section aria-labelledby="layer-example" className="flex flex-col gap-4">
        <div className="flex max-w-2xl flex-col gap-1">
          <h2 id="layer-example" className="text-xl font-semibold tracking-tight">
            Example: checking one layer
          </h2>
          <p className="text-zinc-600 dark:text-zinc-400">
            Ten 400 × 300 mm cases on a 48 × 40 in pallet, drawn to scale. Hover a case for its numbers. The
            verdicts in the last panel come from the same rules the app uses.
          </p>
        </div>
        <div className="grid gap-6 md:grid-cols-3">
          <Panel n={1} title="The plan">
            <LayerView
              pallet={PALLET_48X40}
              layer={LAYER}
              slots={slotsFor("plan")}
              caption="Dashed outlines: where each case should go in this layer of the interlocked pattern."
            />
          </Panel>
          <Panel n={2} title="What the camera found">
            <LayerView
              pallet={PALLET_48X40}
              layer={LAYER}
              slots={slotsFor("found")}
              caption="Each outline the model found, placed where it was measured. Case 5 is pushed off and case 8 is turned."
            />
          </Panel>
          <Panel n={3} title="The verdict">
            <LayerView
              pallet={PALLET_48X40}
              layer={LAYER}
              slots={slotsFor("judged")}
              caption="Each case scored against the limits. The layer takes its worst result."
            />
          </Panel>
        </div>
        <Findings findings={LAYER_FINDINGS} label="This layer" />
      </section>

      <section aria-labelledby="case-example" className="flex flex-col gap-4">
        <div className="flex max-w-2xl flex-col gap-1">
          <h2 id="case-example" className="text-xl font-semibold tracking-tight">
            Example: checking one case before it is stacked
          </h2>
          <p className="text-zinc-600 dark:text-zinc-400">
            The top of the case is measured from the photo. Here the size, label and barcode are fine, but the
            tape missed the seam, so the case is set aside instead of going on the pallet.
          </p>
        </div>
        <div className="grid items-start gap-6 md:grid-cols-2">
          <CaseView m={CASE_FOUND} sku={SAMPLE_SKU} />
          <Findings findings={CASE_FINDINGS} label="This case" />
        </div>
      </section>

      <section aria-labelledby="limits" className="flex flex-col gap-4">
        <div className="flex max-w-2xl flex-col gap-1">
          <h2 id="limits" className="text-xl font-semibold tracking-tight">
            The limits
          </h2>
          <p className="text-zinc-600 dark:text-zinc-400">
            Past the first level, a person should take a look. Past the second, the case or layer is rejected. A
            value exactly at a limit passes. These are starting values to tune on the line.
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
                  <tr key={k}>
                    <td className="py-2 pr-4 text-zinc-500">{row.check}</td>
                    <td className="py-2 pr-4">{row.what}</td>
                    <td className="py-2 pr-4 tabular-nums">{fmt(lim.review, row.unit)}</td>
                    <td className="py-2 tabular-nums">{fmt(lim.fail, row.unit)}</td>
                  </tr>
                );
              })}
              {YES_NO_RULES.map((r) => (
                <tr key={r.what}>
                  <td className="py-2 pr-4 text-zinc-500">{r.check}</td>
                  <td className="py-2 pr-4">{r.what}</td>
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
            Training the carton model
          </h2>
          <p className="text-zinc-600 dark:text-zinc-400">
            No public dataset shows pallets from above with stacking faults marked, and none is needed: the model
            only has to find cartons. It learns that from a public warehouse dataset first, then from our own
            overhead photos.
          </p>
        </div>
        <ol className="grid gap-3 md:grid-cols-4">
          {[
            ["Warehouse photos", "About 7,700 labelled carton photos from the public SCD dataset."],
            ["Shrink and convert", "Resized to 640 px and converted to outlines, so the set takes little disk space."],
            ["Train on the GPU", "A small YOLO segmentation model, a few hours on a desktop graphics card."],
            ["Run on the phone", "Exported as one file of about 11 MB that runs in the browser."],
          ].map(([title, text], i, all) => (
            <li key={title} className="relative flex flex-col gap-1 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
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
        <h3 className="mt-2 font-semibold">What the model learns from</h3>
        <TrainingExamples />
        <div className="flex flex-col gap-1 rounded-lg border border-dashed border-zinc-300 p-4 text-sm text-zinc-600 dark:border-zinc-700 dark:text-zinc-400">
          <p className="font-medium text-foreground">Then, to fit our own line</p>
          <p>
            Add computer-drawn layers seen from above, then fine-tune on overhead photos taken with this app. Each
            photo saved with its result becomes more training data.
          </p>
        </div>
        <p className="text-sm text-zinc-500">
          Status: trained for 60 epochs (about 4.8 hours on a GTX 1070). On SCD&apos;s 1,000 test photos the outlines
          score 0.976 mask mAP50 (0.887 mAP50-95), with 96.8% precision and 94.6% recall. Dataset: SCD (Yang, Wang et
          al., Sensors 2022), CC BY-NC-SA 4.0, so the trained model is for non-commercial use. Model code: Ultralytics
          YOLO, AGPL-3.0.
        </p>
      </section>

      <div className="flex flex-wrap gap-3">
        <Link href="/capture" className="rounded-md bg-foreground px-4 py-2 font-medium text-background">
          Open the camera
        </Link>
        <Link href="/results" className="rounded-md border border-zinc-300 px-4 py-2 dark:border-zinc-700">
          Open the dashboard
        </Link>
      </div>
    </main>
  );
}

function Panel({ n, title, children }: { n: number; title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2">
      <p className="flex items-center gap-2 font-medium">
        <span className="inline-flex size-6 items-center justify-center rounded-full border border-zinc-400 text-xs font-bold">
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
    <div className="flex flex-col gap-2 rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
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
