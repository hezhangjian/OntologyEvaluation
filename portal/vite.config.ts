import { createHash } from "node:crypto";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const worktree = createHash("sha256").update(import.meta.url).digest("hex").slice(0, 16);

export default defineConfig({
  plugins: [react(), tailwindcss()],
  cacheDir: path.join(tmpdir(), `ontology-vite-${worktree}`),
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  server: {
    host: "127.0.0.1",
    port: 15051,
    strictPort: true,
    proxy: { "/api": `http://127.0.0.1:${Number(process.env.PORT ?? 15052)}` },
  },
});
