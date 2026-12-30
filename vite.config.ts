import { readFileSync } from "node:fs";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const headers = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
};

export default defineConfig({
  plugins: [react()],
  server: { headers },
  preview: { headers },
  worker: {
    format: "es",
    rollupOptions: {
      output: {
        assetFileNames(asset) {
          // ORT also references its default WASM via import.meta.url. Emit
          // that reference at the same path used by the offline runtime.
          const name = "ort-wasm-simd-threaded.wasm";
          if (!asset.names.includes(name)) return "assets/[name]-[hash][extname]";
          if (!readFileSync("public/models/" + name).equals(Buffer.from(asset.source))) {
            throw Error("Update the local ORT runtime and WASM together before building.");
          }
          return "models/" + name;
        },
      },
    },
  },
  build: { target: "es2022" },
});
