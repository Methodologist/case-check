/**
 * The page's side of the code-reading worker (codes.worker.ts): barcodes and QR codes on a photo.
 */

/** A code as the worker reads it; `at` is its centre and `corners` its corners, as shares of the photo's width and height. */
export interface ReadCode {
  format: string;
  text: string;
  at: { x: number; y: number };
  corners: { x: number; y: number }[];
}

export type CodesRequest = { id: number; bitmap: ImageBitmap; maxSide: number; wasmUrl: string };
export type CodesReply = { id: number; ok: true; codes: ReadCode[] } | { id: number; ok: false; message: string };

/** Served from public/zxing/ (copied there by scripts/copy-model-assets.mjs). */
const WASM_URL = "/zxing/zxing_reader.wasm";

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, { resolve: (r: ReadCode[]) => void; reject: (e: Error) => void }>();

function getWorker(): Worker {
  if (worker) return worker;
  const w = new Worker(new URL("./codes.worker.ts", import.meta.url), { type: "module", name: "code-reader" });
  w.onmessage = ({ data }: MessageEvent<CodesReply>) => {
    const p = pending.get(data.id);
    if (!p) return;
    pending.delete(data.id);
    if (data.ok) p.resolve(data.codes);
    else p.reject(new Error(data.message));
  };
  w.onerror = (e) => {
    for (const p of pending.values()) p.reject(new Error(e.message || "The code reader stopped."));
    pending.clear();
    w.terminate();
    worker = null;
  };
  worker = w;
  return w;
}

/**
 * Reads every barcode and QR code on the photo, at up to maxSide pixels on its long side. Takes
 * ownership of the bitmap (it is closed).
 */
export function readCodes(bitmap: ImageBitmap, maxSide = 3000): Promise<ReadCode[]> {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    getWorker().postMessage({ id, bitmap, maxSide, wasmUrl: WASM_URL } satisfies CodesRequest, [bitmap]);
  });
}
