import { describe, expect, it } from "vitest";
import { DEFAULT_PROFILE as P } from "./profile";
import { actionFor, beat, newResult, type PlcJob, type PlcSim, startSim, STEP_MS, tick, WATCHDOG_MS } from "./handshake";

const job = (over: Partial<PlcJob> = {}): PlcJob => ({ checkId: "c1", kind: "case", signal: "REJECT", layer: null, ...over });

/** Runs the clock forward in small steps, beating every second as a live camera does. */
function run(s: PlcSim, from: number, ms: number, alive = true): PlcSim {
  for (let t = from + 50; t <= from + ms; t += 50) {
    if (alive && t % 1000 === 0) s = beat(s, t, P);
    s = tick(s, t, P);
  }
  return s;
}

describe("the handshake", () => {
  it("goes trigger, busy, done with the result, ack, then back to ready", () => {
    let s = newResult(startSim(0), job(), 0, P);
    expect(s.phase).toBe("trigger");
    expect(s.tags).toMatchObject({ trigger: true, busy: false, done: false, result: 0 });

    s = tick(s, STEP_MS, P);
    expect(s.phase).toBe("busy");
    expect(s.tags.busy).toBe(true);

    s = tick(s, 2 * STEP_MS, P);
    expect(s.phase).toBe("done");
    expect(s.tags).toMatchObject({ busy: false, done: true, result: 3 });

    s = tick(s, 3 * STEP_MS, P);
    expect(s.phase).toBe("ack");
    expect(s.tags.ack).toBe(true);
    expect(s.last?.action).toBe("reject-gate");

    s = tick(s, 4 * STEP_MS, P);
    expect(s.phase).toBe("idle");
    expect(s.tags).toMatchObject({ trigger: false, done: false, ack: false, result: 3 });
  });

  it("waits a step between moves, so it can be followed", () => {
    const s = newResult(startSim(0), job(), 0, P);
    expect(tick(s, STEP_MS - 1, P).phase).toBe("trigger");
  });

  it("writes the code the profile gives each verdict", () => {
    const p = { ...P, codes: { PASS: 10, HOLD: 20, REJECT: 30 } };
    let s = newResult(startSim(0), job({ signal: "HOLD" }), 0, p);
    s = tick(tick(s, STEP_MS, p), 2 * STEP_MS, p);
    expect(s.tags.result).toBe(20);
  });

  it("logs each step with the profile's tag names, newest first", () => {
    const s = run(newResult(startSim(0), job(), 0, P), 0, 5 * STEP_MS);
    expect(s.log[0].text).toMatch(/CaseCheck_Trigger = 0/);
    expect(s.log.at(-1)?.text).toBe("Case in position: CaseCheck_Trigger = 1");
    expect(s.log.some((e) => e.who === "Camera" && /CaseCheck_Result = 3 \(REJECT\)/.test(e.text))).toBe(true);
  });

  it("keeps only the newest result that arrives mid-handshake, and runs it next", () => {
    let s = newResult(startSim(0), job({ checkId: "a" }), 0, P);
    s = newResult(s, job({ checkId: "b" }), 10, P);
    s = newResult(s, job({ checkId: "c", signal: "PASS" }), 20, P);
    expect(s.job?.checkId).toBe("a");
    s = run(s, 0, 4 * STEP_MS);
    expect(s.job?.checkId).toBe("c");
    expect(s.phase).toBe("trigger");
    s = run(s, 4 * STEP_MS, 5 * STEP_MS);
    expect(s.last?.job.checkId).toBe("c");
    expect(s.last?.action).toBe("carry-on");
  });
});

describe("what the PLC does with a result", () => {
  it("rejects a case, but holds a layer or pallet, which can't be taken back", () => {
    expect(actionFor("case", "REJECT")).toBe("reject-gate");
    expect(actionFor("layer", "REJECT")).toBe("hold-cell");
    expect(actionFor("pallet", "REJECT")).toBe("hold-pallet");
    expect(actionFor("layer", "HOLD")).toBe("hold");
    expect(actionFor("pallet", "PASS")).toBe("carry-on");
  });
});

describe("the heartbeat watchdog", () => {
  it("stays quiet while the camera beats", () => {
    expect(run(startSim(0), 0, 3 * WATCHDOG_MS).phase).toBe("idle");
  });

  it("faults and drops the handshake when the heartbeat stops, and refuses results until it is back", () => {
    let s = newResult(startSim(0), job(), 0, P);
    s = run(s, 0, WATCHDOG_MS + 100, false);
    expect(s.phase).toBe("fault");
    expect(s.job).toBeNull();
    expect(s.tags).toMatchObject({ trigger: false, busy: false, done: false, ack: false });
    expect(s.fault).toMatch(/CaseCheck_Heartbeat/);

    s = newResult(s, job({ checkId: "late" }), WATCHDOG_MS + 200, P);
    expect(s.phase).toBe("fault");
    expect(s.job).toBeNull();

    s = beat(s, WATCHDOG_MS + 300, P);
    expect(s.phase).toBe("idle");
    expect(s.fault).toBeNull();
  });

  it("counts like a DINT, wrapping back to 0", () => {
    const s = { ...startSim(0), tags: { ...startSim(0).tags, heartbeat: 2_147_483_647 } };
    expect(beat(s, 1, P).tags.heartbeat).toBe(0);
  });
});
