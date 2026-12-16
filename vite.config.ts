import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// The UI is loaded from disk by the app's window, so asset paths must be relative
export default defineConfig({
  root: "app/renderer",
  base: "./",
  plugins: [react()],
  build: { outDir: "../../dist/renderer", emptyOutDir: true },
});
