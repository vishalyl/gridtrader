import { defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { noFixtures } from "./guard.ts";

/** `vite --mode fixture` answers /api from generated test data. No file in src/ knows about it. */
function fixtureApi(): Plugin {
  return {
    name: "fixture-api",
    apply: "serve",
    async configureServer(server) {
      const { handle } = (await server.ssrLoadModule("/dev-fixtures/mockApi.ts")) as typeof import("./dev-fixtures/mockApi.ts");
      server.middlewares.use("/api", handle);
    },
  };
}

export default defineConfig(({ mode }) => ({
  plugins: [react(), noFixtures(), ...(mode === "fixture" ? [fixtureApi()] : [])],
  server: {
    host: "127.0.0.1",
    port: 8202,
    strictPort: true,
    proxy: mode === "fixture" ? undefined : { "/api": "http://127.0.0.1:8102" },
  },
  build: { target: "es2022", chunkSizeWarningLimit: 900 },
  test: { environment: "node", include: ["tests/**/*.test.ts"] },
}));
