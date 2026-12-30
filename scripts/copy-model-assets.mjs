// Copies what the in-browser checks need into public/ (all git-ignored):
//   the ONNX Runtime WebAssembly engine, OpenCV.js (markers, sharpness) and the zxing-wasm reader (barcodes, QR codes), from node_modules;
//   the trained models, from data/models/ (made by training/train_cartons.py and train_damage.py; not in git);
//   the speech model (Whisper tiny, English), from data/models/ or else from Hugging Face at a pinned revision.
// Runs before `npm run dev` and `npm run build`. A missing model is a warning, not an error: the
// site still builds, and the camera page says the model isn't available.
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
/** Must match DAMAGE_MODEL_NAME in src/lib/vision/carton-model.ts. */
const DAMAGE_MODEL = "damage-mobilenet-v3-large-v4";
const files = [
  { from: "node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm", to: "public/ort/ort-wasm-simd-threaded.wasm", required: true },
  // Transformers.js (speech to text, lib/speech) loads the engine's script itself, as well as the engine.
  { from: "node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs", to: "public/ort/ort-wasm-simd-threaded.mjs", required: true },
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

// Whisper tiny (English), for spoken questions in browsers without a speech service (src/lib/speech). It is not
// uploaded with the deploy (it doubles the upload, past what the CLI's upload allows): the build fetches it itself,
// at this revision, and every file must match its checksum. data/models/whisper-tiny.en/ is used instead when present.
const SPEECH_REPO = "onnx-community/whisper-tiny.en";
const SPEECH_REVISION = "794207fec2761281fe63a23a94b7e9f53a4efbc1";
const SPEECH_FILES = {
  "config.json": "251ea843b5901a99efa58c0b99b8052c6019aa3e7d2baf46693a1128ff606233",
  "generation_config.json": "7b2e8451ed5f118e75fdd991409d72119d21d2fef1eba9723f68fb9c57fe5dc9",
  "preprocessor_config.json": "a6a76d28c93edb273669eb9e0b0636a2bddbb1272c3261e47b7ca6dfdbac1b8d",
  "tokenizer.json": "5eb60cec1e77aeeb6869a2bb5a8e01a84c3fe5d072d75369343021fe6f5310d0",
  "tokenizer_config.json": "93879c3dccdd4b976f709acd85b44778873f30c275e67026f30ca1e4c975230c",
  "onnx/encoder_model_quantized.onnx": "e93ec822f16a8fd264e7de972ad17d615ea7334b75a52d54c50c2e18dd503a25",
  "onnx/decoder_model_merged_quantized.onnx": "c0592d0749413c960569e1c7fb806b060d5d18f3ebad4a95cbf9a77dc6e9be52",
};
const sha256 = (bytes) => createHash("sha256").update(bytes).digest("hex");
for (const [file, hash] of Object.entries(SPEECH_FILES)) {
  const to = join(root, "public/models/whisper-tiny.en", file);
  if (existsSync(to) && sha256(readFileSync(to)) === hash) continue;
  const local = join(root, "data/models/whisper-tiny.en", file);
  let bytes = existsSync(local) ? readFileSync(local) : null;
  if (!bytes) {
    const url = `https://huggingface.co/${SPEECH_REPO}/resolve/${SPEECH_REVISION}/${file}`;
    try {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      bytes = Buffer.from(await res.arrayBuffer());
    } catch (e) {
      console.warn(`copy-model-assets: couldn't fetch ${file} (${e.message}); spoken questions in browsers without a speech service won't work.`);
      continue;
    }
  }
  if (sha256(bytes) !== hash) {
    console.error(`copy-model-assets: whisper-tiny.en/${file} doesn't match its checksum; not used.`);
    process.exit(1);
  }
  mkdirSync(dirname(to), { recursive: true });
  writeFileSync(to, bytes);
  console.log(`copy-model-assets: public/models/whisper-tiny.en/${file} (${(bytes.length / 1e6).toFixed(1)} MB)`);
}
