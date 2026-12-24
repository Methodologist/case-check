/**
 * The carton model, run in the browser with ONNX Runtime Web (WebAssembly, on the phone's CPU) in a
 * background worker (carton.worker.ts). Nothing leaves the device: the photo is checked where it
 * was taken, and the page stays responsive while the model works.
 *
 * Files it needs, served by the site (copied into public/ by scripts/copy-model-assets.mjs, not in git):
 *   /ort/ort-wasm-simd-threaded.wasm   the ONNX Runtime engine
 *   /models/carton-seg-v1.onnx         the trained model
 *   /models/<DAMAGE_MODEL_NAME>.onnx   the damage model (optional: without it the damage check is skipped)
 */
import type { Box, Letterbox, Pt } from "./carton-seg";
import type { EdgeAngle } from "./edge-angle";
import type { CartonDamage } from "./damage";
import type { FaceSplit } from "./faces";

export const MODEL_NAME = "carton-seg-v1";
const MODEL_URL = `/models/${MODEL_NAME}.onnx`;
const WASM_URL = "/ort/ort-wasm-simd-threaded.wasm";
/**
 * The second check on each case: does it look damaged. v4 is the first model (training/train_damage.py)
 * fine-tuned to also catch punctures (training/finetune_holes.py); the name is saved with each check.
 */
export const DAMAGE_MODEL_NAME = "damage-mobilenet-v3-large-v4";
const DAMAGE_URL = `/models/${DAMAGE_MODEL_NAME}.onnx`;

export class ModelMissingError extends Error {
  constructor() {
    super("The carton model isn't on this server yet.");
    this.name = "ModelMissingError";
  }
}

export interface Carton {
  /** In the photo's own pixels. */
  box: Box;
  score: number;
  /** On the model's prototype grid (maskSize), covering the letterboxed 640x640 input: for drawing. */
  mask: Uint8Array;
  /** Edge points and enclosed area at full model-input resolution, in photo pixels: for measuring. */
  outline: { points: Pt[]; areaPx: number };
  /** Which way the case's own edges and print run (see edge-angle.ts); null if too little to go on. */
  edge: EdgeAngle | null;
  /** Where its faces are across the photo (outer edges, the crease between two faces): see faces.ts. */
  faces: FaceSplit | null;
  /** Edge angle of the front face alone, if the faces were found. */
  frontEdge: EdgeAngle | null;
  /** The damage model's verdict; null if the case was too small in the photo, or the model didn't run. */
  damage: CartonDamage | null;
}

/** Whether the damage check ran on this photo. */
export type DamageRun =
  | { status: "ran"; model: string; ms: number }
  /** Not asked for (live preview), or no cases to check. */
  | { status: "skipped" }
  | { status: "missing" }
  | { status: "error"; message: string };

export interface CartonResult {
  model: string;
  width: number;
  height: number;
  letterbox: Letterbox;
  maskSize: { width: number; height: number };
  cartons: Carton[];
  /** The letterboxed input as grey (INPUT_SIZE square), for measuring gaps; left out of live frames. */
  gray?: Uint8ClampedArray;
  /** Time to run the models and decode their output, in milliseconds. */
  ms: number;
  damage: DamageRun;
}

/** Messages to and from the worker. */
export type WorkerRequest =
  | { id: number; type: "load"; modelUrl: string; wasmUrl: string; damageUrl: string }
  | {
      id: number;
      type: "detect";
      bitmap: ImageBitmap;
      minScore: number;
      model: string;
      modelUrl: string;
      wasmUrl: string;
      /** Empty: skip the damage check (live preview frames don't need it). */
      damageUrl: string;
      damageModel: string;
    };
export type WorkerReply =
  | { id: number; ok: true; result?: CartonResult }
  | { id: number; ok: false; missing: boolean; message: string };

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, { resolve: (r: CartonResult | undefined) => void; reject: (e: Error) => void }>();
let loading: Promise<void> | null = null;

function getWorker(): Worker {
  if (worker) return worker;
  const w = new Worker(new URL("./carton.worker.ts", import.meta.url), { type: "module", name: "carton-model" });
  w.onmessage = ({ data }: MessageEvent<WorkerReply>) => {
    const p = pending.get(data.id);
    if (!p) return;
    pending.delete(data.id);
    if (data.ok) p.resolve(data.result);
    else p.reject(data.missing ? new ModelMissingError() : new Error(data.message));
  };
  w.onerror = (e) => {
    // The worker itself failed (e.g. its script didn't load): fail everything waiting and start fresh next time.
    for (const p of pending.values()) p.reject(new Error(e.message || "The model worker stopped."));
    pending.clear();
    w.terminate();
    worker = null;
    loading = null;
  };
  worker = w;
  return w;
}

/** Omit that keeps each member of a union separate (plain Omit merges them). */
type OmitEach<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

function call(req: OmitEach<WorkerRequest, "id">, transfer: Transferable[] = []): Promise<CartonResult | undefined> {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    getWorker().postMessage({ ...req, id }, transfer);
  });
}

/**
 * Starts loading the models (carton 11 MB, damage 12 MB, plus the 15 MB engine; cached by the
 * browser after the first visit). Only a missing carton model is an error.
 */
export function loadCartonModel(): Promise<void> {
  loading ??= call({ type: "load", modelUrl: MODEL_URL, wasmUrl: WASM_URL, damageUrl: DAMAGE_URL })
    .then(() => undefined)
    .catch((e) => {
      loading = null;
      throw e;
    });
  return loading;
}

/**
 * Finds the cartons in a photo or video frame and, unless `damage` is false, checks each for
 * damage. Takes ownership of the bitmap (it is closed).
 */
export async function detectCartons(bitmap: ImageBitmap, { minScore = 0.4, damage = true } = {}): Promise<CartonResult> {
  const result = await call(
    {
      type: "detect",
      bitmap,
      minScore,
      model: MODEL_NAME,
      modelUrl: MODEL_URL,
      wasmUrl: WASM_URL,
      damageUrl: damage ? DAMAGE_URL : "",
      damageModel: DAMAGE_MODEL_NAME,
    },
    [bitmap],
  );
  if (!result) throw new Error("The model returned no result.");
  return result;
}
