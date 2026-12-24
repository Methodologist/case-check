/**
 * A simulated PLC running the trigger / result handshake with the camera, step by step, the way a
 * vision system and an Allen-Bradley controller agree on it:
 *
 *   1. PLC:    Trigger = 1          something is in position
 *   2. Camera: Busy = 1             checking
 *   3. Camera: Result = code, Done = 1, Busy = 0
 *   4. PLC:    reads Result, acts on it (reject gate, hold), Ack = 1
 *   5. Camera: sees Ack, Done = 0;  PLC: Trigger = 0, Ack = 0, ready for the next
 *
 * The camera also counts a heartbeat up every second. If it stops changing for WATCHDOG_MS the PLC
 * faults and holds the line until it moves again: a camera that has gone quiet must never let
 * product through unchecked.
 *
 * In a real cell the PLC's Trigger starts the photo. Here a saved photo starts the sequence, so the
 * whole exchange can be watched. Pure: every function returns a new state, so it is tested without
 * timers or a browser.
 */
import type { CheckKind } from "../results/types";
import type { PlcProfile, ResultSignal } from "./profile";

export type Phase = "idle" | "trigger" | "busy" | "done" | "ack" | "fault";

export interface PlcTags {
  trigger: boolean;
  busy: boolean;
  done: boolean;
  result: number;
  ack: boolean;
  heartbeat: number;
}

/** What the PLC does with a result. A placed case can't be taken back, so a failed layer or pallet is held, not rejected. */
export type PlcAction = "carry-on" | "hold" | "reject-gate" | "hold-cell" | "hold-pallet";

export const ACTION_TEXT: Record<PlcAction, string> = {
  "carry-on": "carry on",
  hold: "hold for a person to look",
  "reject-gate": "fire the reject gate",
  "hold-cell": "hold the cell before the next layer",
  "hold-pallet": "hold the pallet before wrapping",
};

export function actionFor(kind: CheckKind, signal: ResultSignal): PlcAction {
  if (signal === "PASS") return "carry-on";
  if (signal === "HOLD") return "hold";
  return kind === "case" ? "reject-gate" : kind === "layer" ? "hold-cell" : "hold-pallet";
}

export interface PlcJob {
  checkId: string;
  kind: CheckKind;
  signal: ResultSignal;
  /** The layer, for a layer photo. */
  layer: number | null;
}

export interface PlcLogEntry {
  at: number;
  who: "PLC" | "Camera";
  text: string;
}

export interface PlcSim {
  phase: Phase;
  /** When the current phase began (ms). */
  since: number;
  tags: PlcTags;
  job: PlcJob | null;
  /** The newest result that arrived while a handshake was running; older ones are dropped. */
  queued: PlcJob | null;
  last: { job: PlcJob; action: PlcAction; at: number } | null;
  heartbeatAt: number;
  fault: string | null;
  /** Newest first. */
  log: PlcLogEntry[];
}

/** How long each step takes, so the exchange can be followed by eye. A real one takes milliseconds. */
export const STEP_MS = 450;
export const WATCHDOG_MS = 5000;
export const LOG_MAX = 40;
const MAX_DINT = 2_147_483_647;

const OFF: PlcTags = { trigger: false, busy: false, done: false, result: 0, ack: false, heartbeat: 0 };

export function startSim(now: number): PlcSim {
  return { phase: "idle", since: now, tags: { ...OFF }, job: null, queued: null, last: null, heartbeatAt: now, fault: null, log: [] };
}

const logged = (s: PlcSim, at: number, who: PlcLogEntry["who"], text: string): PlcLogEntry[] => [{ at, who, text }, ...s.log].slice(0, LOG_MAX);

function inPosition(job: PlcJob): string {
  if (job.kind === "layer") return job.layer ? `Layer ${job.layer} placed` : "Layer placed";
  return job.kind === "case" ? "Case in position" : "Pallet at the side station";
}

function begin(s: PlcSim, job: PlcJob, now: number, p: PlcProfile): PlcSim {
  return {
    ...s,
    phase: "trigger",
    since: now,
    job,
    tags: { ...s.tags, trigger: true, result: 0 },
    log: logged(s, now, "PLC", `${inPosition(job)}: ${p.tags.trigger} = 1`),
  };
}

/** A new saved result for this line. */
export function newResult(s: PlcSim, job: PlcJob, now: number, p: PlcProfile): PlcSim {
  if (s.phase === "fault") return { ...s, log: logged(s, now, "PLC", `In fault: result for this ${job.kind} not taken`) };
  if (s.phase !== "idle") return { ...s, queued: job };
  return begin(s, job, now, p);
}

/** The camera's heartbeat: counts up (wrapping like a DINT) and clears a watchdog fault. */
export function beat(s: PlcSim, now: number, p: PlcProfile): PlcSim {
  const tags = { ...s.tags, heartbeat: s.tags.heartbeat >= MAX_DINT ? 0 : s.tags.heartbeat + 1 };
  if (s.phase !== "fault") return { ...s, tags, heartbeatAt: now };
  return {
    ...s,
    phase: "idle",
    since: now,
    tags,
    heartbeatAt: now,
    fault: null,
    log: logged(s, now, "PLC", `${p.tags.heartbeat} is changing again: fault reset, ready`),
  };
}

/** Moves the handshake on as time passes, and runs the watchdog. */
export function tick(s: PlcSim, now: number, p: PlcProfile): PlcSim {
  if (s.phase !== "fault" && now - s.heartbeatAt > WATCHDOG_MS) {
    return {
      ...s,
      phase: "fault",
      since: now,
      job: null,
      queued: null,
      tags: { ...s.tags, trigger: false, busy: false, done: false, ack: false },
      fault: `${p.tags.heartbeat} hasn't changed for ${WATCHDOG_MS / 1000} s`,
      log: logged(s, now, "PLC", `Watchdog: ${p.tags.heartbeat} stopped. Line held until the camera is back`),
    };
  }
  if (s.phase === "idle" || s.phase === "fault" || !s.job || now - s.since < STEP_MS) return s;
  const job = s.job;
  switch (s.phase) {
    case "trigger":
      return { ...s, phase: "busy", since: now, tags: { ...s.tags, busy: true }, log: logged(s, now, "Camera", `${p.tags.busy} = 1: checking`) };
    case "busy": {
      const code = p.codes[job.signal];
      return {
        ...s,
        phase: "done",
        since: now,
        tags: { ...s.tags, busy: false, result: code, done: true },
        log: logged(s, now, "Camera", `${p.tags.result} = ${code} (${job.signal}), ${p.tags.done} = 1`),
      };
    }
    case "done": {
      const action = actionFor(job.kind, job.signal);
      return {
        ...s,
        phase: "ack",
        since: now,
        tags: { ...s.tags, ack: true },
        last: { job, action, at: now },
        log: logged(s, now, "PLC", `Read ${p.tags.result} = ${s.tags.result}: ${ACTION_TEXT[action]}. ${p.tags.ack} = 1`),
      };
    }
    case "ack": {
      const cleared: PlcSim = {
        ...s,
        phase: "idle",
        since: now,
        job: null,
        queued: null,
        tags: { ...s.tags, done: false, trigger: false, ack: false },
        log: (
          [
            { at: now, who: "PLC", text: `${p.tags.trigger} = 0, ${p.tags.ack} = 0: ready for the next` },
            { at: now, who: "Camera", text: `Saw ${p.tags.ack}: ${p.tags.done} = 0` },
            ...s.log,
          ] satisfies PlcLogEntry[]
        ).slice(0, LOG_MAX),
      };
      return s.queued ? begin(cleared, s.queued, now, p) : cleared;
    }
  }
}
