import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
// base "./" lets the build be served from any sub-path (v-bog.com/Tharunam/deploy/ or its own domain).
export default defineConfig({ plugins: [react()], base: "./" });
