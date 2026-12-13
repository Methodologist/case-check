import Link from "next/link";
import type { ReactNode } from "react";
import { FINDING_LABELS } from "@/lib/results/judge";
import { layerPattern, type PalletPattern } from "@/lib/results/patterns";
import { getStore } from "@/lib/results/store";
import type { CaseCheck, CheckResult, Finding, FindingCode, LayerCheck, PalletCheck, Side, Verdict } from "@/lib/results/types";
import { VERDICT_SVG, worst } from "./verdict";

/**
 * A small picture of one result with its problem highlighted, for tables. A real capture shows its
 * photo with a box around each finding's area. A sample result has no photo, so it is drawn to
 * scale from its measurements, with the part that failed in the status colour and its icon.
 */
export function ResultThumb({ r }: { r: CheckResult }) {
  const label = describe(r);
  return (
    <Link href={`/results/${r.id}`} className="block w-28 shrink-0 rounded-md focus-visible:outline-2" aria-label={label}>
      {r.photo ? <PhotoThumb r={r} label={label} /> : <Drawing r={r} label={label} />}
    </Link>
  );
}

function describe(r: CheckResult): string {
  const what = r.kind === "case" ? "Case top" : r.kind === "layer" ? `Layer ${r.layer} from above` : "Finished pallet, front";
  if (!r.findings.length) return `${what}: no problems`;
  return `${what}, highlighted: ${r.findings.map((f) => FINDING_LABELS[f.code]).join(", ")}`;
}

/** Frame shared by every thumbnail: same box, so table rows line up. */
function Frame({ viewBox, label, children }: { viewBox: string; label: string; children: ReactNode }) {
  return (
    <svg
      viewBox={viewBox}
      preserveAspectRatio="xMidYMid meet"
      className="h-24 w-28 rounded-md bg-zinc-50 dark:bg-zinc-900"
      role="img"
      aria-label={label}
    >
      {children}
    </svg>
  );
}

/** The status icon (✕ or !) in a filled circle, like the badge, so colour is never the only cue. */
function Icon({ x, y, r, verdict }: { x: number; y: number; r: number; verdict: Verdict }) {
  if (verdict === "pass") return null;
  const dot = verdict === "fail" ? "fill-critical" : "fill-warning";
  const ink = verdict === "fail" ? "fill-white" : "fill-zinc-950";
  return (
    <g aria-hidden>
      <circle cx={x} cy={y} r={r} className={`${dot} stroke-background`} strokeWidth={r * 0.18} />
      <text x={x} y={y} textAnchor="middle" dominantBaseline="central" fontSize={r * 1.25} fontWeight={700} className={`${ink} font-sans`}>
        {verdict === "fail" ? "✕" : "!"}
      </text>
    </g>
  );
}

const HL = { vectorEffect: "non-scaling-stroke" as const, strokeWidth: 2.5 };
const THIN = { vectorEffect: "non-scaling-stroke" as const, strokeWidth: 1 };

function worstOf(findings: Finding[], codes?: FindingCode[]): Verdict {
  return worst("pass", ...findings.filter((f) => !codes || codes.includes(f.code)).map((f) => f.verdict)) ?? "pass";
}

/* ---------- Real photo ---------- */

function PhotoThumb({ r, label }: { r: CheckResult; label: string }) {
  const p = r.photo!;
  const boxed = r.findings.filter((f) => f.area);
  return (
    <Frame viewBox={`0 0 ${p.width} ${p.height}`} label={label}>
      <image href={p.src} width={p.width} height={p.height} preserveAspectRatio="xMidYMid slice" />
      {boxed.map((f, i) => (
        <g key={i}>
          <rect
            x={f.area!.x * p.width}
            y={f.area!.y * p.height}
            width={f.area!.w * p.width}
            height={f.area!.h * p.height}
            className={`${VERDICT_SVG[f.verdict].fill} ${VERDICT_SVG[f.verdict].stroke}`}
            {...HL}
          />
          <Icon x={(f.area!.x + f.area!.w) * p.width} y={f.area!.y * p.height} r={Math.min(p.width, p.height) * 0.07} verdict={f.verdict} />
        </g>
      ))}
      {/* A problem without a known area: frame the whole photo instead. */}
      {boxed.length === 0 && r.verdict !== "pass" && (
        <>
          <rect x={0} y={0} width={p.width} height={p.height} className={`fill-none ${VERDICT_SVG[r.verdict].stroke}`} {...HL} strokeWidth={5} />
          <Icon x={p.width * 0.88} y={p.height * 0.14} r={Math.min(p.width, p.height) * 0.08} verdict={r.verdict} />
        </>
      )}
    </Frame>
  );
}

/* ---------- Drawings for sample results ---------- */

async function Drawing({ r, label }: { r: CheckResult; label: string }) {
  const store = getStore();
  if (r.kind === "case") {
    const sku = await store.getSku(r.skuId);
    return <CaseDrawing r={r} expected={sku ? { l: sku.lengthMm, w: sku.widthMm, side: sku.labelSide } : null} label={label} />;
  }
  if (r.kind === "layer") {
    const pattern = await store.getPattern(r.patternId);
    return pattern ? <LayerDrawing r={r} pattern={pattern} label={label} /> : null;
  }
  const pallet = r.palletId ? await store.getPallet(r.palletId) : null;
  return <PalletDrawing r={r} layers={pallet?.layersPlanned ?? 5} label={label} />;
}

const TAPE_MM = 48;

/** Where a label on `side` sits in the top view: a tab straddling that edge (front is the bottom edge). */
function labelTab(side: Side, L: number, W: number) {
  const long = 150;
  const short = 44;
  switch (side) {
    case "front": return { x: L / 2 - long / 2, y: W - short / 2, width: long, height: short };
    case "back": return { x: L / 2 - long / 2, y: -short / 2, width: long, height: short };
    case "left": return { x: -short / 2, y: W / 2 - long / 2, width: short, height: long };
    case "right": return { x: L - short / 2, y: W / 2 - long / 2, width: short, height: long };
    case "top": return { x: L / 2 - long / 2, y: W / 2 - short / 2 - 70, width: long, height: short };
  }
}

function CaseDrawing({
  r,
  expected,
  label,
}: {
  r: CaseCheck;
  expected: { l: number; w: number; side: Side } | null;
  label: string;
}) {
  const m = r.measurements;
  const L = m.lengthMm;
  const W = m.widthMm;
  const pad = 50;
  const tapeV = worstOf(r.findings, ["tape_off_center", "tape_crooked"]);
  const sizeV = worstOf(r.findings, ["size_mismatch"]);
  const topV = worstOf(r.findings, ["top_bulging", "damage"]);
  const labelV = worstOf(r.findings, ["label_missing", "label_wrong_side", "barcode_unreadable"]);
  const caseV = worst(sizeV, topV) ?? "pass";
  const want = expected ? labelTab(expected.side, L, W) : null;
  const found = m.labelSide ? labelTab(m.labelSide, L, W) : null;
  const missing = r.findings.some((f) => f.code === "label_missing");
  const wrongSide = r.findings.some((f) => f.code === "label_wrong_side");
  // The tab the icon marks: the expected spot when the label is missing, otherwise where it was found.
  const labelAt = missing ? want : found;
  // Icon goes on the first problem found, in reading order: tape, size/top, label.
  const icon =
    tapeV !== "pass" ? { x: L - 30, y: W / 2 + m.tapeOffsetMm, v: tapeV }
    : caseV !== "pass" ? { x: L - 20, y: 20, v: caseV }
    : labelV !== "pass" && labelAt ? { x: labelAt.x + labelAt.width, y: labelAt.y, v: labelV }
    : null;
  return (
    <Frame viewBox={`${-pad} ${-pad} ${L + 2 * pad} ${W + 2 * pad}`} label={label}>
      {sizeV !== "pass" && expected && (
        <rect
          x={(L - expected.l) / 2}
          y={(W - expected.w) / 2}
          width={expected.l}
          height={expected.w}
          className="fill-none stroke-zinc-500"
          {...THIN}
          strokeDasharray="4 3"
        />
      )}
      <rect
        x={0}
        y={0}
        width={L}
        height={W}
        rx={6}
        className={`fill-cardboard ${caseV !== "pass" ? VERDICT_SVG[caseV].stroke : "stroke-zinc-500"}`}
        {...(caseV !== "pass" ? HL : THIN)}
      />
      {caseV !== "pass" && <rect x={0} y={0} width={L} height={W} rx={6} className={VERDICT_SVG[caseV].fill} />}
      <line x1={0} y1={W / 2} x2={L} y2={W / 2} className="stroke-zinc-700 dark:stroke-zinc-300" {...THIN} strokeDasharray="3 3" />
      <g transform={`translate(${L / 2} ${W / 2 + m.tapeOffsetMm}) rotate(${m.tapeAngleDeg})`}>
        <rect
          x={-L / 2 - 12}
          y={-TAPE_MM / 2}
          width={L + 24}
          height={TAPE_MM}
          className={tapeV !== "pass" ? `${VERDICT_SVG[tapeV].fill} ${VERDICT_SVG[tapeV].stroke}` : "fill-amber-700/45"}
          {...(tapeV !== "pass" ? HL : {})}
        />
      </g>
      {/* The front edge, where the label belongs. */}
      {/* Label: dashed where it should be (red if none was found), solid where it was found. */}
      {labelV !== "pass" && want && (missing || wrongSide) && (
        <rect
          {...want}
          rx={4}
          className={missing ? `${VERDICT_SVG[labelV].fill} ${VERDICT_SVG[labelV].stroke}` : "fill-background stroke-zinc-500"}
          {...HL}
          strokeDasharray="4 3"
        />
      )}
      {labelV !== "pass" && found && !missing && (
        <rect {...found} rx={4} className={`fill-background ${VERDICT_SVG[labelV].stroke}`} {...HL} />
      )}
      {icon && <Icon x={icon.x} y={icon.y} r={38} verdict={icon.v} />}
    </Frame>
  );
}

function LayerDrawing({
  r,
  pattern,
  label,
}: {
  r: LayerCheck;
  pattern: PalletPattern;
  label: string;
}) {
  const layer = layerPattern(pattern, r.layer);
  const { lengthMm: PL, widthMm: PW } = pattern.pallet;
  const pad = 40;
  const bySlot = new Map(r.slots.map((s) => [s.slot, s]));
  const flagged: { x: number; y: number; v: Verdict }[] = [];
  const shapes = layer.slots.map((rect, i) => {
    const n = i + 1;
    const s = bySlot.get(n);
    const v = worstOf(r.findings.filter((f) => f.slot === n));
    const cx = rect.x + rect.w / 2 + (s?.dxMm ?? 0);
    const cy = rect.y + rect.h / 2 + (s?.dyMm ?? 0);
    if (v !== "pass") flagged.push({ x: cx, y: cy, v });
    const style = VERDICT_SVG[v];
    return (
      <g key={n}>
        <rect
          x={rect.x + 6}
          y={rect.y + 6}
          width={rect.w - 12}
          height={rect.h - 12}
          className={`${s?.present === false && v !== "pass" ? style.fill : "fill-none"} ${s?.present === false && v !== "pass" ? style.stroke : "stroke-zinc-400"}`}
          {...THIN}
          strokeDasharray="4 3"
        />
        {s?.present && (
          <g transform={`translate(${cx} ${cy}) rotate(${s.rotationDeg})`}>
            <rect
              x={-rect.w / 2 + 10}
              y={-rect.h / 2 + 10}
              width={rect.w - 20}
              height={rect.h - 20}
              rx={10}
              className={`fill-cardboard ${v !== "pass" ? style.stroke : "stroke-zinc-500"}`}
              {...(v !== "pass" ? HL : THIN)}
            />
            {v !== "pass" && <rect x={-rect.w / 2 + 10} y={-rect.h / 2 + 10} width={rect.w - 20} height={rect.h - 20} rx={10} className={style.fill} />}
          </g>
        )}
      </g>
    );
  });
  return (
    <Frame viewBox={`${-pad} ${-pad} ${PL + 2 * pad} ${PW + 2 * pad}`} label={label}>
      <rect x={0} y={0} width={PL} height={PW} rx={8} className="fill-pallet" />
      {shapes}
      {flagged.map((f, i) => (
        <Icon key={i} x={f.x} y={f.y} r={95} verdict={f.v} />
      ))}
    </Frame>
  );
}

function PalletDrawing({ r, layers, label }: { r: PalletCheck; layers: number; label: string }) {
  const width = 1219;
  const caseH = 250;
  const baseH = 144;
  const stackH = layers * caseH;
  const leanV = worstOf(r.findings, ["pallet_lean"]);
  const labelV = worstOf(r.findings, ["label_not_facing_out"]);
  const pad = 120;
  const top = -(baseH + stackH);
  const rows = Array.from({ length: layers }, (_, i) => {
    const count = i % 2 === 0 ? 3 : 4; // front row alternates with the interlocked pattern
    const w = 1200 / count;
    return Array.from({ length: count }, (_, j) => ({ x: 9.5 + j * w, y: -baseH - (i + 1) * caseH, w }));
  }).flat();
  const stackStroke = leanV !== "pass" ? VERDICT_SVG[leanV].stroke : "stroke-zinc-500";
  return (
    <Frame viewBox={`${-pad} ${top - pad} ${width + 2 * pad} ${-top + 2 * pad}`} label={label}>
      <rect x={0} y={-baseH} width={width} height={baseH} className="fill-pallet" />
      {/* Drawn at the measured lean, pivoting on the pallet's front-left corner. */}
      <g transform={`rotate(${r.leanDeg} 0 ${-baseH})`}>
        {rows.map((c, i) => (
          <rect key={i} x={c.x + 4} y={c.y + 4} width={c.w - 8} height={caseH - 8} rx={8} className="fill-cardboard stroke-zinc-500" {...THIN} />
        ))}
        {labelV !== "pass" && <rect x={9.5} y={top} width={1200} height={stackH} className={VERDICT_SVG[labelV].fill} />}
        <rect x={9.5} y={top} width={1200} height={stackH} className={`fill-none ${stackStroke}`} {...(leanV !== "pass" ? HL : THIN)} />
      </g>
      {leanV !== "pass" && (
        <line x1={9.5} y1={-baseH} x2={9.5} y2={top} className="stroke-zinc-500" {...THIN} strokeDasharray="5 4" />
      )}
      {(leanV !== "pass" || labelV !== "pass") && (
        <Icon x={width - 120} y={top + 140} r={110} verdict={worst(leanV, labelV) ?? "review"} />
      )}
    </Frame>
  );
}
