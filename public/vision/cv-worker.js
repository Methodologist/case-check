/*
 * Background worker running OpenCV.js: finds the printed ArUco markers and measures sharpness, for
 * the live aim assist and for measuring photos. Plain JavaScript in public/ because OpenCV.js is a
 * classic script loaded with importScripts. The page talks to it through src/lib/vision/cv-client.ts.
 *
 * Request:  { id, bitmap: ImageBitmap, maxSide: number, codes?: boolean }   (the bitmap is transferred and closed)
 * Reply:    { id, ok: true, width, height, markers: [{ id, corners: [{x, y} x4] }], sharpness,
 *             codeShapes?: [{ kind: "barcode" | "qr", corners: [{x, y} x4] }] }
 *   codeShapes (only when asked for, on taken photos): where OpenCV's finders see a barcode or QR code,
 *   read or not. The reading itself is zxing's (codes.worker.ts); these show labels it couldn't read.
 *           { id, ok: false, message }
 * Coordinates are in the bitmap's own pixels, whatever size the work was done at.
 */
/* global importScripts */
"use strict";

let ready = null;

function getCv() {
  ready ??= (async () => {
    importScripts("/opencv/opencv.js"); // copied in by scripts/copy-model-assets.mjs
    let c = self.cv;
    if (c instanceof Promise) c = await c;
    else if (!c.Mat) await new Promise((resolve) => (c.onRuntimeInitialized = resolve));
    self.cv = c;
    const dictionary = c.getPredefinedDictionary(c.DICT_4X4_50); // must match src/lib/vision/markers.ts
    const detector = new c.aruco_ArucoDetector(dictionary, new c.aruco_DetectorParameters(), new c.aruco_RefineParameters(10, 3, true));
    // The code finders are made on first use: the live view never needs them.
    return { cv: c, detector, finders: null };
  })();
  return ready;
}

/** Variance of the Laplacian on a 480-pixel-wide grey copy: a standard focus/blur measure. */
function sharpness(c, gray) {
  const small = new c.Mat();
  const lap = new c.Mat();
  const mean = new c.Mat();
  const sd = new c.Mat();
  try {
    const f = Math.min(1, 480 / gray.cols);
    c.resize(gray, small, new c.Size(Math.round(gray.cols * f), Math.round(gray.rows * f)), 0, 0, c.INTER_AREA);
    c.Laplacian(small, lap, c.CV_64F);
    c.meanStdDev(lap, mean, sd);
    return sd.data64F[0] ** 2;
  } finally {
    [small, lap, mean, sd].forEach((m) => m.delete());
  }
}

/** Barcode and QR shapes in the grey image, corners in the bitmap's pixels (the image is s times its size). */
function findCodes(c, state, gray, s) {
  state.finders ??= { barcode: new c.barcode_BarcodeDetector(), qr: new c.QRCodeDetector() };
  const shapes = [];
  for (const kind of ["barcode", "qr"]) {
    const pts = new c.Mat();
    try {
      const found = kind === "barcode" ? state.finders.barcode.detect(gray, pts) : state.finders.qr.detectMulti(gray, pts);
      const d = pts.data32F;
      for (let i = 0; found && i + 7 < d.length; i += 8) {
        shapes.push({ kind, corners: [0, 1, 2, 3].map((k) => ({ x: d[i + k * 2] / s, y: d[i + k * 2 + 1] / s })) });
      }
    } catch {
      // A finder failing leaves its shapes out; the codes read are unaffected.
    } finally {
      pts.delete();
    }
  }
  return shapes;
}

async function analyze(bitmap, maxSide, codes) {
  const state = await getCv();
  const { cv: c, detector } = state;
  const width = bitmap.width;
  const height = bitmap.height;
  const s = Math.min(1, maxSide / Math.max(width, height));
  const w = Math.round(width * s);
  const h = Math.round(height * s);
  const canvas = new OffscreenCanvas(w, h);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close();

  const rgba = c.matFromImageData(ctx.getImageData(0, 0, w, h));
  const gray = new c.Mat();
  const corners = new c.MatVector();
  const ids = new c.Mat();
  const rejected = new c.MatVector();
  try {
    c.cvtColor(rgba, gray, c.COLOR_RGBA2GRAY);
    detector.detectMarkers(gray, corners, ids, rejected);
    const markers = [];
    for (let i = 0; i < corners.size(); i++) {
      const m = corners.get(i);
      const d = m.data32F;
      markers.push({
        id: ids.data32S[i],
        corners: [0, 1, 2, 3].map((k) => ({ x: d[k * 2] / s, y: d[k * 2 + 1] / s })),
      });
      m.delete();
    }
    markers.sort((a, b) => a.id - b.id);
    return { width, height, markers, sharpness: sharpness(c, gray), ...(codes ? { codeShapes: findCodes(c, state, gray, s) } : {}) };
  } finally {
    [rgba, gray, corners, ids, rejected].forEach((m) => m.delete());
  }
}

// Start loading OpenCV as soon as the worker starts; a failure is reported on the first request.
getCv().catch(() => {});

// One frame at a time, in order.
let queue = Promise.resolve();
self.onmessage = ({ data }) => {
  queue = queue.then(async () => {
    try {
      self.postMessage({ id: data.id, ok: true, ...(await analyze(data.bitmap, data.maxSide, data.codes === true)) });
    } catch (e) {
      data.bitmap?.close?.();
      self.postMessage({ id: data.id, ok: false, message: e && e.message ? e.message : String(e) });
    }
  });
};
