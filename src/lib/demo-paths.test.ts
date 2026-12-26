import { describe, expect, it } from "vitest";
import { demoHref, isDemoPath, linkFor } from "./demo-paths";

const ID = "0b9fdd52-2764-4d0c-870b-41a0e4a1f2c3";

describe("demo links", () => {
  it("moves the pallet, session and check pages under /demo", () => {
    expect(demoHref("/pallets")).toBe("/demo");
    expect(demoHref("/pallets?flow=build")).toBe("/demo?flow=build");
    expect(demoHref(`/pallets/${ID}`)).toBe(`/demo/pallets/${ID}`);
    expect(demoHref(`/pallets/session/${ID}`)).toBe(`/demo/pallets/session/${ID}`);
    expect(demoHref(`/checks/${ID}?from=%2Fdemo`)).toBe(`/demo/checks/${ID}?from=%2Fdemo`);
  });

  it("serves the pictures through the demo's own route", () => {
    expect(demoHref(`/api/checks/${ID}/photo`)).toBe(`/api/demo/checks/${ID}/photo`);
    expect(demoHref(`/api/checks/${ID}/found?v=abc`)).toBe(`/api/demo/checks/${ID}/found?v=abc`);
  });

  it("leaves pages the demo doesn't have alone", () => {
    expect(demoHref("/capture")).toBe("/capture");
    expect(demoHref("/how-it-works")).toBe("/how-it-works");
    expect(demoHref("/checks")).toBe("/checks");
  });

  it("knows a demo page, and changes nothing for the owner", () => {
    expect(isDemoPath("/demo")).toBe(true);
    expect(isDemoPath(`/demo/pallets/${ID}`)).toBe(true);
    expect(isDemoPath("/demonstration")).toBe(false);
    expect(isDemoPath("/pallets")).toBe(false);
    expect(linkFor(false)(`/pallets/${ID}`)).toBe(`/pallets/${ID}`);
    expect(linkFor(true)(`/pallets/${ID}`)).toBe(`/demo/pallets/${ID}`);
  });
});
