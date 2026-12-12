import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type ProxyOptions } from "vite";

const PORTAL_PORT = 15051;
const DEFAULT_API_TARGET = "http://127.0.0.1:15052";

const apiProxy: Record<string, ProxyOptions> = {
  "/api": {
    changeOrigin: true,
    target: DEFAULT_API_TARGET,
  },
  "/mcp": {
    changeOrigin: true,
    target: DEFAULT_API_TARGET,
  },
  "/mock": {
    changeOrigin: true,
    target: DEFAULT_API_TARGET,
  },
};

export default defineConfig({
  plugins: [react(), tailwindcss()],
  preview: {
    port: PORTAL_PORT,
    proxy: apiProxy,
  },
  resolve: {
    tsconfigPaths: true,
  },
  server: {
    port: PORTAL_PORT,
    proxy: apiProxy,
  },
});
