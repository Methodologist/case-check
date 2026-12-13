// Copies what the in-browser checks need into public/ (all git-ignored):
//   the ONNX Runtime WebAssembly engine and OpenCV.js (markers, sharpness), from node_modules;
//   the trained model, from data/models/ (made by training/train_cartons.py; not in git).
// Runs before `npm run dev` and `npm run build`. A missing model is a warning, not an error: the
// site still builds, and the camera page says the model isn't available.
import { copyFileSync, existsSync, mkdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const files = [
  { from: "node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm", to: "public/ort/ort-wasm-simd-threaded.wasm", required: true },
  { from: "node_modules/@techstark/opencv-js/dist/opencv.js", to: "public/opencv/opencv.js", required: true },
  { from: "data/models/carton-seg-v1.onnx", to: "public/models/carton-seg-v1.onnx", required: false },
  { from: "data/models/carton-seg-v1.json", to: "public/models/carton-seg-v1.json", required: false },
];

for (const f of files) {
  const from = join(root, f.from);
  const to = join(root, f.to);
  if (!existsSync(from)) {
    if (f.required) {
      console.error(`copy-model-assets: missing ${f.from} (run npm install)`);
      process.exit(1);
    }
    console.warn(`copy-model-assets: ${f.from} not found; the camera page will say the model isn't available.`);
    continue;
  }
  const upToDate = existsSync(to) && statSync(to).size === statSync(from).size && statSync(to).mtimeMs >= statSync(from).mtimeMs;
  if (upToDate) continue;
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(from, to);
  console.log(`copy-model-assets: ${f.to} (${(statSync(to).size / 1e6).toFixed(1)} MB)`);
}
