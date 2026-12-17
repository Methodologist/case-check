/**
 * Pallets that saved checks belong to: what the camera page sends to make one, and its default
 * label. A pallet is either built (cases stacked onto it) or broken down (an incoming pallet picked
 * apart); the same three checks serve both, in the opposite order.
 */
import { z } from "zod";
import { FLOWS, type Flow } from "@/lib/records/types";

export const newPalletInput = z.object({
  label: z.string().trim().min(1).max(60),
  flow: z.enum(FLOWS),
  layersPlanned: z.number().int().min(1).max(50).nullable().default(null),
  patternId: z.string().max(60).nullable().default(null),
  notes: z.string().max(500).nullable().default(null),
});

export type NewPallet = z.infer<typeof newPalletInput>;

export const palletUpdate = z.object({ closed: z.boolean() });

/** A label to start from: OUT for pallets being built, IN for incoming ones, then the local time. */
export function defaultLabel(flow: Flow, at = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${flow === "build" ? "OUT" : "IN"}-${p(at.getMonth() + 1)}${p(at.getDate())}-${p(at.getHours())}${p(at.getMinutes())}`;
}

export const FLOW_LABEL: Record<Flow, string> = { build: "Building", breakdown: "Breaking down" };
