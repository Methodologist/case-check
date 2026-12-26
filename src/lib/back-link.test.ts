import { describe, expect, it } from "vitest";
import { backFrom, withFrom } from "./back-link";

const id = "0e975e3c-47d2-41f2-9c8b-911a9ded0efa";

describe("backFrom", () => {
  it("goes back to the page the check was opened from", () => {
    expect(backFrom(`/pallets/${id}`)).toEqual({ href: `/pallets/${id}`, label: "Pallet" });
    expect(backFrom(`/pallets/session/${id}`)).toEqual({ href: `/pallets/session/${id}`, label: "Session" });
    expect(backFrom("/pallets?flow=build")).toEqual({ href: "/pallets?flow=build", label: "Pallets" });
    expect(backFrom("/checks")).toEqual({ href: "/checks", label: "Saved checks" });
  });

  it("never leads off the site, or anywhere it doesn't know", () => {
    for (const bad of ["https://example.com", "//example.com", "/\\example.com", "javascript:alert(1)", "/admin", `/pallets/${id}/x`, "/pallets?x=<b>", "/pallets?flow=a&b", undefined, ["/checks"], "/".padEnd(400, "a")]) {
      expect(backFrom(bad)).toBeNull();
    }
  });

  it("is passed along a link and read back the same", () => {
    const link = withFrom(`/checks/${id}`, "/pallets?flow=build");
    expect(link).toBe(`/checks/${id}?from=%2Fpallets%3Fflow%3Dbuild`);
    expect(backFrom(new URL(link, "https://x.test").searchParams.get("from"))?.href).toBe("/pallets?flow=build");
  });
});

describe("backFrom in the demo", () => {
  it("goes back to the demo's own pages", () => {
    const id = "0b9fdd52-2764-4d0c-870b-41a0e4a1f2c3";
    expect(backFrom(`/demo/pallets/${id}`)).toEqual({ href: `/demo/pallets/${id}`, label: "Pallet" });
    expect(backFrom(`/demo/pallets/session/${id}`)).toEqual({ href: `/demo/pallets/session/${id}`, label: "Session" });
    expect(backFrom("/demo")).toEqual({ href: "/demo", label: "Pallets" });
    expect(backFrom("/demo/settings")).toBeNull();
  });
});
