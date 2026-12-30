/// <reference lib="webworker" />
/**
 * Speech to text on the device, for browsers that offer no speech service of their own (Opera, Brave,
 * Vivaldi, Firefox). Whisper (tiny, English) runs here through Transformers.js on the CPU, from files this
 * site serves: nothing is fetched from anywhere else, and the audio never leaves the device.
 */
import { env, pipeline, type AutomaticSpeechRecognitionPipeline } from "@huggingface/transformers";
import type { SpeechReply, SpeechRequest } from "./speech-client";

const ctx = self as unknown as {
  onmessage: ((e: MessageEvent<SpeechRequest>) => void) | null;
  postMessage(msg: SpeechReply): void;
};

/** Must match the folder copy-model-assets.mjs fills under public/models/. */
const SPEECH_MODEL = "whisper-tiny.en";

let loading: Promise<AutomaticSpeechRecognitionPipeline> | null = null;

function load(): Promise<AutomaticSpeechRecognitionPipeline> {
  if (loading) return loading;
  // Only this site's own files: the model under /models/, and the engine the camera page's checks already use.
  env.allowRemoteModels = false;
  env.allowLocalModels = true;
  // A path, not a full URL: given a URL, the library skips its check for optional files and leaves out the audio settings.
  env.localModelPath = "/models/";
  const onnx = env.backends.onnx;
  if (onnx.wasm) {
    onnx.wasm.wasmPaths = {
      mjs: new URL("/ort/ort-wasm-simd-threaded.mjs", self.location.origin).href,
      wasm: new URL("/ort/ort-wasm-simd-threaded.wasm", self.location.origin).href,
    };
    onnx.wasm.numThreads = 1; // several threads need cross-origin isolation headers
  }
  const loaded = new Map<string, number>();
  loading = pipeline("automatic-speech-recognition", SPEECH_MODEL, {
    device: "wasm",
    dtype: "q8",
    progress_callback: (p) => {
      if (p.status !== "progress") return;
      loaded.set(p.file, p.loaded);
      ctx.postMessage({ id: 0, type: "progress", loaded: [...loaded.values()].reduce((a, b) => a + b, 0) });
    },
  }) as Promise<AutomaticSpeechRecognitionPipeline>;
  loading.catch(() => {
    loading = null; // a failed download can be tried again
  });
  return loading;
}

ctx.onmessage = async ({ data: req }) => {
  try {
    const asr = await load();
    if (req.type === "load") {
      ctx.postMessage({ id: req.id, type: "done", text: "" });
      return;
    }
    const out = await asr(req.audio);
    const text = (Array.isArray(out) ? out.map((o) => o.text).join(" ") : out.text).trim();
    ctx.postMessage({ id: req.id, type: "done", text });
  } catch (e) {
    ctx.postMessage({ id: req.id, type: "error", message: e instanceof Error ? e.message : String(e) });
  }
};
