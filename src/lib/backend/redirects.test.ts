import { describe, expect, it } from "vitest";
import { safeNext, siteOrigin } from "./redirects";

describe("safeNext", () => {
  it("keeps paths on this site", () => {
    expect(safeNext("/checks")).toBe("/checks");
    expect(safeNext("/checks/abc?x=1#top")).toBe("/checks/abc?x=1#top");
    expect(safeNext("/")).toBe("/");
  });

  it("refuses other sites, however they are written", () => {
    for (const v of [
      "https://evil.example/",
      "//evil.example",
      "/\\evil.example",
      "/\t/evil.example",
      "/\n/evil.example",
      "/\r\n/evil.example",
      "\t//evil.example",
      "/\u0000/evil.example",
      "evil.example",
      "javascript:alert(1)",
      "",
    ]) {
      expect(safeNext(v), JSON.stringify(v)).toBeNull();
    }
  });

  it("refuses anything that isn't a string", () => {
    expect(safeNext(null)).toBeNull();
    expect(safeNext(undefined)).toBeNull();
    expect(safeNext(42)).toBeNull();
  });
});

describe("siteOrigin", () => {
  it("uses the configured address, not the request's host", () => {
    expect(siteOrigin({ AMPLIFY_APP_URL: "https://app.example/" }, "evil.example")).toBe("https://app.example");
    expect(siteOrigin({ SITE_URL: "https://preview.example" }, "evil.example")).toBe("https://preview.example");
  });

  it("prefers Amplify's own address over the hand-set one", () => {
    expect(siteOrigin({ AMPLIFY_APP_URL: "https://a.example", SITE_URL: "https://b.example" }, null)).toBe(
      "https://a.example",
    );
  });

  it("ignores a configured address that isn't https or isn't a URL", () => {
    expect(siteOrigin({ SITE_URL: "http://plain.example" }, "evil.example")).toBeNull();
    expect(siteOrigin({ SITE_URL: "not a url" }, null)).toBeNull();
  });

  it("trusts the request's host only for a dev server on this machine", () => {
    expect(siteOrigin({}, "localhost:3000")).toBe("http://localhost:3000");
    expect(siteOrigin({}, "127.0.0.1:3000")).toBe("http://127.0.0.1:3000");
    expect(siteOrigin({}, "evil.example")).toBeNull();
    expect(siteOrigin({}, "localhost.evil.example")).toBeNull();
    expect(siteOrigin({}, "evil.example, localhost")).toBeNull();
    expect(siteOrigin({}, null)).toBeNull();
  });
});
