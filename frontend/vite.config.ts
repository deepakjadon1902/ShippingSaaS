import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, loadEnv } from "vite";
import { normalizeApiBase } from "./src/config/api-base";

export default defineConfig(({ mode, command }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const target = new URL(env.DEV_API_TARGET || "http://127.0.0.1:5000");
  const port = Number(env.DEV_PORT || 8080);
  if (!["https:", "http:"].includes(target.protocol) || target.href !== `${target.origin}/`) {
    throw new Error("DEV_API_TARGET must be an HTTP origin.");
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("DEV_PORT must be a valid TCP port.");
  }
  normalizeApiBase(env.VITE_API_BASE_URL, command === "build" && mode !== "integration");

  return {
    base: "/",
    build: { sourcemap: false },
    envPrefix: [],
    define: { "import.meta.env.VITE_API_BASE_URL": JSON.stringify(env.VITE_API_BASE_URL ?? "") },
    plugins: [react(), tailwindcss()],
    resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
    server: {
      host: "127.0.0.1",
      port,
      strictPort: true,
      proxy: { "/api": { target: target.origin, changeOrigin: false } },
    },
  };
});
