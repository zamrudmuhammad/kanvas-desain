import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: {
    port: 4005,
    strictPort: true,
    watch: { ignored: ["**/src-tauri/**", "**/crates/**"] },
    proxy: {
      "/api": "http://127.0.0.1:4006",
      "/ws": {
        target: "ws://127.0.0.1:4006",
        ws: true,
      },
    },
  },
});
