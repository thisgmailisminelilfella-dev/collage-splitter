import { defineConfig } from "vite";

const previewHost = process.env.PREVIEW_HOST ?? "j43cp4f8dr-3000.agent37.app";

export default defineConfig({
  server: {
    host: "0.0.0.0",
    port: 3000,
    strictPort: false,
    allowedHosts: [previewHost],
  },
  preview: {
    host: "0.0.0.0",
    port: 3000,
  },
});
