/**
 * Background worker that reads barcodes and QR codes off a photo with zxing-wasm (ZXing's reader as
 * WebAssembly), so the camera page doesn't stall on a large photo. Started by codes-client.ts. The
 * engine (about 1 MB) is served from this site, never a CDN: copy-model-assets.mjs puts it in public/zxing/.
 */
import { prepareZXingModule, readBarcodes } from "zxing-wasm/reader";
import type { CodesReply, CodesRequest } from "./codes-client";

const ctx = self as unknown as {
  onmessage: ((e: MessageEvent<CodesRequest>) => void) | null;
  postMessage(msg: CodesReply): void;
};

let prepared = false;

ctx.onmessage = async ({ data }) => {
  const { id, bitmap, maxSide, wasmUrl } = data;
  try {
    if (!prepared) {
      const wasm = new URL(wasmUrl, self.location.origin).href;
      prepareZXingModule({ overrides: { locateFile: (path: string, prefix: string) => (path.endsWith(".wasm") ? wasm : prefix + path) } });
      prepared = true;
    }
    // Barcode bars are thin: read at up to maxSide pixels, not the models' small input.
    const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
    const w = Math.round(bitmap.width * scale);
    const h = Math.round(bitmap.height * scale);
    const canvas = new OffscreenCanvas(w, h);
    const g = canvas.getContext("2d", { willReadFrequently: true });
    if (!g) throw new Error("No 2D canvas in this browser.");
    g.drawImage(bitmap, 0, 0, w, h);
    bitmap.close();
    const found = await readBarcodes(g.getImageData(0, 0, w, h), { tryHarder: true, tryRotate: true, tryDownscale: true, maxNumberOfSymbols: 100 });
    const codes = found
      .filter((r) => r.isValid && r.format !== "None")
      .map((r) => {
        const p = r.position;
        const xs = [p.topLeft.x, p.topRight.x, p.bottomRight.x, p.bottomLeft.x];
        const ys = [p.topLeft.y, p.topRight.y, p.bottomRight.y, p.bottomLeft.y];
        // Centre and corners as shares of the photo, so they can be matched to the case outlines at any size.
        const cx = xs.reduce((s, v) => s + v, 0) / 4 / w;
        const cy = ys.reduce((s, v) => s + v, 0) / 4 / h;
        return { format: r.format, text: r.text, at: { x: cx, y: cy }, corners: xs.map((x, k) => ({ x: x / w, y: ys[k] / h })) };
      });
    ctx.postMessage({ id, ok: true, codes });
  } catch (e) {
    bitmap.close();
    ctx.postMessage({ id, ok: false, message: e instanceof Error ? e.message : String(e) });
  }
};
