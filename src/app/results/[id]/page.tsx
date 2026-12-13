import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { CaseView } from "@/components/case-view";
import { LayerView } from "@/components/layer-view";
import { LocalTime } from "@/components/local-time";
import { VerdictBadge, worst } from "@/components/verdict";
import { KIND_LABEL } from "@/lib/format";
import { FINDING_LABELS, LIMITS } from "@/lib/results/judge";
import { layerPattern } from "@/lib/results/patterns";
import { getStore } from "@/lib/results/store";
import type { CaseCheck, CheckResult, LayerCheck, PalletCheck } from "@/lib/results/types";

export default function ResultPage({ params }: PageProps<"/results/[id]">) {
  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-4 py-8">
      <Link href="/results" className="text-sm text-zinc-600 hover:underline dark:text-zinc-400">
        ← Line data
      </Link>
      <Suspense fallback={<p className="text-zinc-500">Loading…</p>}>
        <Result params={params} />
      </Suspense>
    </main>
  );
}

async function Result({ params }: { params: PageProps<"/results/[id]">["params"] }) {
  const { id } = await params;
  const r = await getStore().getResult(id);
  if (!r) notFound();

  return (
    <>
      <header className="flex flex-col gap-2">
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          {KIND_LABEL[r.kind]} check · <LocalTime iso={r.capturedAt} withDate />
          {r.palletId && (
            <>
              {" · "}
              <Link className="underline" href={`/pallets/${r.palletId}${r.kind === "layer" ? `?layer=${r.layer}` : ""}`}>
                {r.palletId}
              </Link>
            </>
          )}
        </p>
        <h1 className="flex flex-wrap items-center gap-3 text-2xl font-semibold tracking-tight">
          <span className="font-mono text-xl">{r.id}</span>
          <VerdictBadge verdict={r.verdict} />
        </h1>
      </header>

      <div className="grid gap-8 lg:grid-cols-2">
        <section className="flex flex-col gap-3">
          {r.photo ? (
            // Captured photos come from storage at their own size, so a plain img is right here.
            // eslint-disable-next-line @next/next/no-img-element
            <img src={r.photo.src} width={r.photo.width} height={r.photo.height} alt={`Photo for ${r.id}`} className="w-full rounded-lg" />
          ) : (
            <Illustration r={r} />
          )}
        </section>

        <section className="flex flex-col gap-3">
          <h2 className="text-lg font-semibold">Findings</h2>
          {r.findings.length === 0 ? (
            <p className="text-zinc-600 dark:text-zinc-400">Everything was within its limits.</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {r.findings.map((f, i) => (
                <li key={i} className="rounded-lg border border-zinc-200 p-3 dark:border-zinc-800">
                  <p className="flex items-center gap-3 font-medium">
                    <VerdictBadge verdict={f.verdict} size="sm" />
                    {FINDING_LABELS[f.code]}
                  </p>
                  <p className="mt-1 text-sm text-zinc-700 dark:text-zinc-300">{f.detail}</p>
                </li>
              ))}
            </ul>
          )}
          {r.kind === "case" && <CaseTable r={r} />}
          {r.kind === "layer" && <LayerTable r={r} />}
          {r.kind === "pallet" && <PalletTable r={r} />}
        </section>
      </div>
    </>
  );
}

async function Illustration({ r }: { r: CheckResult }) {
  const store = getStore();
  if (r.kind === "case") {
    const sku = await store.getSku(r.skuId);
    return sku ? <CaseView m={r.measurements} sku={sku} /> : null;
  }
  if (r.kind === "layer") {
    const pattern = await store.getPattern(r.patternId);
    if (!pattern) return null;
    const lp = layerPattern(pattern, r.layer);
    return (
      <LayerView
        pallet={pattern.pallet}
        layer={lp}
        caption={`Layer ${r.layer} from above, drawn from the measurements (${lp.name}). Dashed outlines are the planned slots.`}
        slots={r.slots.map((s) => {
          const v = worst("pass", ...r.findings.filter((f) => f.slot === s.slot).map((f) => f.verdict));
          return {
            ...s,
            verdict: v,
            href: s.caseId ? `/results/${s.caseId}` : undefined,
            title: `Slot ${s.slot}: ${v === "pass" ? "in place" : r.findings.filter((f) => f.slot === s.slot).map((f) => f.detail).join("; ")}`,
          };
        })}
      />
    );
  }
  return (
    <p className="rounded-lg border border-dashed border-zinc-300 p-6 text-sm text-zinc-600 dark:border-zinc-700 dark:text-zinc-400">
      Sample result: no photo. A real pallet check saves one photo per side.
    </p>
  );
}

function Rows({ rows }: { rows: [string, string, string?][] }) {
  return (
    <table className="w-full text-sm">
      <thead className="text-left text-zinc-600 dark:text-zinc-400">
        <tr className="border-b border-zinc-200 dark:border-zinc-800">
          <th scope="col" className="py-2 pr-4 font-medium">Measurement</th>
          <th scope="col" className="py-2 pr-4 font-medium">Value</th>
          <th scope="col" className="py-2 font-medium">Limit</th>
        </tr>
      </thead>
      <tbody>
        {rows.map(([k, v, lim]) => (
          <tr key={k} className="border-b border-zinc-100 dark:border-zinc-900">
            <th scope="row" className="py-1.5 pr-4 text-left font-normal">{k}</th>
            <td className="py-1.5 pr-4 tabular-nums">{v}</td>
            <td className="py-1.5 text-zinc-500 tabular-nums">{lim ?? "–"}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const lim = (l: { review: number; fail: number }, unit: string) => `review > ${l.review}${unit}, fail > ${l.fail}${unit}`;

function CaseTable({ r }: { r: CaseCheck }) {
  const m = r.measurements;
  return (
    <>
      <h2 className="mt-4 text-lg font-semibold">Measurements</h2>
      <Rows
        rows={[
          ["Length × width", `${m.lengthMm.toFixed(0)} × ${m.widthMm.toFixed(0)} mm`, `±${LIMITS.sizeMm.fail} mm`],
          ["Tape off the seam", `${Math.abs(m.tapeOffsetMm).toFixed(1)} mm`, lim(LIMITS.tapeOffsetMm, " mm")],
          ["Tape angle", `${Math.abs(m.tapeAngleDeg).toFixed(1)}°`, lim(LIMITS.tapeAngleDeg, "°")],
          ["Top bulge", `${m.bulgeMm.toFixed(1)} mm`, lim(LIMITS.bulgeMm, " mm")],
          ["Label", m.labelSide ?? "not found"],
          ["Barcode", m.barcode ?? "unreadable"],
          ["Damage score", m.damageScore.toFixed(2), lim(LIMITS.damageScore, "")],
          ["Placed at", r.placedAt ? `layer ${r.placedAt.layer}, slot ${r.placedAt.slot}` : "rejected, not stacked"],
        ]}
      />
    </>
  );
}

function LayerTable({ r }: { r: LayerCheck }) {
  return (
    <>
      <h2 className="mt-4 text-lg font-semibold">Slots</h2>
      <Rows
        rows={r.slots.map((s) => [
          `Slot ${s.slot}`,
          s.present ? `${Math.hypot(s.dxMm, s.dyMm).toFixed(0)} mm off, ${s.rotationDeg.toFixed(1)}°` : "empty",
          `shift ≤ ${LIMITS.slotShiftMm.fail} mm, turn ≤ ${LIMITS.slotRotationDeg.fail}°`,
        ])}
      />
    </>
  );
}

function PalletTable({ r }: { r: PalletCheck }) {
  return (
    <>
      <h2 className="mt-4 text-lg font-semibold">Measurements</h2>
      <Rows
        rows={[
          ["Lean", `${Math.abs(r.leanDeg).toFixed(1)}°`, lim(LIMITS.leanDeg, "°")],
          ["Outer labels facing out", `${r.labelsFacingOut} of ${r.outerCases}`, "all"],
        ]}
      />
    </>
  );
}
