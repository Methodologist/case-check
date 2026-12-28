import { codeLetter, codesHeadline, formatLabel, groupCodes, type SeenCode } from "@/lib/checks/codes";

const listOf = (names: readonly string[]) => (names.length === 1 ? names[0] : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`);

/**
 * The barcodes and QR codes read off a photo (or a pallet's photos), grouped by what they say, the most
 * common first: when one differs it shows as its own row, marked. The letters match the tags on the "What it
 * found" picture. Labels seen but not readable, and cases with no code, follow. A list only; no verdict.
 */
export function CodeList({
  codes,
  title = "Barcodes and QR codes",
  note,
  compact = false,
  unread = [],
  missing = [],
}: {
  /** null: not read (saved before codes were read, or the reader failed). */
  codes: readonly SeenCode[] | null;
  title?: string;
  /** Said under the list (why codes weren't read, photos not read yet...). */
  note?: string | null;
  /** Without the panel frame, for inside another panel. */
  compact?: boolean;
  /** Where a label was seen but couldn't be read (case names, or "not on a case"). */
  unread?: readonly string[];
  /** Cases with no code where other cases have one. */
  missing?: readonly string[];
}) {
  const groups = codes ? groupCodes(codes) : [];
  const differ = groups.length > 1;
  // With no code read the cases are taken as unlabelled, so there are no unreadable labels to count.
  const shown = codes ? codesHeadline(groups) : "Not read on this photo.";
  return (
    <section aria-label={title} className={compact ? "flex flex-col gap-2" : "panel flex flex-col gap-3 p-4"}>
      <header className="flex flex-col gap-1">
        {!compact && <p className="eyebrow">Labels</p>}
        <h2 className={compact ? "text-sm font-semibold" : "text-lg font-semibold"}>{title}</h2>
        <p className={`text-sm ${differ ? "text-amber-500" : "text-zinc-400"}`}>{shown}</p>
      </header>
      {groups.length > 0 && (
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="text-xs uppercase tracking-wide text-zinc-500">
              <tr>
                <th scope="col" className="py-1 pr-2 font-medium">
                  <span className="sr-only">Letter on the picture</span>
                </th>
                <th scope="col" className="py-1 pr-3 font-medium">
                  Code
                </th>
                <th scope="col" className="py-1 pr-3 font-medium">
                  Type
                </th>
                <th scope="col" className="py-1 pr-3 font-medium">
                  On cases
                </th>
                <th scope="col" className="py-1 text-right font-medium">
                  Read
                </th>
              </tr>
            </thead>
            <tbody>
              {groups.map((g, i) => (
                <tr key={g.text} className={`border-t border-hairline align-top ${differ && i > 0 ? "text-amber-400" : ""}`}>
                  <td className="py-1.5 pr-2">
                    <span className={`inline-block min-w-5 px-1 text-center text-xs font-semibold text-black ${differ && i > 0 ? "bg-amber-500" : "bg-emerald-500"}`}>
                      {codeLetter(i)}
                    </span>
                  </td>
                  <td className="py-1.5 pr-3 font-mono break-all sm:break-normal sm:whitespace-nowrap">
                    {g.text || <span className="text-zinc-500">(empty)</span>}
                    {differ && i > 0 && (
                      <span className="ml-2 inline-block border border-amber-500/60 px-1 text-[0.6875rem] whitespace-nowrap uppercase tracking-wide">Differs</span>
                    )}
                  </td>
                  <td className="py-1.5 pr-3 whitespace-nowrap">{g.formats.map(formatLabel).join(", ")}</td>
                  <td className="py-1.5 pr-3">
                    {/* Each name kept whole: a line may break between cases, never inside "2-1". */}
                    {g.cases.map((c, k) => (
                      <span key={c}>
                        {k > 0 && ", "}
                        <span className="whitespace-nowrap">{c}</span>
                      </span>
                    ))}
                    {g.offCase > 0 && <span className="text-zinc-500">{g.cases.length ? ", " : ""}{g.offCase} not on a case</span>}
                  </td>
                  <td className="py-1.5 text-right tabular-nums">{g.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {unread.length > 0 && (
        <p className="text-sm text-yellow-400">
          <span aria-hidden>? </span>A label was seen but couldn&apos;t be read on {listOf(unread)}: move closer or avoid glare.
        </p>
      )}
      {missing.length > 0 && (
        <p className="text-sm text-yellow-400">
          <span aria-hidden>– </span>No code on {listOf(missing)}, where other cases have one.
        </p>
      )}
      {note && <p className="text-sm text-zinc-500">{note}</p>}
    </section>
  );
}
