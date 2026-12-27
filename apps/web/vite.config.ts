import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: { port: 5173, proxy: { "/api": "http://localhost:4000" } },
  build: { chunkSizeWarningLimit: 1100 },
  test: { environment: "jsdom", globals: true },
});
