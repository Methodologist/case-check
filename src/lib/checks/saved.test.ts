import { describe, expect, it } from "vitest";
import { deletableKeys, photoKeys, photoSpace, pictureUrl, pictureVersion, sameStep, type StepOf } from "./saved";

describe("photo folders per environment", () => {
  it("gives each named environment its own folder, and none to a local run", () => {
    expect(photoSpace("preview")).toBe("preview/");
    expect(photoSpace("production")).toBe("production/");
    expect(photoSpace(undefined)).toBe("");
    expect(photoSpace("")).toBe("");
    expect(photoSpace("../x")).toBe("");
  });
  it("saves a check's pictures inside the folder", () => {
    expect(photoKeys("abc", "preview/")).toEqual({ photo: "preview/checks/abc/photo.jpg", found: "preview/checks/abc/found.jpg" });
    expect(photoKeys("abc")).toEqual({ photo: "checks/abc/photo.jpg", found: "checks/abc/found.jpg" });
  });
  it("deletes only its own files, never shared ones or the other environment's", () => {
    const keys = ["checks/old/found.jpg", "preview/checks/a/found.jpg", "production/checks/b/found.jpg"];
    expect(deletableKeys(keys, "production/")).toEqual(["production/checks/b/found.jpg"]);
    expect(deletableKeys(keys, "preview/")).toEqual(["preview/checks/a/found.jpg"]);
    expect(deletableKeys(keys, "")).toEqual(keys);
  });
});

const ID = "8b67316f-eea8-48b6-86be-3bea7205157d";

describe("pictureUrl", () => {
  it("tags a picture with its version, which changes when it is stored again under a new key", () => {
    const a = pictureUrl(ID, "found", "checks/aaa/found.jpg");
    expect(a).toMatch(new RegExp(`^/api/checks/${ID}/found\\?v=[0-9a-z]+$`));
    expect(pictureUrl(ID, "found", "checks/aaa/found.jpg")).toBe(a);
    expect(pictureUrl(ID, "found", "checks/bbb/found.jpg")).not.toBe(a);
  });

  it("leaves a link without a key untagged", () => {
    expect(pictureUrl(ID, "photo")).toBe(`/api/checks/${ID}/photo`);
    expect(pictureUrl(ID, "found", null)).toBe(`/api/checks/${ID}/found`);
  });

  it("gives a short tag, not the key itself", () => {
    const v = pictureVersion(`checks/${ID}/found.jpg`);
    expect(v.length).toBeLessThanOrEqual(7);
    expect(v).not.toContain("checks");
  });
});

describe("sameStep", () => {
  const layer2: StepOf = { pallet_id: "p1", kind: "layer", layer: 2, side: null };
  const front: StepOf = { pallet_id: "p1", kind: "pallet", layer: null, side: "front" };

  it("matches a retake of the same layer or side of the same pallet", () => {
    expect(sameStep(layer2, { ...layer2 })).toBe(true);
    expect(sameStep(front, { ...front })).toBe(true);
  });

  it("refuses anything else, so a retake never removes another step's photo", () => {
    expect(sameStep(layer2, { ...layer2, layer: 3 })).toBe(false);
    expect(sameStep(layer2, { ...layer2, pallet_id: "p2" })).toBe(false);
    expect(sameStep(front, { ...front, side: "back" })).toBe(false);
    expect(sameStep(layer2, front)).toBe(false);
    expect(sameStep({ ...layer2, pallet_id: null }, { ...layer2, pallet_id: null })).toBe(false); // no pallet, no step
  });
});
