"use client";

/**
 * A picture on a check's page, framed on its cases and what was marked (FocusFrame). A tap opens the same
 * framed picture over the page, as large as the screen allows, so the code list and the marks stay where
 * they were; Esc, Close or a tap outside it closes it. The file as it was saved is one link away.
 */
import { useRef, useState } from "react";
import { FocusFrame } from "@/components/focus-frame";
import type { Focus } from "@/lib/checks/focus";

export function FramedPicture({ src, alt, focus, frameClass }: { src: string; alt: string; focus: Focus | null; frameClass: string }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [open, setOpen] = useState(false);
  /* eslint-disable-next-line @next/next/no-img-element */
  const picture = (cls: string) => <img src={src} alt={alt} className={cls} />;
  // The large view keeps the window's shape: as wide as fits both the screen's width and its height.
  const large = focus ? { width: `min(94vw, calc(84vh * ${focus.aspect}))` } : undefined;
  return (
    <>
      <button
        type="button"
        onClick={() => {
          setOpen(true);
          dialog.current?.showModal();
        }}
        aria-label={`Show larger: ${alt}`}
        className="block w-full cursor-zoom-in text-left"
      >
        <FocusFrame focus={focus} className={frameClass}>
          {picture}
        </FocusFrame>
      </button>
      <dialog
        ref={dialog}
        aria-label={alt}
        onClose={() => setOpen(false)}
        onClick={(e) => e.target === dialog.current && dialog.current.close()}
        className="m-auto max-h-none max-w-none bg-transparent p-0 outline-none backdrop:bg-black/85"
      >
        {open && (
          <div className="flex flex-col gap-2">
            <div style={large}>
              {focus ? (
                <FocusFrame focus={focus} className={frameClass}>
                  {picture}
                </FocusFrame>
              ) : (
                picture("block max-h-[84vh] max-w-[94vw] object-contain")
              )}
            </div>
            <div className="flex items-center justify-between gap-4 text-sm text-zinc-200">
              <a href={src} target="_blank" rel="noopener" className="underline">
                Open the original file
              </a>
              <button type="button" onClick={() => dialog.current?.close()} className="border border-zinc-500 px-3 py-1 hover:bg-zinc-800">
                Close
              </button>
            </div>
          </div>
        )}
      </dialog>
    </>
  );
}
