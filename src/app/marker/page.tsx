import type { Metadata } from "next";
import { DEFAULT_MARKER_MM, MARKER_BITS, MARKER_DICTIONARY } from "@/lib/vision/markers";

export const metadata: Metadata = { title: "Markers to print" };

/** One ArUco marker as an SVG drawn at its real printed size, with a white margin around it. */
function Marker({ id, sizeMm }: { id: number; sizeMm: number }) {
  const bits = MARKER_BITS[id];
  const cell = sizeMm / bits.length;
  const margin = cell; // a white border one cell wide keeps the black edge detectable
  const total = sizeMm + margin * 2;
  return (
    <figure className="flex flex-col items-center gap-1 break-inside-avoid">
      <svg width={`${total}mm`} height={`${total}mm`} viewBox={`0 0 ${total} ${total}`} role="img" aria-label={`Marker ${id}`}>
        <rect width={total} height={total} fill="#fff" />
        {bits.flatMap((row, y) =>
          [...row].map((b, x) =>
            b === "1" ? <rect key={`${x}-${y}`} x={margin + x * cell} y={margin + y * cell} width={cell + 0.01} height={cell + 0.01} fill="#000" /> : null,
          ),
        )}
      </svg>
      <figcaption className="text-xs text-zinc-600">
        Marker {id} · {sizeMm} mm
      </figcaption>
    </figure>
  );
}

export default function MarkerPage() {
  return (
    <main className="mx-auto flex w-full max-w-3xl flex-1 flex-col gap-6 px-4 py-8 print:max-w-none print:p-0">
      <header className="flex flex-col gap-2 print:hidden">
        <h1 className="text-2xl font-semibold tracking-tight">Markers to print</h1>
        <p className="text-zinc-600 dark:text-zinc-400">
          The app measures in millimetres by finding one of these squares in the photo: it knows how big the black square
          really is, so it can work out how many millimetres each pixel covers.
        </p>
        <ul className="list-disc pl-5 text-sm text-zinc-600 dark:text-zinc-400">
          <li>
            Print this page at <strong>100% / Actual size</strong> (not &ldquo;fit to page&rdquo;), on plain white paper.
          </li>
          <li>
            Check the 100 mm line with a ruler, and measure the black square of marker 0. If it isn&apos;t {DEFAULT_MARKER_MM} mm,
            enter the size you measured on the camera page.
          </li>
          <li>
            <strong>One case:</strong> lay marker 0 flat on the case top. <strong>A layer:</strong> put markers 0-3 at the four
            corners of the layer.
          </li>
          <li>Keep them flat and uncreased; a bent marker measures wrong.</li>
        </ul>
      </header>

      <div className="flex flex-col gap-1">
        <svg width="100mm" height="6mm" viewBox="0 0 100 6" role="img" aria-label="100 millimetre check line">
          <rect x="0" y="2" width="100" height="1" fill="#000" />
          <rect x="0" y="0" width="0.6" height="6" fill="#000" />
          <rect x="99.4" y="0" width="0.6" height="6" fill="#000" />
        </svg>
        <span className="text-xs text-zinc-600">This line should measure exactly 100 mm.</span>
      </div>

      <div className="grid grid-cols-2 justify-items-center gap-8 bg-white p-4">
        {[0, 1, 2, 3].map((id) => (
          <Marker key={id} id={id} sizeMm={DEFAULT_MARKER_MM} />
        ))}
      </div>
      <p className="text-xs text-zinc-500">
        ArUco dictionary {MARKER_DICTIONARY} (OpenCV), markers 0-3.
      </p>
    </main>
  );
}
