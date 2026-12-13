import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { LayerView, type LayerViewSlot } from "@/components/layer-view";
import { LocalTime } from "@/components/local-time";
import { SampleNote } from "@/components/sample-note";
import { VerdictBadge, worst } from "@/components/verdict";
import { FINDING_LABELS } from "@/lib/results/judge";
import { layerPattern } from "@/lib/results/patterns";
import { getStore } from "@/lib/results/store";
import type { CaseCheck, LayerCheck } from "@/lib/results/types";

export default function PalletPage({ params, searchParams }: PageProps<"/pallets/[id]">) {
  return (
    <main className="mx-auto flex w-full max-w-5xl flex-1 flex-col gap-6 px-4 py-8">
      <Link href="/pallets" className="text-sm text-zinc-600 hover:underline dark:text-zinc-400">
        ← Pallets
      </Link>
      <Suspense fallback={<p className="text-zinc-500">Loading pallet…</p>}>
        <PalletMap params={params} searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function PalletMap({ params, searchParams }: Pick<PageProps<"/pallets/[id]">, "params" | "searchParams">) {
  const { id } = await params;
  const sp = await searchParams;
  const store = getStore();
  const pallet = await store.getPallet(id);
  if (!pallet) notFound();

  const results = await store.listResults({ palletId: id });
  const cases = results.filter((r): r is CaseCheck => r.kind === "case");
  const layerChecks = results.filter((r): r is LayerCheck => r.kind === "layer");
  const final = results.find((r) => r.kind === "pallet");
  const pattern = await store.getPattern(layerChecks[0]?.patternId ?? "interlocked-10");
  if (!pattern) notFound();

  const builtLayers = Math.max(0, ...cases.map((c) => c.placedAt?.layer ?? 0));
  const requested = Number(typeof sp.layer === "string" ? sp.layer : NaN);
  const layer = Number.isInteger(requested) && requested >= 1 && requested <= Math.max(1, builtLayers) ? requested : Math.max(1, builtLayers);
  const lp = layerPattern(pattern, layer);
  const check = layerChecks.find((l) => l.layer === layer) ?? null;
  const placed = new Map(cases.filter((c) => c.placedAt?.layer === layer).map((c) => [c.placedAt!.slot, c]));
  const rejected = cases.filter((c) => !c.placedAt);

  const slots: (LayerViewSlot & { caseCheck: CaseCheck | null; reasons: string[] })[] = lp.slots.map((_, i) => {
    const n = i + 1;
    const c = placed.get(n) ?? null;
    const m = check?.slots.find((s) => s.slot === n);
    const layerFindings = check?.findings.filter((f) => f.slot === n) ?? [];
    const reasons = [...(c?.findings.map((f) => f.detail) ?? []), ...layerFindings.map((f) => f.detail)];
    const verdict = c ? worst(c.verdict, ...layerFindings.map((f) => f.verdict)) : null;
    return {
      slot: n,
      present: c !== null && (m?.present ?? true),
      dxMm: m?.dxMm ?? 0,
      dyMm: m?.dyMm ?? 0,
      rotationDeg: m?.rotationDeg ?? 0,
      verdict,
      href: c ? `/results/${c.id}` : undefined,
      title: c ? `Slot ${n}, ${c.id}: ${reasons.length ? reasons.join("; ") : "all checks passed"}` : `Slot ${n}: not placed yet`,
      caseCheck: c,
      reasons,
    };
  });

  return (
    <>
      <header className="flex flex-col gap-2">
        <h1 className="flex flex-wrap items-center gap-3 text-2xl font-semibold tracking-tight">
          <span className="font-mono">{pallet.id}</span>
          {final ? <VerdictBadge verdict={final.verdict} /> : <span className="text-base font-normal text-zinc-500">Being built</span>}
        </h1>
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          {pattern.name} · started <LocalTime iso={pallet.startedAt} withDate />
          {pallet.finishedAt && (
            <>
              {" "}· finished <LocalTime iso={pallet.finishedAt} withDate />
            </>
          )}
        </p>
      </header>

      {store.isSample && <SampleNote />}

      <nav aria-label="Layer" className="flex flex-wrap items-center gap-2">
        <span className="mr-1 text-sm text-zinc-600 dark:text-zinc-400">Layer</span>
        {Array.from({ length: pallet.layersPlanned }, (_, i) => i + 1).map((n) => {
          const lc = layerChecks.find((l) => l.layer === n);
          const enabled = n <= builtLayers;
          const cls = `inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm ${
            n === layer
              ? "border-foreground bg-foreground text-background"
              : "border-zinc-300 hover:bg-zinc-100 dark:border-zinc-700 dark:hover:bg-zinc-900"
          }`;
          return enabled ? (
            <Link key={n} href={`/pallets/${pallet.id}?layer=${n}`} className={cls} aria-current={n === layer || undefined}>
              {n}
              {lc && lc.verdict !== "pass" && <span aria-label={lc.verdict === "fail" ? "failed" : "needs review"}>{lc.verdict === "fail" ? "✕" : "!"}</span>}
            </Link>
          ) : (
            <span key={n} className="rounded-full border border-dashed border-zinc-300 px-3 py-1 text-sm text-zinc-400 dark:border-zinc-700">
              {n}
            </span>
          );
        })}
      </nav>

      <div className="grid gap-8 lg:grid-cols-[3fr_2fr]">
        <section className="flex flex-col gap-3">
          <LayerView
            pallet={pattern.pallet}
            layer={lp}
            slots={slots}
            caption={
              check
                ? `Layer ${layer} from above (${lp.name}), checked at the time shown below. Select a case to see its own check.`
                : `Layer ${layer} (${lp.name}) is still being built; positions are shown as planned until the layer is checked.`
            }
          />
          {check && (
            <p className="flex flex-wrap items-center gap-2 text-sm">
              Layer check <VerdictBadge verdict={check.verdict} size="sm" />
              <Link href={`/results/${check.id}`} className="underline">
                <LocalTime iso={check.capturedAt} withDate />
              </Link>
            </p>
          )}
        </section>

        <section className="flex flex-col gap-3">
          <h2 className="text-lg font-semibold">Slots in layer {layer}</h2>
          <table className="w-full text-sm">
            <thead className="text-left text-zinc-600 dark:text-zinc-400">
              <tr className="border-b border-zinc-200 dark:border-zinc-800">
                <th scope="col" className="py-2 pr-3 font-medium">Slot</th>
                <th scope="col" className="py-2 pr-3 font-medium">Case</th>
                <th scope="col" className="py-2 pr-3 font-medium">Result</th>
                <th scope="col" className="py-2 font-medium">Reason</th>
              </tr>
            </thead>
            <tbody>
              {slots.map((s) => (
                <tr key={s.slot} className="border-b border-zinc-100 align-top dark:border-zinc-900">
                  <td className="py-1.5 pr-3 tabular-nums">{s.slot}</td>
                  <td className="py-1.5 pr-3 font-mono">
                    {s.caseCheck ? (
                      <Link href={`/results/${s.caseCheck.id}`} className="underline-offset-2 hover:underline">
                        {s.caseCheck.id}
                      </Link>
                    ) : (
                      "–"
                    )}
                  </td>
                  <td className="py-1.5 pr-3">{s.verdict ? <VerdictBadge verdict={s.verdict} size="sm" /> : <span className="text-zinc-400">empty</span>}</td>
                  <td className="py-1.5 text-zinc-700 dark:text-zinc-300">{s.reasons.join("; ") || "–"}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <h2 className="mt-4 text-lg font-semibold">Rejected before stacking</h2>
          {rejected.length === 0 ? (
            <p className="text-sm text-zinc-600 dark:text-zinc-400">None.</p>
          ) : (
            <ul className="flex flex-col gap-1 text-sm">
              {rejected.map((c) => (
                <li key={c.id}>
                  <Link href={`/results/${c.id}`} className="font-mono underline-offset-2 hover:underline">
                    {c.id}
                  </Link>{" "}
                  <span className="text-zinc-600 dark:text-zinc-400">{c.findings.map((f) => FINDING_LABELS[f.code]).join(", ")}</span>
                </li>
              ))}
            </ul>
          )}

          {final && (
            <>
              <h2 className="mt-4 text-lg font-semibold">Finished pallet</h2>
              <p className="flex items-center gap-2 text-sm">
                <VerdictBadge verdict={final.verdict} size="sm" />
                <Link href={`/results/${final.id}`} className="underline">
                  {final.findings.length ? final.findings.map((f) => f.detail).join("; ") : "No lean, all outer labels facing out"}
                </Link>
              </p>
            </>
          )}
        </section>
      </div>
    </>
  );
}
