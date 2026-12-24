/**
 * Which pallets and checks belong to a line. A line has no table of its own: it is the reusable
 * name its pallets share ("Line A" for "Line A-1222-0915"), so membership is worked out from labels.
 */
import { palletBase } from "../checks/pallets";
import type { LinePallet } from "../records/types";
import { sameLine } from "./profile";

export const onLine = (p: Pick<LinePallet, "label">, line: string) => sameLine(palletBase(p.label), line);

/** The ids of a line's pallets. */
export const palletIdsOnLine = (pallets: Pick<LinePallet, "id" | "label">[], line: string): Set<string> =>
  new Set(pallets.filter((p) => onLine(p, line)).map((p) => p.id));

/** The line names in use, from the pallets, newest first and each once, in the case first seen. */
export function lineNames(pallets: Pick<LinePallet, "label">[]): string[] {
  const seen = new Map<string, string>();
  for (const p of pallets) {
    const name = palletBase(p.label);
    const key = name.toLowerCase();
    if (!seen.has(key)) seen.set(key, name);
  }
  return [...seen.values()];
}
