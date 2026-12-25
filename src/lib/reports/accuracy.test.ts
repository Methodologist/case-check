import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { MODEL_TESTS } from "./accuracy";

const models = join(process.cwd(), "data", "models");
const read = (name: string) => JSON.parse(readFileSync(join(models, `${name}.json`), "utf8"));
const have = (name: string) => existsSync(join(models, `${name}.json`));

describe("model test figures on Reports", () => {
  const d = MODEL_TESTS.damage;
  it.runIf(have(d.model))("match the damage model's own record", () => {
    const after = read(d.model).after;
    const pub = after.publicTest_withQuarters;
    expect(d.publicDamagedCaught).toEqual({ hit: pub.damaged - pub.missed, of: pub.damaged });
    expect(d.publicIntactFlagged).toEqual({ hit: pub.intactFlagged, of: pub.intact });
    expect(d.ownIntactFlagged).toEqual({ hit: after.ownHeldIntact.flagged_withQuarters, of: after.ownHeldIntact.cases });
    expect(d.realHolesCaught).toEqual({ hit: after.realHoles.caught_withQuarters, of: after.realHoles.holedCases });
    expect(d.realOthersFlagged).toEqual({ hit: after.realHoles.otherFlagged_withQuarters, of: after.realHoles.otherCases });
  });

  const o = MODEL_TESTS.outline;
  it.runIf(have(o.model))("match the case outline model's own record", () => {
    const m = read(o.model).mask;
    expect(o).toMatchObject({ recall: m.recall, precision: m.precision, mAP50: m.mAP50 });
  });

  it("are shares that make sense", () => {
    for (const v of Object.values(d)) if (typeof v === "object") expect(v.hit).toBeLessThanOrEqual(v.of);
  });
});
