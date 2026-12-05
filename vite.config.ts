import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { defineConfig, type Plugin } from "vite";
import vue from "@vitejs/plugin-vue";

const coopCoepHeaders = {
  "Cross-Origin-Opener-Policy": "same-origin",
  "Cross-Origin-Embedder-Policy": "require-corp",
};

import { Readable } from "node:stream";

function attachModelMiddlewares(middlewares: { use: (path: string, fn: (req: any, res: any, next: () => void) => void) => void }) {
  const modelsDir = path.join(os.homedir(), ".nioxs", "models");
  const wllamaEsmDir = path.resolve(__dirname, "node_modules/@wllama/wllama/esm");

  middlewares.use("/gh-models", async (req, res, next) => {
    const rel = (req.url ?? "").replace(/^\/+/, "");
    if (!rel || rel.includes("..")) return next();
    const target = `https://github.com/nio-labs/nio-xs-models/releases/${rel}`;
    try {
      const upstream = await fetch(target, { redirect: "follow" });
      if (!upstream.ok || !upstream.body) {
        res.statusCode = upstream.status || 502;
        res.end(`GitHub Release fetch failed (${upstream.status}): ${target}`);
        return;
      }
      res.statusCode = 200;
      res.setHeader("Content-Type", "application/octet-stream");
      const len = upstream.headers.get("content-length");
      if (len) res.setHeader("Content-Length", len);
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.setHeader("Cross-Origin-Resource-Policy", "same-origin");
      Readable.fromWeb(upstream.body as any).pipe(res);
    } catch (err) {
      res.statusCode = 502;
      res.end(`GitHub Release proxy error: ${err instanceof Error ? err.message : String(err)}`);
    }
  });

  middlewares.use("/local-models", (req, res, next) => {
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

  middlewares.use("/wasm", (req, res, next) => {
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
}

function nioLocalDevPlugin(): Plugin {
  return {
    name: "nio-local-dev-assets",
    configureServer(server) {
      attachModelMiddlewares(server.middlewares);
    },
    configurePreviewServer(server) {
      attachModelMiddlewares(server.middlewares);
    },
  };
}

export default defineConfig({
  base: process.env.VITE_BASE_PATH || (process.env.GITHUB_ACTIONS ? "/nio-web-demo/" : "/"),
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
