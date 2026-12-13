/**
 * Background worker that runs the carton model, so the page and the live camera view never wait
 * for it. Started by carton-model.ts; one request at a time (a model session runs one at once).
 */
import type { InferenceSession } from "onnxruntime-web";
import type { CartonResult, WorkerReply, WorkerRequest } from "./carton-model";
import { decodeDetections, INPUT_SIZE, letterbox, maskFor, maskPixels, outlineOf, toImageBox, toInputTensor } from "./carton-seg";
import { edgeAngle, toGray } from "./edge-angle";
import { facesToPhoto, frontMask, splitFaces } from "./faces";

const ctx = self as unknown as {
  onmessage: ((e: MessageEvent<WorkerRequest>) => void) | null;
  postMessage(msg: WorkerReply, transfer?: Transferable[]): void;
};

type Ort = typeof import("onnxruntime-web/wasm");
let loading: Promise<{ ort: Ort; session: InferenceSession }> | null = null;

class Missing extends Error {}

async function load(modelUrl: string, wasmUrl: string) {
  const ort: Ort = await import("onnxruntime-web/wasm");
  ort.env.wasm.wasmPaths = { wasm: new URL(wasmUrl, self.location.origin).href };
  ort.env.wasm.numThreads = 1; // several threads need cross-origin isolation headers
  const res = await fetch(new URL(modelUrl, self.location.origin));
  if (res.status === 404) throw new Missing();
  if (!res.ok) throw new Error(`Loading the model failed (HTTP ${res.status}).`);
  const session = await ort.InferenceSession.create(new Uint8Array(await res.arrayBuffer()), { executionProviders: ["wasm"] });
  return { ort, session };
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
  bitmap.close();

  const pixels = c2d.getImageData(0, 0, INPUT_SIZE, INPUT_SIZE).data;
  const input = new ort.Tensor("float32", toInputTensor(pixels), [1, 3, INPUT_SIZE, INPUT_SIZE]);
  const out = await session.run({ [session.inputNames[0]]: input });
  const det = out[session.outputNames[0]];
  const protos = out[session.outputNames[1]];
  const found = decodeDetections(det.data as Float32Array, det.dims, { minScore });
  const gray = found.length ? toGray(pixels, INPUT_SIZE, INPUT_SIZE) : null;
  const cartons = found.map((d) => {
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
    };
  });
  const maskSize = { width: protos.dims[3], height: protos.dims[2] };
  input.dispose();
  det.dispose();
  protos.dispose();
  return { model: "", width, height, letterbox: lb, maskSize, cartons, ms: performance.now() - t0 };
}

// Live frames and photos can arrive together; a session runs one request at a time, so queue them.
let queue: Promise<void> = Promise.resolve();
ctx.onmessage = ({ data: req }) => {
  queue = queue.then(() => handle(req));
};

async function handle(req: WorkerRequest) {
  try {
    if (req.type === "load") {
      await getModel(req.modelUrl, req.wasmUrl);
      ctx.postMessage({ id: req.id, ok: true });
    } else {
      const result = await detect(req.bitmap, req.minScore, req.modelUrl, req.wasmUrl);
      result.model = req.model;
      const buffers = result.cartons.flatMap((c) => [c.mask.buffer, ...[c.edge, c.frontEdge].flatMap((e) => (e ? [e.hist.buffer] : []))]) as ArrayBuffer[];
      ctx.postMessage({ id: req.id, ok: true, result }, buffers);
    }
  } catch (e) {
    if (req.type === "detect") req.bitmap.close();
    ctx.postMessage({ id: req.id, ok: false, missing: e instanceof Missing, message: e instanceof Error ? e.message : String(e) });
  }
}
