import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";

// The bill reader loads its own copy from public/assets/reader, so the bundled duplicate (25 MB) is never used.
const dropDuplicateWasm: Plugin = {
  name: "drop-duplicate-wasm",
  generateBundle(_, bundle) { for (const f of Object.keys(bundle)) if (/ort-wasm.*\.wasm$/.test(f)) delete bundle[f]; },
};

// base "./" lets the build be served from any sub-path (v-bog.com/Tharunam/deploy/ or its own domain).
export default defineConfig({ plugins: [react(), dropDuplicateWasm], base: "./", worker: { format: "es" } });
