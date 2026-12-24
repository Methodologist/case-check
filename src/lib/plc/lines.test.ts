import { describe, expect, it } from "vitest";
import { lineNames, onLine, palletIdsOnLine } from "./lines";

const pallets = [
  { id: "1", label: "Line A-1222-0915" },
  { id: "2", label: "line a-1222-0940" },
  { id: "3", label: "Line B-1222-0950" },
  { id: "4", label: "Line A" },
  { id: "5", label: "Line AB-1222-1000" },
];

describe("a line's pallets", () => {
  it("share its name, whatever the session stamp or case", () => {
    expect([...palletIdsOnLine(pallets, "Line A")]).toEqual(["1", "2", "4"]);
    expect(onLine({ label: "Line AB-1222-1000" }, "Line A")).toBe(false);
  });

  it("are listed once per line, as first seen", () => {
    expect(lineNames(pallets)).toEqual(["Line A", "Line B", "Line AB"]);
  });
});
