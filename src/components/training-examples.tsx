import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

interface Example {
  file: string;
  width: number;
  height: number;
  /** Each carton's outline as x,y pairs in 0..1 of the photo's size. */
  outlines: number[][];
}

interface Manifest {
  source: string;
  licence: string;
  url: string;
  items: Example[];
}

const DIR = "training-examples";

// Written by training/make_examples.py. A synchronous read keeps the page prerendered at build
// time; without the file (examples not exported yet) the section says so instead of breaking.
function readManifest(): Manifest | null {
  const file = path.join(process.cwd(), "public", DIR, "manifest.json");
  if (!existsSync(file)) return null;
  try {
    const m = JSON.parse(readFileSync(file, "utf8")) as Manifest;
    return Array.isArray(m.items) && m.items.length ? m : null;
  } catch {
    return null;
  }
}

function points(o: number[], w: number, h: number) {
  const out: string[] = [];
  for (let i = 0; i + 1 < o.length; i += 2) out.push(`${(o[i] * w).toFixed(1)},${(o[i + 1] * h).toFixed(1)}`);
  return out.join(" ");
}

/** A few training photos with the hand-drawn carton outlines the model learns from. */
export function TrainingExamples() {
  const m = readManifest();
  if (!m) {
    return (
      <p className="rounded-lg border border-dashed border-zinc-300 p-4 text-sm text-zinc-500 dark:border-zinc-700">
        Example training photos appear here once the dataset has been converted and the examples exported
        (training/make_examples.py).
      </p>
    );
  }
  return (
    <figure className="flex flex-col gap-3">
      <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {m.items.map((ex) => (
          <li key={ex.file} className="group overflow-hidden rounded-lg border border-zinc-200 dark:border-zinc-800">
            <svg
              viewBox={`0 0 ${ex.width} ${ex.height}`}
              className="block h-auto w-full"
              role="img"
              aria-label={`Warehouse training photo with ${ex.outlines.length} cartons outlined`}
            >
              <image href={`/${DIR}/${ex.file}`} width={ex.width} height={ex.height} />
              <g className="transition-opacity duration-200 group-hover:opacity-0">
                {ex.outlines.map((o, i) => (
                  <polygon
                    key={i}
                    points={points(o, ex.width, ex.height)}
                    className="fill-series-1/20 stroke-series-1"
                    strokeWidth={2}
                    strokeLinejoin="round"
                  />
                ))}
              </g>
            </svg>
            <p className="px-3 py-2 text-sm text-zinc-600 dark:text-zinc-400">
              <span className="font-medium tabular-nums text-foreground">{ex.outlines.length}</span> cartons
              outlined
            </p>
          </li>
        ))}
      </ul>
      <figcaption className="text-sm text-zinc-500">
        Blue outlines: the cartons a person traced in each photo, which is what the model learns to find. Hover a
        photo to see it plain. Photos from{" "}
        <a className="underline" href={m.url}>
          {m.source}
        </a>
        , {m.licence}; shown here for non-commercial use under the same licence.
      </figcaption>
    </figure>
  );
}
