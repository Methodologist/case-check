import Link from "next/link";

const REPO = "https://github.com/Methodologist/case-check";
const FIRST_PROJECT = "https://github.com/Methodologist/casting-defect-inspection";

// Only what runs on real photos is "built"; the rest is honest about being planned.
const STAGES: { title: string; built: string[]; planned: string[] }[] = [
  { title: "Each case", built: ["Damage score, with a heatmap", "Barcodes and QR codes read", "Size in mm from a printed marker", "Photo sharpness"], planned: ["Tape on the seam"] },
  { title: "Each layer, from above", built: ["Case in its planned slot", "Shift, turn and overhang in mm", "Missing cases"], planned: [] },
  { title: "Pallet sides", built: ["Gaps between case fronts", "Turned cases", "Tilt against neighbours", "Damage"], planned: ["Labels facing out"] },
];

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-12 px-4 py-16">
      <header className="flex max-w-3xl flex-col gap-5">
        <p className="eyebrow">Prototype · palletizing and depalletizing</p>
        <h1 className="bg-gradient-to-r from-white via-white to-zinc-400 bg-clip-text text-4xl font-semibold tracking-tight text-transparent sm:text-6xl">
          Catch crushed and shifted cases before they&apos;re buried in a pallet.
        </h1>
        <p className="text-lg leading-8 text-zinc-300">
          A phone camera checks each case, each layer and each side. Trained models find the cases and score damage; fixed rules
          measure placement in millimetres. Every result is kept with its photo.
        </p>
        <div className="flex flex-wrap gap-3">
          <Link href="/capture" className="bg-white px-5 py-2.5 font-medium text-zinc-950 hover:bg-zinc-200 font-mono text-xs uppercase tracking-[0.12em]">
            Open the camera
          </Link>
          <Link href="/demo" className="border border-hairline bg-surface/60 px-5 py-2.5 text-zinc-100 hover:bg-white/5 font-mono text-xs uppercase tracking-[0.12em]">
            See the demo
          </Link>
          <Link href="/how-it-works" className="border border-hairline bg-surface/60 px-5 py-2.5 text-zinc-100 hover:bg-white/5 font-mono text-xs uppercase tracking-[0.12em]">
            How it works
          </Link>
        </div>
      </header>

      <section aria-label="What it checks" className="grid gap-4 md:grid-cols-3">
        {STAGES.map((s) => (
          <div key={s.title} className="panel flex flex-col gap-4 p-6">
            <h2 className="text-lg font-semibold">{s.title}</h2>
            <ul className="flex flex-col gap-2 text-sm">
              {s.built.map((b) => (
                <li key={b} className="flex items-start gap-2 text-zinc-200">
                  <span aria-hidden className="mt-1.5 size-1.5 shrink-0 bg-good" />
                  {b}
                </li>
              ))}
              {s.planned.map((p) => (
                <li key={p} className="flex items-start gap-2 text-muted">
                  <span aria-hidden className="mt-1.5 size-1.5 shrink-0 border border-zinc-500" />
                  {p} <span className="eyebrow ml-auto shrink-0 !text-[10px]">planned</span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </section>

      <p className="text-sm text-muted">
        One 2D photo at a time: a second pair of eyes, not a replacement for line equipment. Code:{" "}
        <a className="text-zinc-200 underline underline-offset-4" href={REPO}>
          github.com/Methodologist/case-check
        </a>
        , following{" "}
        <a className="text-zinc-200 underline underline-offset-4" href={FIRST_PROJECT}>
          casting-defect-inspection
        </a>
        .
      </p>
    </main>
  );
}
