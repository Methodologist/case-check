/**
 * Background worker that runs the carton model, then the damage model on each case it found, so
 * the page and the live camera view never wait for them. Started by carton-model.ts; one request
 * at a time (a model session runs one at once).
 */
import type { InferenceSession } from "onnxruntime-web";
import type { Carton, CartonResult, DamageRun, WorkerReply, WorkerRequest } from "./carton-model";
import { decodeDetections, INPUT_SIZE, letterbox, maskFor, maskPixels, outlineOf, toImageBox, toInputTensor } from "./carton-seg";
import { bigEnough, type CartonDamage, DAMAGE_INPUT, damageCrop, fitCrop, mirrorCam, mirrorPlanes } from "./damage";
import { edgeAngle, toGray } from "./edge-angle";
import { facesToPhoto, frontMask, splitFaces } from "./faces";

const ctx = self as unknown as {
  onmessage: ((e: MessageEvent<WorkerRequest>) => void) | null;
  postMessage(msg: WorkerReply, transfer?: Transferable[]): void;
};

type Ort = typeof import("onnxruntime-web/wasm");
let loading: Promise<{ ort: Ort; session: InferenceSession }> | null = null;

class Missing extends Error {}

async function engine(wasmUrl: string): Promise<Ort> {
  const ort: Ort = await import("onnxruntime-web/wasm");
  ort.env.wasm.wasmPaths = { wasm: new URL(wasmUrl, self.location.origin).href };
  ort.env.wasm.numThreads = 1; // several threads need cross-origin isolation headers
  return ort;
}

async function session(ort: Ort, url: string): Promise<InferenceSession> {
  const res = await fetch(new URL(url, self.location.origin));
  if (res.status === 404) throw new Missing();
  if (!res.ok) throw new Error(`Loading the model failed (HTTP ${res.status}).`);
  return ort.InferenceSession.create(new Uint8Array(await res.arrayBuffer()), { executionProviders: ["wasm"] });
}

async function load(modelUrl: string, wasmUrl: string) {
  const ort = await engine(wasmUrl);
  return { ort, session: await session(ort, modelUrl) };
}

// The damage model loads alongside; if it isn't on the server, the carton check still runs.
let damageLoading: Promise<InferenceSession | null> | null = null;

function getDamage(url: string, wasmUrl: string): Promise<InferenceSession | null> {
  damageLoading ??= engine(wasmUrl)
    .then((ort) => session(ort, url))
    .catch((e) => {
      if (e instanceof Missing) return null; // stays missing until the page reloads
      damageLoading = null; // a later photo can try again
      throw e;
    });
  return damageLoading;
}

function getModel(modelUrl: string, wasmUrl: string) {
  loading ??= load(modelUrl, wasmUrl).catch((e) => {
    loading = null; // a later request can try again
    throw e;
  });
  return loading;
}

async function detect(bitmap: ImageBitmap, minScore: number, modelUrl: string, wasmUrl: string): Promise<CartonResult> {
  const { ort, session } = await getModel(modelUrl, wasmUrl);
  const t0 = performance.now();
  const { width, height } = bitmap;
  const lb = letterbox(width, height);
  const canvas = new OffscreenCanvas(INPUT_SIZE, INPUT_SIZE);
  const c2d = canvas.getContext("2d", { willReadFrequently: true });
  if (!c2d) throw new Error("This browser can't prepare the photo (no 2D canvas).");
  c2d.fillStyle = "rgb(114, 114, 114)"; // the grey the model was trained with around letterboxed photos
  c2d.fillRect(0, 0, INPUT_SIZE, INPUT_SIZE);
  c2d.drawImage(bitmap, lb.padX, lb.padY, lb.width, lb.height);

  const pixels = c2d.getImageData(0, 0, INPUT_SIZE, INPUT_SIZE).data;
  const input = new ort.Tensor("float32", toInputTensor(pixels), [1, 3, INPUT_SIZE, INPUT_SIZE]);
  const out = await session.run({ [session.inputNames[0]]: input });
  const det = out[session.outputNames[0]];
  const protos = out[session.outputNames[1]];
  const found = decodeDetections(det.data as Float32Array, det.dims, { minScore });
  const gray = found.length ? toGray(pixels, INPUT_SIZE, INPUT_SIZE) : null;
  const cartons: Carton[] = found.map((d) => {
    const px = maskPixels(d, protos.data as Float32Array, protos.dims);
    const faces = gray && splitFaces(gray, INPUT_SIZE, INPUT_SIZE, px);
    return {
      box: toImageBox(d.box, lb, width, height),
      score: d.score,
      mask: maskFor(d, protos.data as Float32Array, protos.dims),
      outline: outlineOf(px, lb),
      // The letterbox scales evenly, so angles on the input are the same as on the photo.
      edge: gray && edgeAngle(gray, INPUT_SIZE, INPUT_SIZE, px),
      faces: faces && facesToPhoto(faces, lb),
      frontEdge: gray && faces ? edgeAngle(gray, INPUT_SIZE, INPUT_SIZE, frontMask(px, faces)) : null,
      damage: null,
    };
  });
  const maskSize = { width: protos.dims[3], height: protos.dims[2] };
  input.dispose();
  det.dispose();
  protos.dispose();
  return { model: "", width, height, letterbox: lb, maskSize, cartons, ms: performance.now() - t0, damage: { status: "skipped" } };
}

/** At most this many crops go through the damage model at once, each twice (memory on phones). */
const DAMAGE_BATCH = 4;

/**
 * The second check: each case cropped from the full photo (not the small model input), fitted
 * into the damage model's square, and scored as it is and mirrored, the two averaged. Fills in
 * carton.damage; cases too small to judge keep null.
 */
async function checkDamage(bitmap: ImageBitmap, cartons: Carton[], url: string, model: string, wasmUrl: string): Promise<DamageRun> {
  let s: InferenceSession | null;
  try {
    s = await getDamage(url, wasmUrl);
  } catch (e) {
    return { status: "error", message: e instanceof Error ? e.message : String(e) };
  }
  if (!s) return { status: "missing" };
  const t0 = performance.now();
  const ort = await engine(wasmUrl);
  const canvas = new OffscreenCanvas(DAMAGE_INPUT, DAMAGE_INPUT);
  const c2d = canvas.getContext("2d", { willReadFrequently: true });
  if (!c2d) return { status: "error", message: "This browser can't prepare the photo (no 2D canvas)." };
  c2d.imageSmoothingQuality = "high"; // training shrank crops with area averaging
  const todo = cartons
    .map((c) => ({ c, crop: damageCrop(c.box, bitmap.width, bitmap.height) }))
    .filter(({ crop }) => bigEnough(crop));
  const plane = 3 * DAMAGE_INPUT * DAMAGE_INPUT;
  for (let start = 0; start < todo.length; start += DAMAGE_BATCH) {
    const batch = todo.slice(start, start + DAMAGE_BATCH);
    const data = new Float32Array(batch.length * plane);
    const fits = batch.map(({ crop }, k) => {
      const fit = fitCrop(crop);
      c2d.fillStyle = "rgb(114, 114, 114)";
      c2d.fillRect(0, 0, DAMAGE_INPUT, DAMAGE_INPUT);
      c2d.drawImage(bitmap, crop.x, crop.y, crop.w, crop.h, fit.padX, fit.padY, fit.width, fit.height);
      data.set(toInputTensor(c2d.getImageData(0, 0, DAMAGE_INPUT, DAMAGE_INPUT).data, DAMAGE_INPUT), k * plane);
      return { scale: fit.scale, padX: fit.padX, padY: fit.padY };
    });
    // The batch, then the same crops mirrored: one run, 2n images.
    const both = new Float32Array(2 * data.length);
    both.set(data);
    both.set(mirrorPlanes(data), data.length);
    const n = batch.length;
    const input = new ort.Tensor("float32", both, [2 * n, 3, DAMAGE_INPUT, DAMAGE_INPUT]);
    const out = await s.run({ [s.inputNames[0]]: input });
    const score = out.score ?? out[s.outputNames[0]];
    const cam = out.cam ?? out[s.outputNames[1]];
    const camSize = cam.dims[cam.dims.length - 1];
    const cell = camSize * camSize;
    const camData = cam.data as Float32Array;
    const scores = score.data as Float32Array;
    batch.forEach(({ c, crop }, k) => {
      const plain = camData.slice(k * cell, (k + 1) * cell);
      const mirrored = mirrorCam(camData.slice((n + k) * cell, (n + k + 1) * cell), camSize);
      const damage: CartonDamage = {
        score: (scores[k] + scores[n + k]) / 2,
        cam: plain.map((v, i) => (v + mirrored[i]) / 2),
        camSize,
        crop,
        fit: fits[k],
      };
      c.damage = damage;
    });
    input.dispose();
    score.dispose();
    cam.dispose();
  }
  return { status: "ran", model, ms: performance.now() - t0 };
}

// Live frames and photos can arrive together; a session runs one request at a time, so queue them.
let queue: Promise<void> = Promise.resolve();
ctx.onmessage = ({ data: req }) => {
  queue = queue.then(() => handle(req));
};

async function handle(req: WorkerRequest) {
  try {
    if (req.type === "load") {
      getDamage(req.damageUrl, req.wasmUrl).catch(() => {}); // a failure is reported with the first photo
      await getModel(req.modelUrl, req.wasmUrl);
      ctx.postMessage({ id: req.id, ok: true });
    } else {
      const result = await detect(req.bitmap, req.minScore, req.modelUrl, req.wasmUrl);
      result.model = req.model;
      if (req.damageUrl && result.cartons.length) {
        result.damage = await checkDamage(req.bitmap, result.cartons, req.damageUrl, req.damageModel, req.wasmUrl);
        if (result.damage.status === "ran") result.ms += result.damage.ms;
      }
      req.bitmap.close();
      const buffers = result.cartons.flatMap((c) => [
        c.mask.buffer,
        ...[c.edge, c.frontEdge].flatMap((e) => (e ? [e.hist.buffer] : [])),
        ...(c.damage ? [c.damage.cam.buffer] : []),
      ]) as ArrayBuffer[];
      ctx.postMessage({ id: req.id, ok: true, result }, buffers);
    }
  } catch (e) {
    if (req.type === "detect") req.bitmap.close();
    ctx.postMessage({ id: req.id, ok: false, missing: e instanceof Missing, message: e instanceof Error ? e.message : String(e) });
  }
}
