# Nio Web Demo (Vue 3 + `@nio-labs/web-sdk`)

Browser demo for **Orca, Mink, and Owl** running client-side via WASM SIMD (`@wllama/wllama`) and WebGPU (`navigator.gpu`).

## Local Setup

```bash
npm install
npm run dev
```

`vite.config.ts` automatically sets the `COOP`/`COEP` headers (`Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`) required for multi-threaded `SharedArrayBuffer` WASM execution.
