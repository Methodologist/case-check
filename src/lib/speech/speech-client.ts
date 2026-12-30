/**
 * Asking by voice where the browser has no speech service: the question is recorded here, stopped when the
 * speaker pauses, and turned into text on the device by speech.worker.ts (Whisper). The model is fetched the
 * first time only, when someone taps the mic; the browser keeps it after that.
 */

export type SpeechRequest = { id: number; type: "load" } | { id: number; type: "transcribe"; audio: Float32Array };
export type SpeechReply =
  /** The model's download, for every request waiting on it (id 0: the first request may not be the one still shown). */
  | { id: 0; type: "progress"; loaded: number }
  | { id: number; type: "done"; text: string }
  | { id: number; type: "error"; message: string };

/** Whisper's input: mono at 16 kHz. */
export const SPEECH_RATE = 16_000;
/** Roughly what the first use downloads (the model and its word list), for the progress note. */
export const SPEECH_MODEL_BYTES = 44_000_000;

let worker: Worker | null = null;
let nextId = 1;

function speechWorker(): Worker {
  worker ??= new Worker(new URL("./speech.worker.ts", import.meta.url), { type: "module", name: "speech" });
  return worker;
}

function ask(req: SpeechRequest, onProgress?: (loaded: number) => void, transfer: Transferable[] = []): Promise<string> {
  const w = speechWorker();
  return new Promise((resolve, reject) => {
    const onMessage = ({ data }: MessageEvent<SpeechReply>) => {
      if (data.type === "progress") return onProgress?.(data.loaded);
      if (data.id !== req.id) return;
      w.removeEventListener("message", onMessage);
      if (data.type === "done") resolve(data.text);
      else reject(new Error(data.message));
    };
    w.addEventListener("message", onMessage);
    w.postMessage(req, transfer);
  });
}

/** Loads the model (downloading it the first time), reporting bytes as they arrive. */
export function loadSpeech(onProgress?: (loaded: number) => void): Promise<void> {
  return ask({ id: nextId++, type: "load" }, onProgress).then(() => undefined);
}

/** The words in a recording (mono, SPEECH_RATE); "" when none were made out. */
export function transcribe(audio: Float32Array, onProgress?: (loaded: number) => void): Promise<string> {
  return ask({ id: nextId++, type: "transcribe", audio }, onProgress, [audio.buffer]);
}

/** When to stop listening: after a pause that follows speech, after a silence with none, or at the longest question. */
export const PAUSE_MS = 1200;
export const NO_SPEECH_MS = 7000;
export const MAX_MS = 15_000;
/** Quietest level (RMS, 0..1) counted as speech, however quiet the room. */
const MIN_SPEECH_LEVEL = 0.012;
/** The room is listened to this long after the tap before anything counts as speech: its quietest moment is its level. */
export const ROOM_MS = 300;
/** The loudest a room's own level is taken to be: someone talking from the tap on still stands out over it. */
const MAX_ROOM_LEVEL = 0.03;

export interface Listening {
  startedAt: number;
  /** The room's own level, learned while no one speaks. */
  floor: number;
  spokeAt: number | null;
  lastLoudAt: number;
}

export const startListening = (now: number): Listening => ({ startedAt: now, floor: 0, spokeAt: null, lastLoudAt: now });

/**
 * One reading of the microphone's level: the state after it, and whether to stop ("spoke": a question then a
 * pause; "silent": nothing said; "long": the longest question allowed). Speech is a level well over the room's.
 */
export function hear(s: Listening, level: number, now: number): { state: Listening; stop: null | "spoke" | "silent" | "long" } {
  if (now - s.startedAt < ROOM_MS) {
    const room = Math.min(MAX_ROOM_LEVEL, level);
    return { state: { ...s, floor: s.floor === 0 ? room : Math.min(s.floor, room) }, stop: null };
  }
  const threshold = Math.max(MIN_SPEECH_LEVEL, s.floor * 3);
  const loud = level > threshold;
  const state: Listening = {
    ...s,
    // The floor follows quiet readings only, slowly, so speech never raises it.
    floor: loud ? s.floor : Math.min(MAX_ROOM_LEVEL, s.floor * 0.9 + level * 0.1),
    spokeAt: loud && s.spokeAt === null ? now : s.spokeAt,
    lastLoudAt: loud ? now : s.lastLoudAt,
  };
  if (now - s.startedAt >= MAX_MS) return { state, stop: "long" };
  if (state.spokeAt === null) return { state, stop: now - s.startedAt >= NO_SPEECH_MS ? "silent" : null };
  return { state, stop: now - state.lastLoudAt >= PAUSE_MS ? "spoke" : null };
}

/** The loudest 50 ms of a recording (RMS, 0..1): a microphone that sends only silence stays near 0. */
export function loudest(audio: Float32Array, rate = SPEECH_RATE): number {
  const n = Math.max(1, Math.round(rate * 0.05));
  let best = 0;
  for (let i = 0; i < audio.length; i += n) {
    let sum = 0;
    const j1 = Math.min(audio.length, i + n);
    for (let j = i; j < j1; j++) sum += audio[j] * audio[j];
    best = Math.max(best, Math.sqrt(sum / (j1 - i)));
  }
  return best;
}

export interface Recorded {
  /** Mono at SPEECH_RATE; null when nothing was recorded at all. */
  audio: Float32Array | null;
  /** Whether the level meter heard speech (it ends the recording at the pause after it). */
  heard: boolean;
  /** Ended by a tap rather than by a pause. */
  tapped: boolean;
  /** The recording's loudest moment (see loudest). */
  peak: number;
}

export interface Recording {
  /** Ends it now (a tap on the mic). */
  stop(): void;
  done: Promise<Recorded>;
}

/** Whether a recording is worth turning into text: words heard, or ended by a tap with sound in it. Silence makes Whisper invent words ("Thank you."). */
export const worthHearing = (r: Recorded): boolean => r.audio !== null && (r.heard || r.peak >= MIN_SPEECH_LEVEL || (r.tapped && r.peak >= SILENT_PEAK));
/** Below this the microphone sent silence, not a quiet room: a muted or wrong microphone. */
export const SILENT_PEAK = 0.002;

/**
 * Records one question from the microphone (asking for it if the site hasn't been allowed yet). Throws
 * the browser's error when the microphone is refused or missing (NotAllowedError, NotFoundError).
 */
export async function recordQuestion(onSpeech: () => void): Promise<Recording> {
  // Made first, inside the tap: browsers start audio only then, and the microphone prompt can outlast it.
  const audio = new AudioContext();
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
  } catch (e) {
    void audio.close();
    throw e;
  }
  if (audio.state === "suspended") await audio.resume().catch(() => {});
  const analyser = audio.createAnalyser();
  analyser.fftSize = 1024;
  audio.createMediaStreamSource(stream).connect(analyser);
  // Some browsers only run a meter that leads to the speakers: through a silent gain, so nothing is heard.
  const mute = audio.createGain();
  mute.gain.value = 0;
  analyser.connect(mute).connect(audio.destination);
  const recorder = new MediaRecorder(stream);
  const chunks: Blob[] = [];
  recorder.ondataavailable = (e) => e.data.size && chunks.push(e.data);
  let state = startListening(performance.now());
  let said = false;
  let tapped = false;
  const samples = new Float32Array(analyser.fftSize);
  const timer = setInterval(() => {
    analyser.getFloatTimeDomainData(samples);
    let sum = 0;
    for (const v of samples) sum += v * v;
    const step = hear(state, Math.sqrt(sum / samples.length), performance.now());
    if (step.state.spokeAt !== null && !said) {
      said = true;
      onSpeech();
    }
    state = step.state;
    if (step.stop) end();
  }, 100);
  const done = new Promise<Recorded>((resolve, reject) => {
    recorder.onstop = async () => {
      clearInterval(timer);
      for (const t of stream.getTracks()) t.stop();
      try {
        if (!chunks.length) return resolve({ audio: null, heard: said, tapped, peak: 0 });
        // Decoding at Whisper's rate resamples it; the first channel is enough.
        const decoder = new AudioContext({ sampleRate: SPEECH_RATE });
        const buffer = await decoder.decodeAudioData(await new Blob(chunks, { type: recorder.mimeType }).arrayBuffer());
        void decoder.close();
        const pcm = buffer.getChannelData(0).slice();
        resolve({ audio: pcm, heard: said, tapped, peak: loudest(pcm) });
      } catch (e) {
        reject(e);
      } finally {
        void audio.close();
      }
    };
  });
  function end() {
    if (recorder.state !== "inactive") recorder.stop();
  }
  recorder.start();
  return {
    stop: () => {
      tapped = true;
      end();
    },
    done,
  };
}

/** Whether this browser can record a question for the device's own model. */
export function canRecord(): boolean {
  return typeof window !== "undefined" && !!navigator.mediaDevices?.getUserMedia && typeof MediaRecorder !== "undefined" && typeof Worker !== "undefined";
}
