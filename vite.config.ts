import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { defineConfig, type Plugin } from "vite";
import vue from "@vitejs/plugin-vue";

const coopCoepHeaders = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
};

function nioLocalDevPlugin(): Plugin {
  const modelsDir = path.join(os.homedir(), ".nioxs", "models");
  const wllamaEsmDir = path.resolve(__dirname, "node_modules/@wllama/wllama/esm");

  return {
    name: "nio-local-dev-assets",
    configureServer(server) {
      server.middlewares.use("/local-models", (req, res, next) => {
        const rel = decodeURIComponent((req.url ?? "").split("?")[0] ?? "").replace(/^\/+/, "");
        if (!rel || rel.includes("..")) return next();
        const filePath = path.join(modelsDir, rel);
        if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
          res.statusCode = 404;
          res.end(`Local model not found: ${filePath}`);
          return;
        }
        const stat = fs.statSync(filePath);
        res.setHeader("Content-Type", "application/octet-stream");
        res.setHeader("Content-Length", String(stat.size));
        res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
        fs.createReadStream(filePath).pipe(res);
      });

      server.middlewares.use("/wasm", (req, res, next) => {
        const rel = decodeURIComponent((req.url ?? "").split("?")[0] ?? "").replace(/^\/+/, "");
        if (!rel || rel.includes("..")) return next();
        const filePath = path.join(wllamaEsmDir, rel);
        if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
          return next();
        }
        res.setHeader("Content-Type", "application/wasm");
        res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
        fs.createReadStream(filePath).pipe(res);
      });
    },
  };
}

export default defineConfig({
  plugins: [vue(), nioLocalDevPlugin()],
  server: {
    headers: coopCoepHeaders,
  },
  preview: {
    headers: coopCoepHeaders,
  },
  optimizeDeps: {
    exclude: ["@wllama/wllama"],
  },
});
