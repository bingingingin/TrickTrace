import { createWorker } from "tesseract.js";
import * as ort from "onnxruntime-web/wasm";

// One request at a time per vision worker. No images or results are cached.
type Model = "glyphs" | "glyphs-lowres";
let runtime: Promise<void> | undefined;
let reader: ReturnType<typeof createWorker> | undefined;
const models = new Map<Model, ReturnType<typeof loadModel>>();

async function initialize() {
  ort.env.wasm.numThreads = 1;
  const runtimeURL = URL.createObjectURL(
    new Blob([await (await fetch("/models/ort-wasm-simd-threaded.mjs")).text()], {
      type: "text/javascript",
    }),
  );
  ort.env.wasm.wasmPaths = {
    mjs: runtimeURL,
    wasm: new URL("/models/ort-wasm-simd-threaded.wasm", self.location.origin).href,
  };
}

async function loadModel(modelBase: Model) {
  await (runtime ??= initialize());
  const [metadata, session] = await Promise.all([
    fetch(`/models/${modelBase}.json`).then((r) => r.json() as Promise<{ labels: string[] }>),
    ort.InferenceSession.create(`/models/${modelBase}.onnx`, { executionProviders: ["wasm"] }),
  ]);
  return { labels: metadata.labels, session };
}

export function glyphModel(model: Model) {
  if (!models.has(model)) models.set(model, loadModel(model));
  return models.get(model)!;
}

export function textReader() {
  return (reader ??= createWorker("eng", 1, {
    workerPath: "/ocr/worker.min.js",
    corePath: "/ocr",
    langPath: "/ocr",
    workerBlobURL: false,
  }));
}
