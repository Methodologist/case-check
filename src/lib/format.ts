import type { CheckKind } from "./results/types";

export const KIND_LABEL: Record<CheckKind, string> = {
  case: "Case",
  layer: "Layer",
  pallet: "Pallet",
};

export function percent(x: number | null, digits = 1): string {
  return x === null ? "–" : `${(x * 100).toFixed(digits)}%`;
}

export function compact(n: number): string {
  return new Intl.NumberFormat("en-US", { notation: "compact", maximumFractionDigits: 1 }).format(n);
}
