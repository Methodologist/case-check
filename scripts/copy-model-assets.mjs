// Copies what the in-browser checks need into public/ (all git-ignored):
//   the ONNX Runtime WebAssembly engine, OpenCV.js (markers, sharpness) and the zxing-wasm reader (barcodes, QR codes), from node_modules;
//   the trained models, from data/models/ (made by training/train_cartons.py and train_damage.py; not in git).
// Runs before `npm run dev` and `npm run build`. A missing model is a warning, not an error: the
// site still builds, and the camera page says the model isn't available.
import { copyFileSync, existsSync, mkdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
/** Must match DAMAGE_MODEL_NAME in src/lib/vision/carton-model.ts. */
const DAMAGE_MODEL = "damage-mobilenet-v3-large-v4";
const files = [
  { from: "node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm", to: "public/ort/ort-wasm-simd-threaded.wasm", required: true },
  { from: "node_modules/@techstark/opencv-js/dist/opencv.js", to: "public/opencv/opencv.js", required: true },
  { from: "node_modules/zxing-wasm/dist/reader/zxing_reader.wasm", to: "public/zxing/zxing_reader.wasm", required: true },
  { from: "data/models/carton-seg-v1.onnx", to: "public/models/carton-seg-v1.onnx", required: false },
  { from: "data/models/carton-seg-v1.json", to: "public/models/carton-seg-v1.json", required: false },
  { from: `data/models/${DAMAGE_MODEL}.onnx`, to: `public/models/${DAMAGE_MODEL}.onnx`, required: false },
  { from: `data/models/${DAMAGE_MODEL}.json`, to: `public/models/${DAMAGE_MODEL}.json`, required: false },
];

for (const f of files) {
  const from = join(root, f.from);
  const to = join(root, f.to);
  if (!existsSync(from)) {
    if (f.required) {
      console.error(`copy-model-assets: missing ${f.from} (run npm install)`);
      process.exit(1);
    }
    console.warn(`copy-model-assets: ${f.from} not found; the camera page will say that model isn't available.`);
    continue;
  }
  const upToDate = existsSync(to) && statSync(to).size === statSync(from).size && statSync(to).mtimeMs >= statSync(from).mtimeMs;
  if (upToDate) continue;
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(from, to);
  console.log(`copy-model-assets: ${f.to} (${(statSync(to).size / 1e6).toFixed(1)} MB)`);
}
