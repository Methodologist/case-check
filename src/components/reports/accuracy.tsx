import Link from "next/link";
import { PART_LABEL, share, type Accuracy, type Tally } from "@/lib/checks/confirm";
import type { Measure, ModelTests } from "@/lib/reports/accuracy";

const pct = (n: number | null) => (n === null ? "n/a" : `${n}%`);
const of = (m: Measure) => `${m.hit} of ${m.of}`;

/** A headline figure with what it is out of, so a percent of three answers never looks like one of three hundred. */
function Figure({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <div className="flex flex-col gap-0.5 border border-hairline p-3">
      <p className="text-xs text-zinc-500">{label}</p>
      <p className="text-2xl font-semibold proportional-nums">{value}</p>
      <p className="text-xs text-zinc-500">{detail}</p>
    </div>
  );
}

/** The four outcomes for one part: the figures, then the same counts as a table (what was flagged against what was true). */
function PartAccuracy({ name, t }: { name: string; t: Tally }) {
  const answered = t.caught + t.missed + t.falseAlarm + t.clearPass;
  const problems = t.caught + t.missed;
  const fine = t.falseAlarm + t.clearPass;
  const cell = "border border-hairline px-3 py-1.5 text-right tabular-nums";
  const head = "border border-hairline px-3 py-1.5 text-left font-normal text-zinc-500";
  return (
    <div className="flex flex-col gap-3">
      <h3 className="font-mono text-sm font-semibold uppercase tracking-[0.08em]">{name}</h3>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <Figure label="Right" value={pct(share(t.caught + t.clearPass, answered))} detail={`${t.caught + t.clearPass} of ${answered} answered`} />
        <Figure label="Real problems caught" value={pct(share(t.caught, problems))} detail={problems ? `${t.caught} of ${problems}; missed ${t.missed}` : "No real problems answered yet"} />
        <Figure label="False alarms" value={pct(share(t.falseAlarm, fine))} detail={fine ? `${t.falseAlarm} of ${fine} fine cases flagged` : "No fine cases answered yet"} />
      </div>
      <table className="w-full max-w-md border-collapse text-sm">
        <caption className="sr-only">{name}: what the check said against what was true</caption>
        <thead>
          <tr>
            <th className={head} scope="col">
              The check said
            </th>
            <th className={head} scope="col">
              Real problem
            </th>
            <th className={head} scope="col">
              Fine
            </th>
          </tr>
        </thead>
        <tbody>
          <tr>
            <th className={head} scope="row">
              Flagged
            </th>
            <td className={cell}>{t.caught}</td>
            <td className={cell}>{t.falseAlarm}</td>
          </tr>
          <tr>
            <th className={head} scope="row">
              Passed
            </th>
            <td className={cell}>{t.missed}</td>
            <td className={cell}>{t.clearPass}</td>
          </tr>
        </tbody>
      </table>
      {t.stale > 0 && (
        <p className="text-xs text-zinc-500">
          {t.stale} answer{t.stale === 1 ? "" : "s"} not counted: the check was re-checked after and its result changed.
        </p>
      )}
    </div>
  );
}

export function LineAccuracy({ a }: { a: Accuracy | null }) {
  if (!a) return <p className="text-sm text-critical">The answers couldn&apos;t be loaded.</p>;
  const left = a.totalChecks - a.confirmedChecks;
  return (
    <div className="flex flex-col gap-6">
      <p className="text-sm text-zinc-400">
        {a.confirmedChecks} of {a.totalChecks} saved check{a.totalChecks === 1 ? "" : "s"} answered.{" "}
        {left > 0 && (
          <Link href="/checks?todo=1" className="underline">
            Answer the other {left} →
          </Link>
        )}
      </p>
      {a.parts.length === 0 ? (
        <p className="text-sm text-zinc-500">
          No answers yet. Open a saved check, look at the photo, and say under &quot;Was this right?&quot; whether each part of its result was right.
        </p>
      ) : (
        a.parts.map((p) => <PartAccuracy key={p.part} name={PART_LABEL[p.part]} t={p.tally} />)
      )}
      {a.confirmedChecks > 0 && a.confirmedChecks < 30 && (
        <p className="text-xs text-zinc-500">With fewer than 30 answered checks, one more answer can move these figures a lot.</p>
      )}
    </div>
  );
}

export function TestAccuracy({ t }: { t: ModelTests }) {
  const d = t.damage;
  const row = "flex flex-wrap justify-between gap-x-4 border-b border-hairline py-1.5";
  return (
    <div className="grid gap-6 md:grid-cols-2">
      <div className="flex flex-col gap-2">
        <h3 className="font-mono text-sm font-semibold uppercase tracking-[0.08em]">Damage model</h3>
        <dl className="text-sm">
          {(
            [
              ["Damaged cases caught, public test photos", d.publicDamagedCaught],
              ["Intact cases flagged, public test photos", d.publicIntactFlagged],
              ["Intact cases flagged, our own held-back photos", d.ownIntactFlagged],
              ["Cases with real holes caught, our photos", d.realHolesCaught],
              ["Other cases in those photos flagged", d.realOthersFlagged],
            ] as const
          ).map(([label, m]) => (
            <div key={label} className={row}>
              <dt className="text-zinc-400">{label}</dt>
              <dd className="tabular-nums">
                {pct(share(m.hit, m.of))} <span className="text-zinc-500">({of(m)})</span>
              </dd>
            </div>
          ))}
        </dl>
        <p className="text-xs text-zinc-500">
          On photos held back from training, scored the way the camera page judges: flagged if the whole case or any quarter of it is over the
          review limit.
        </p>
      </div>
      <div className="flex flex-col gap-2">
        <h3 className="font-mono text-sm font-semibold uppercase tracking-[0.08em]">Case outline model</h3>
        <dl className="text-sm">
          {(
            [
              ["Real cases it found", t.outline.recall],
              ["Outlines that were real cases", t.outline.precision],
            ] as const
          ).map(([label, v]) => (
            <div key={label} className={row}>
              <dt className="text-zinc-400">{label}</dt>
              <dd className="tabular-nums">{(v * 100).toFixed(1)}%</dd>
            </div>
          ))}
        </dl>
        <p className="text-xs text-zinc-500">
          On photos of stacked cartons held back from training. The gap and placement checks are measured rules on top of these outlines, with no test
          set of their own: only your answers above measure them.
        </p>
      </div>
    </div>
  );
}
