"use client";

/**
 * Length, width and height of a case in millimetres: three number boxes, shared by the new-pallet form and the case
 * size editor. Decimals can be typed; typedCaseSize rounds them to whole millimetres.
 */
import { CASE_MM } from "@/lib/checks/pallets";

export interface CaseSizeText {
  length: string;
  width: string;
  height: string;
}

export const EMPTY_CASE_SIZE: CaseSizeText = { length: "", width: "", height: "" };

const SIDES = [
  ["length", "Length"],
  ["width", "Width"],
  ["height", "Height"],
] as const;

export function CaseSizeFields({
  value,
  onChange,
  autoFocus = false,
  className,
  label = "Case",
}: {
  value: CaseSizeText;
  onChange: (v: CaseSizeText) => void;
  autoFocus?: boolean;
  className: string;
  /** Read out before each box ("Case length in millimetres"). */
  label?: string;
}) {
  return (
    <>
      {SIDES.map(([key, text], i) => (
        <label key={key} className="flex items-center gap-1">
          {text}
          <input
            type="number"
            inputMode="decimal"
            aria-label={`${label} ${text.toLowerCase()} in millimetres`}
            min={CASE_MM.min}
            max={CASE_MM.max}
            step="any"
            required
            autoFocus={autoFocus && i === 0}
            value={value[key]}
            onChange={(e) => onChange({ ...value, [key]: e.target.value })}
            className={className}
          />
          mm
        </label>
      ))}
    </>
  );
}
