import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { fileURLToPath } from "node:url";

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      "@picovoice/cobra-web": fileURLToPath(new URL("./node_modules/@picovoice/cobra-web/dist/esm/index.js", import.meta.url)),
      "@picovoice/porcupine-web": fileURLToPath(new URL("./node_modules/@picovoice/porcupine-web/dist/esm/index.js", import.meta.url)),
      "@picovoice/web-voice-processor": fileURLToPath(new URL("./node_modules/@picovoice/web-voice-processor/dist/esm/index.js", import.meta.url)),
    },
  },
  server: { proxy: { "/api": "http://127.0.0.1:8001" } },
});
