import Link from "next/link";

const REPO ="https://github.com/Methodologist/case-check";
const FIRST_PROJECT = "https://github.com/Methodologist/casting-defect-inspection";

const checks = [
  ["Each case", "Tape, bulge, size, label and damage, checked before stacking."],
  ["Each layer", "Every case in its planned slot, with no gaps or overhang."],
  ["The finished pallet", "Labels facing out, no lean, no shifted layer."],
];

export default function Home() {
  return (
    <main className="mx-auto flex w-full max-w-2xl flex-1 flex-col gap-8 px-4 py-16">
      <header className="flex flex-col gap-3">
        <p className="text-sm font-medium uppercase tracking-wide text-zinc-500">Prototype, under construction</p>
        <h1 className="text-3xl font-semibold tracking-tight">Case check</h1>
        <p className="text-lg leading-8 text-zinc-600 dark:text-zinc-400">
          A phone camera checks shipping cases before and after they are stacked on a pallet, and saves every
          result with its photo.
        </p>
      </header>

      <div className="flex flex-wrap gap-3">
        <Link href="/capture" className="rounded-md bg-foreground px-4 py-2 font-medium text-background">
          Open the camera
        </Link>
        <Link href="/results" className="rounded-md border border-zinc-300 px-4 py-2 dark:border-zinc-700">
          See line data
        </Link>
        <Link href="/pallets" className="rounded-md border border-zinc-300 px-4 py-2 dark:border-zinc-700">
          Pallet maps
        </Link>
        <Link href="/how-it-works" className="rounded-md border border-zinc-300 px-4 py-2 dark:border-zinc-700">
          How it works
        </Link>
      </div>

      <ol className="flex flex-col gap-4">
        {checks.map(([title, text], i) => (
          <li key={title} className="rounded-lg border border-zinc-200 p-4 dark:border-zinc-800">
            <p className="font-medium">
              {i + 1}. {title}
            </p>
            <p className="text-zinc-600 dark:text-zinc-400">{text}</p>
          </li>
        ))}
      </ol>

      <p className="text-zinc-600 dark:text-zinc-400">
        Code and progress: <a className="underline" href={REPO}>github.com/Methodologist/case-check</a>. It
        follows on from <a className="underline" href={FIRST_PROJECT}>casting-defect-inspection</a>.
      </p>
    </main>
  );
}
