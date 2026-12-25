"use client";

/**
 * A step of the pallet's verification list that shows a green border while Re-check is checking its photo, so it can
 * be followed down the list. Re-check (recheck-button.tsx) says which photo it is on with RECHECK_EVENT.
 */
import { useEffect, useState, type ReactNode } from "react";

/** Sent on window by Re-check: detail is the id of the check whose photo it is on, or null when it stops. */
export const RECHECK_EVENT = "case-check:recheck-photo";

export function announceRecheck(checkId: string | null) {
  window.dispatchEvent(new CustomEvent<string | null>(RECHECK_EVENT, { detail: checkId }));
}

export function RecheckMark({ checkId, children }: { checkId: string; children: ReactNode }) {
  const [on, setOn] = useState(false);
  useEffect(() => {
    const seen = (e: Event) => setOn((e as CustomEvent<string | null>).detail === checkId);
    window.addEventListener(RECHECK_EVENT, seen);
    return () => window.removeEventListener(RECHECK_EVENT, seen);
  }, [checkId]);
  // Always bordered, clear when not being checked, so nothing moves when it turns green.
  return (
    <li className={`-mx-1.5 flex items-center gap-2 border-2 px-1.5 py-0.5 transition-colors ${on ? "border-good" : "border-transparent"}`}>
      {children}
      {on && <span className="sr-only">(being checked)</span>}
    </li>
  );
}
