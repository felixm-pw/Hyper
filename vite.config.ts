import { defineConfig } from "vite";
import solid from "vite-plugin-solid";

// Tauri expects a fixed dev-server port (see src-tauri/tauri.conf.json).
export default defineConfig(({ mode }) => ({
  cacheDir: mode === "web" ? "node_modules/.vite-web" : "node_modules/.vite",
  optimizeDeps: {
    include: mode === "web" ? ["matrix-js-sdk/lib/indexeddb-worker", "matrix-js-sdk/lib/rust-crypto/backup"] : [],
    // It finds its own files (a worklet, WebAssembly, the model) next to itself.
    exclude: ["@workadventure/noise-suppression"],
  },
  publicDir: mode === "web" ? "web-public" : "public",
  resolve: {
    tsconfigPaths: true,
    alias: mode === "web" ? [{ find: /^@\/platform$/, replacement: "/src/platform/web/index.ts" }] : [],
  },
  plugins: [
    solid(),
    mode === "web" && {
      name: "hyper-manifest",
      transformIndexHtml() {
        return [
          { tag: "link", attrs: { rel: "manifest", href: "/manifest.webmanifest" }, injectTo: "head" },
          { tag: "link", attrs: { rel: "apple-touch-icon", href: "/icon-square.png" }, injectTo: "head" },
          // On an iPhone's Home Screen: run behind the clock, for the chat's colours to show there (phone.css).
          { tag: "meta", attrs: { name: "apple-mobile-web-app-capable", content: "yes" }, injectTo: "head" },
          { tag: "meta", attrs: { name: "apple-mobile-web-app-status-bar-style", content: "black-translucent" }, injectTo: "head" },
        ];
      },
    },
  ],
  clearScreen: false,
  server: {
    port: mode === "web" ? 1421 : 1420,
    strictPort: true,
    watch: { ignored: ["**/src-tauri/**", "**/dist-web/**", "**/dist/**"] },
  },
  build: {
    target: "es2022",
    outDir: mode === "web" ? "dist-web" : "dist",
  },
}));
