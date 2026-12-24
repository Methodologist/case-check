import type { CSSProperties, ReactNode } from "react";
import type { Focus } from "@/lib/checks/focus";

const pct = (v: number) => `${v * 100}%`;

/**
 * Shows only the `focus` window of a picture (the cases and what was marked on them), by sizing
 * and moving the picture inside a frame of the window's shape: the file itself is never changed.
 * `children` gets the class its img or canvas must wear. Without a focus the picture shows whole.
 * `square`: a square frame with the window fitted inside it, for grids of cards.
 */
export function FocusFrame({
  focus,
  square = false,
  className = "",
  children,
}: {
  focus: Focus | null;
  square?: boolean;
  className?: string;
  children: (pictureClass: string) => ReactNode;
}) {
  if (!focus) {
    return square ? (
      <div className={`flex aspect-square w-full items-center justify-center overflow-hidden ${className}`}>
        {children("max-h-full max-w-full object-contain")}
      </div>
    ) : (
      <div className={className}>{children("block h-auto w-full")}</div>
    );
  }
  const shape: CSSProperties = { aspectRatio: String(focus.aspect) };
  if (square) Object.assign(shape, focus.aspect >= 1 ? { width: "100%" } : { height: "100%" });
  const window = (
    <div className={square ? "relative overflow-hidden" : `relative w-full overflow-hidden ${className}`} style={shape}>
      <div
        className="absolute"
        style={{ left: pct(-focus.x / focus.w), top: pct(-focus.y / focus.h), width: pct(1 / focus.w), height: pct(1 / focus.h) }}
      >
        {children("block size-full max-w-none")}
      </div>
    </div>
  );
  return square ? <div className={`flex aspect-square w-full items-center justify-center overflow-hidden ${className}`}>{window}</div> : window;
}
