import { describe, expect, it } from "vitest";
import { hear, loudest, MAX_MS, NO_SPEECH_MS, PAUSE_MS, startListening, worthHearing, type Listening, type Recorded } from "./speech-client";

/** Feeds levels every 100 ms from t = 0; the stop and when it came, or null. */
function run(levels: number[]): { stop: string | null; at: number; state: Listening } {
  let state = startListening(0);
  for (let i = 0; i < levels.length; i++) {
    const step = hear(state, levels[i], i * 100);
    state = step.state;
    if (step.stop) return { stop: step.stop, at: i * 100, state };
  }
  return { stop: null, at: -1, state };
}

const quiet = (ms: number) => Array<number>(ms / 100).fill(0.004);
const talk = (ms: number) => Array<number>(ms / 100).fill(0.12);

describe("hear", () => {
  it("stops after a pause that follows speech", () => {
    const r = run([...quiet(500), ...talk(2000), ...quiet(3000)]);
    expect(r.stop).toBe("spoke");
    expect(r.at).toBe(2400 + PAUSE_MS);
    expect(r.state.spokeAt).toBe(500);
  });

  it("keeps listening through a short breath", () => {
    const r = run([...quiet(400), ...talk(1000), ...quiet(600), ...talk(1000), ...quiet(2000)]);
    expect(r.stop).toBe("spoke");
    expect(r.at).toBeGreaterThan(2800);
  });

  it("gives up when nothing is said", () => {
    const r = run(quiet(NO_SPEECH_MS + 1000));
    expect(r.stop).toBe("silent");
    expect(r.at).toBe(NO_SPEECH_MS);
  });

  it("learns a noisy room's level, so its hum isn't taken for speech", () => {
    const hum = Array<number>(30).fill(0.03);
    const r = run([...hum, ...Array<number>(10).fill(0.2), ...hum, ...hum]);
    expect(r.state.spokeAt).toBe(3000);
    expect(r.stop).toBe("spoke");
  });

  it("stops at the longest question", () => {
    const r = run(talk(MAX_MS + 1000));
    expect(r.stop).toBe("long");
    expect(r.at).toBe(MAX_MS);
  });
});

describe("worthHearing", () => {
  const rec = (o: Partial<Recorded>): Recorded => ({ audio: new Float32Array(16000), heard: false, tapped: false, peak: 0, ...o });
  it("keeps a question the meter heard, or one with speech-level sound in it", () => {
    expect(worthHearing(rec({ heard: true, peak: 0.2 }))).toBe(true);
    expect(worthHearing(rec({ peak: 0.05 }))).toBe(true);
  });
  it("keeps a quiet question ended by a tap, which the meter may have missed", () => {
    expect(worthHearing(rec({ tapped: true, peak: 0.006 }))).toBe(true);
    expect(worthHearing(rec({ peak: 0.006 }))).toBe(false); // a pause-free silence: Whisper would make up words
  });
  it("drops silence and an empty recording", () => {
    expect(worthHearing(rec({ tapped: true, peak: 0.0005 }))).toBe(false);
    expect(worthHearing(rec({ audio: null, heard: true }))).toBe(false);
  });
});

describe("loudest", () => {
  it("finds the loudest 50 ms", () => {
    const a = new Float32Array(16000);
    for (let i = 8000; i < 8800; i++) a[i] = i % 2 ? 0.5 : -0.5;
    expect(loudest(a)).toBeCloseTo(0.5, 2);
    expect(loudest(new Float32Array(1600))).toBe(0);
  });
});
