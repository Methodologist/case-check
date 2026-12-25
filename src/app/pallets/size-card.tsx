/**
 * The average of many pallets of one size: the 3D model, its numbers, and beside them what it is made of
 * (sessions on the pallets page, pallets on a session's page).
 */
import type { ReactNode } from "react";
import { Stack3D, type LegendItem } from "@/components/stack-3d";
import { caseSizeLabel, sizeLabel } from "@/lib/checks/pallets";
import type { PalletType } from "@/lib/records/pallet-types";
import type { CaseSize } from "@/lib/records/types";
import { HOT_SHARE, hotspotScene } from "@/lib/records/stack-scene";

export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const pct = (part: number, whole: number) => `${Math.round((part / whole) * 100)}%`;

const LEGEND: LegendItem[] = [
  { tone: "pass", label: "No problems" },
  { tone: "review", label: "To review" },
  { tone: "fail", label: `Failed on ${Math.round(HOT_SHARE * 100)}% or more of pallets` },
  { tone: "none", label: "Not captured" },
];

/**
 * caseSize: the cases' size, if not the group's own (t.caseSize); the model is drawn at it. sub: one of several case
 * sizes under a heading for the pallet size, so the card is headed by its case size.
 */
export function SizeCard({ t, title, children, caseSize, sub }: { t: PalletType; title: string; children: ReactNode; caseSize?: CaseSize | null; sub?: boolean }) {
  const cases = caseSize ?? t.caseSize;
  const size = t.grid ? sizeLabel({ wide: t.grid.cols, deep: t.grid.rows }, t.layers) : "Size not set";
  const caseText = cases ? `Cases ${caseSizeLabel(cases)}` : "Case size not set";
  const name = sub ? caseText : size;
  const Heading = sub ? "h4" : "h3";
  const unplaced = [...t.map.layers, ...Object.values(t.map.sides)].reduce((n, z) => n + z.unplaced, 0);
  const placed = t.photos - unplaced;
  const id = `type-${t.key}`;
  const flagged = t.review + t.fail;
  return (
    <article aria-labelledby={id} className="panel flex flex-col gap-4 p-4 sm:p-5">
      <header className="flex flex-wrap items-baseline gap-x-3">
        <Heading id={id} className={`${sub ? "text-xl" : "text-2xl"} font-semibold tracking-tight tabular-nums`}>
          {name}
        </Heading>
        {!sub && <p className="text-sm font-medium tabular-nums">{caseText}</p>}
        <p className="text-sm text-zinc-600 dark:text-zinc-400">
          {t.grid ? `${t.grid.cols} long, ${t.grid.rows} wide${t.layers ? `, ${plural(t.layers, "layer")} high` : ""} · ` : "Set it to see these on a model · "}
          average of {plural(t.pallets, "pallet")} in {plural(t.sessions, "session")}, {plural(t.photos, "photo")}
        </p>
      </header>
      <div className="grid gap-5 lg:grid-cols-[3fr_2fr] xl:grid-cols-[5fr_3fr_3fr]">
        <div className="min-w-0">
          {placed > 0 && t.map.layers.length > 0 ? (
            <Stack3D
              scene={hotspotScene(t.map, cases)}
              label={`Problem map of ${size} pallets, ${caseText.toLowerCase()}, from ${plural(placed, "layer or side photo")}. The positions are listed below the view.`}
              legend={LEGEND}
              hint="A percentage is the share of pallets with a problem at that case: one of two shows 50%. The band along the base is how that side's photos went. Tap a case for what was found."
            />
          ) : (
            <p className="text-sm text-zinc-600 dark:text-zinc-400">
              {t.grid
                ? "Nothing to draw yet: no photo shows its cases in this size. Their numbers still count here."
                : "Nothing to draw yet: no size is set, and no layer photo shows it. Their numbers still count here."}
            </p>
          )}
        </div>
        <div className="flex min-w-0 flex-col gap-5 text-sm">
          <dl className="grid grid-cols-3 gap-3">
            <Stat label="Flagged" value={pct(flagged, t.photos)} note={`${flagged} of ${t.photos}`} />
            <Stat label="Failed" value={t.fail} />
            <Stat label="To review" value={t.review} />
            <Stat label="Alignment" value={t.alignment} />
            <Stat label="Damage" value={t.damage} />
            <Stat label="Missing case" value={t.missing} />
          </dl>
          <div className="flex flex-col gap-1">
            <h4 className="font-medium">Most trouble at</h4>
            {t.worst.length ? (
              <ol className="flex flex-col gap-1">
                {t.worst.map((w) => (
                  <li key={w.place} className="flex justify-between gap-3">
                    <span>
                      {w.code && <span className="font-semibold tabular-nums">{w.code} </span>}
                      <span className="text-zinc-600 dark:text-zinc-400">{w.place}</span>
                    </span>
                    <span className="whitespace-nowrap tabular-nums">
                      {w.problems} of {w.checks}
                    </span>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="text-zinc-600 dark:text-zinc-400">{placed ? "No position has had a problem." : "Not known for these photos."}</p>
            )}
          </div>
        </div>
        <section
          aria-label={`${title}, ${name}`}
          className="flex min-w-0 flex-col gap-3 border-t border-hairline pt-4 lg:col-span-2 xl:col-span-1 xl:border-l xl:border-t-0 xl:pl-5 xl:pt-0"
        >
          <h4 className="text-sm font-medium">{title}</h4>
          {children}
        </section>
      </div>
      {placed > 0 && unplaced > 0 && (
        <p className="text-sm text-zinc-500">
          {plural(unplaced, "photo")} counted in the numbers but not on the model: saved before case positions were, or not showing the
          pallet&apos;s size (a row missing from the photo, or taken from its other side).
        </p>
      )}
    </article>
  );
}

function Stat({ label, value, note }: { label: string; value: string | number; note?: string }) {
  return (
    <div className="flex flex-col">
      <dt className="text-zinc-500">{label}</dt>
      <dd className="text-xl font-semibold tabular-nums">{value}</dd>
      {note && <dd className="text-xs text-zinc-500">{note} photos</dd>}
    </div>
  );
}

/** "7 checks · 2 failed · 1 to review" */
export function Counts({ checks, fail, review }: { checks: number; fail: number; review: number }) {
  return (
    <span className="basis-full tabular-nums text-zinc-600 dark:text-zinc-400">
      {plural(checks, "check")}
      {fail > 0 && (
        <>
          {" · "}
          <span className="font-semibold text-critical">{fail} failed</span>
        </>
      )}
      {review > 0 && ` · ${review} to review`}
      {checks > 0 && !fail && !review && " · all passed"}
    </span>
  );
}
