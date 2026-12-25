/**
 * The page's side of the OpenCV worker (public/vision/cv-worker.js): marker detection and sharpness,
 * off the main thread so the camera view stays smooth. OpenCV.js is about 13 MB; it loads in the
 * worker on first use and the browser caches it.
 */
import type { SeenMarker } from "./aim";

export interface CvReading {
  /** Size of the analysed image; marker corners are in these pixels. */
  width: number;
  height: number;
  markers: SeenMarker[];
  sharpness: number;
  /** Where OpenCV's finders see a barcode or QR code, read or not (only when asked for); corners in the bitmap's pixels. */
  codeShapes?: CodeShape[];
}

export interface CodeShape {
  kind: "barcode" | "qr";
  corners: { x: number; y: number }[];
}

type Reply = ({ ok: true } & CvReading) | { ok: false; message: string };

let worker: Worker | null = null;
let nextId = 1;
const pending = new Map<number, { resolve: (r: CvReading) => void; reject: (e: Error) => void }>();

function getWorker(): Worker {
  if (worker) return worker;
  const w = new Worker("/vision/cv-worker.js", { name: "opencv" });
  w.onmessage = ({ data }: MessageEvent<Reply & { id: number }>) => {
    const p = pending.get(data.id);
    if (!p) return;
    pending.delete(data.id);
    if (data.ok) p.resolve({ width: data.width, height: data.height, markers: data.markers, sharpness: data.sharpness, codeShapes: data.codeShapes });
    else p.reject(new Error(data.message));
  };
  w.onerror = (e) => {
    for (const p of pending.values()) p.reject(new Error(e.message || "The OpenCV worker stopped (is /opencv/opencv.js served?)."));
    pending.clear();
    w.terminate();
    worker = null;
  };
  worker = w;
  return w;
}

/**
 * Finds markers and measures sharpness. Works on a copy scaled so its longer side is at most
 * maxSide (smaller is faster; corners are mapped back to the bitmap's pixels). Takes ownership of
 * the bitmap (it is closed). `codes`: also look for barcode and QR shapes (taken photos, not the live view).
 */
export function analyzeImage(bitmap: ImageBitmap, maxSide = 1280, codes = false): Promise<CvReading> {
  const id = nextId++;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    getWorker().postMessage({ id, bitmap, maxSide, codes }, [bitmap]);
  });
}

/** Starts the worker (and the OpenCV download) ahead of the first photo. */
export function preloadOpenCv(): void {
  getWorker();
}
