import { onMounted, ref } from "vue";
import {
  DEFAULT_WEB_CATALOG,
  NioWebEngine,
  NioWebGpuRunner,
  type BrowserCapabilities,
  type CatalogEntry,
  type ChatTurn,
  type DevicePref,
  type LoadedModel,
  type MemoryEntry,
  type PullProgress,
} from "@nio-labs/web-sdk";

export interface ChatMessage {
  id: number;
  role: "user" | "assistant";
  content: string;
  think?: string;
  answer?: string;
  meta?: string;
}

interface PersistedSession {
  activeTierId: string | null;
  messages: ChatMessage[];
}

const SESSION_KEY = "nio_web_demo_session_v1";

function loadPersistedSession(): PersistedSession {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return { activeTierId: null, messages: [] };
    const parsed = JSON.parse(raw) as Partial<PersistedSession>;
    return {
      activeTierId: typeof parsed.activeTierId === "string" ? parsed.activeTierId : null,
      messages: Array.isArray(parsed.messages) ? parsed.messages : [],
    };
  } catch {
    return { activeTierId: null, messages: [] };
  }
}

function savePersistedSession(session: PersistedSession) {
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch {
    // Ignore storage quota errors
  }
}

function splitThink(raw: string): { think: string; answer: string } {
  const open = raw.indexOf("<think>");
  if (open === -1) {
    return { think: "", answer: raw };
  }
  const close = raw.indexOf("</think>", open);
  if (close === -1) {
    return { think: raw.slice(open + 7).trim(), answer: "" };
  }
  return {
    think: raw.slice(open + 7, close).trim(),
    answer: raw.slice(close + 8).trim(),
  };
}

export function useNioEngine() {
  const GH_RELEASE_PREFIX = "https://github.com/nio-labs/nio-xs-models/releases/";
  const useLocalGhProxy =
    typeof window !== "undefined" &&
    (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1");

  const catalogDefs = useLocalGhProxy
    ? DEFAULT_WEB_CATALOG.map((entry) => ({
        ...entry,
        artifacts: entry.artifacts.map((art) => ({
          ...art,
          url: art.url.startsWith(GH_RELEASE_PREFIX)
            ? `/gh-models/${art.url.slice(GH_RELEASE_PREFIX.length)}`
            : art.url,
        })),
      }))
    : DEFAULT_WEB_CATALOG;

  const engine = new NioWebEngine({
    catalog: catalogDefs,
    webGpuRunner: new NioWebGpuRunner(),
    wasmOptions: {
      wllamaFactory: async (paths) => {
        const { Wllama } = await import("@wllama/wllama");
        return new Wllama({
          "single-thread/wllama.wasm":
            paths["single-thread/wllama.wasm"] ?? "/wasm/single-thread/wllama.wasm",
          "multi-thread/wllama.wasm":
            paths["multi-thread/wllama.wasm"] ?? "/wasm/multi-thread/wllama.wasm",
        });
      },
    },
  });

  const devicePref = ref<DevicePref>("gpu");
  const selectedLora = ref<string>("");

  const capabilities = ref<BrowserCapabilities | null>(null);
  const catalog = ref<CatalogEntry[]>([]);
  const loadedModel = ref<LoadedModel | null>(null);
  const memories = ref<MemoryEntry[]>([]);
  const pullProgress = ref<PullProgress | null>(null);
  const isBusy = ref(false);
  const elapsedSec = ref(0);
  const currentRamMb = ref<number>(0);
  const peakRamMb = ref<number>(0);
  const statusText = ref("Initializing Nio Web SDK...");
  const errorText = ref<string | null>(null);
  const messages = ref<ChatMessage[]>([]);
  let activeAbort: AbortController | null = null;
  let elapsedTimer: ReturnType<typeof setInterval> | null = null;

  function startTimer() {
    stopTimer();
    elapsedSec.value = 0;
    const started = Date.now();
    elapsedTimer = setInterval(() => {
      elapsedSec.value = Math.floor((Date.now() - started) / 1000);
    }, 500);
  }

  function stopTimer() {
    if (elapsedTimer !== null) {
      clearInterval(elapsedTimer);
      elapsedTimer = null;
    }
  }

  function persist() {
    savePersistedSession({
      activeTierId: loadedModel.value?.tierId ?? null,
      messages: messages.value,
    });
  }

  async function refreshCatalogAndMemories() {
    catalog.value = await engine.catalog();
    memories.value = await engine.memories();
  }

  async function switchDevicePref(pref: DevicePref) {
    devicePref.value = pref;
    const activeId = loadedModel.value?.tierId;
    await engine.init("nio-web-models", pref);
    if (activeId) {
      await pullAndLoad(activeId);
    }
  }

  async function init(pref: DevicePref = "gpu") {
    devicePref.value = pref;
    errorText.value = null;
    await engine.init("nio-web-models", pref);
    capabilities.value = await engine.capabilities();
    await refreshCatalogAndMemories();

    const saved = loadPersistedSession();
    messages.value = saved.messages;

    if (saved.activeTierId) {
      const installed = catalog.value.find(
        (c) => c.id === saved.activeTierId && c.installed
      );
      if (installed) {
        isBusy.value = true;
        startTimer();
        statusText.value = `Restoring session (${installed.id})...`;
        try {
          loadedModel.value = await engine.load(installed.id);
          statusText.value = `Session restored — ${loadedModel.value.tierId} on ${loadedModel.value.backend}`;
          return;
        } catch (err) {
          errorText.value = err instanceof Error ? err.message : String(err);
        } finally {
          stopTimer();
          isBusy.value = false;
        }
      }
    }

    statusText.value = "Ready — choose a model tier to pull & load.";
  }

  async function pullAndLoad(tierId: string, lora?: string) {
    errorText.value = null;
    isBusy.value = true;
    startTimer();
    try {
      statusText.value = `Pulling ${tierId}...`;
      const pullRes = await engine.pull(tierId, (prog) => {
        pullProgress.value = prog;
      });
      pullProgress.value = null;
      statusText.value = `Loading ${tierId} (${pullRes.storageKind})...`;
      loadedModel.value = await engine.load(tierId, lora);
      await refreshCatalogAndMemories();
      persist();
      void sampleRam();
      statusText.value = `Loaded ${loadedModel.value.tierId} on ${loadedModel.value.backend}`;
    } catch (err) {
      errorText.value = err instanceof Error ? err.message : String(err);
      statusText.value = "Error";
    } finally {
      stopTimer();
      isBusy.value = false;
      pullProgress.value = null;
    }
  }

  async function unload() {
    await engine.unload();
    loadedModel.value = null;
    persist();
    void sampleRam();
    statusText.value = "Model unloaded.";
  }

  function clearSession() {
    messages.value = [];
    persist();
  }

  function stopGeneration() {
    activeAbort?.abort();
    activeAbort = null;
  }

  async function sendPrompt(prompt: string, opts?: { temperature?: number; maxTokens?: number }) {
    const trimmed = prompt.trim();
    if (!trimmed || isBusy.value) return;
    errorText.value = null;
    isBusy.value = true;
    startTimer();
    activeAbort = new AbortController();

    const history: ChatTurn[] = messages.value
      .filter((m) => (m.role === "user" ? m.content : m.answer || m.content).trim().length > 0)
      .map((m) => ({
        role: m.role,
        content: m.role === "user" ? m.content : (m.answer || m.content),
      }));

    const userMsg: ChatMessage = {
      id: Date.now(),
      role: "user",
      content: trimmed,
    };
    const assistantMsg: ChatMessage = {
      id: Date.now() + 1,
      role: "assistant",
      content: "",
      think: "",
      answer: "",
    };
    messages.value.push(userMsg, assistantMsg);
    const reactiveAssistant = messages.value[messages.value.length - 1]!;
    persist();

    const t0 = performance.now();
    let tFirst: number | null = null;
    let tokenCount = 0;

    try {
      const summary = await engine.generateStream(
        trimmed,
        {
          temperature: opts?.temperature ?? 0.2,
          maxTokens: opts?.maxTokens ?? 512,
          useMemory: true,
          history,
          signal: activeAbort.signal,
          onStage: (stage) => {
            statusText.value = stage;
          },
        },
        (tok) => {
          const now = performance.now();
          if (tFirst === null) tFirst = now;
          tokenCount += 1;
          reactiveAssistant.content += tok;
          const parts = splitThink(reactiveAssistant.content);
          reactiveAssistant.think = parts.think;
          reactiveAssistant.answer = parts.answer;
          const decodeSec = Math.max((now - tFirst) / 1000, 0.001);
          const decodeRate = (Math.max(tokenCount - 1, 1) / decodeSec).toFixed(1);
          statusText.value = `Streaming (${tokenCount} tok · ${decodeRate} tok/s)...`;
        }
      );
      const tEnd = performance.now();
      const elapsedTotal = Math.max((tEnd - t0) / 1000, 0.001);
      const ttftSec = ((tFirst ?? tEnd) - t0) / 1000;
      const decodeSec = tFirst !== null ? Math.max((tEnd - tFirst) / 1000, 0.001) : elapsedTotal;
      const decodeTokens = tokenCount > 1 ? tokenCount - 1 : tokenCount;
      const decodeTokPerSec = (decodeTokens / decodeSec).toFixed(1);
      if (!reactiveAssistant.content && !reactiveAssistant.answer) {
        reactiveAssistant.answer = "(stopped)";
      }
      const podTag = summary.routedPod ? ` (${summary.routedPod})` : "";
      const loraTag = summary.usedLora ? ` [+${summary.usedLora}]` : "";
      reactiveAssistant.meta = `${summary.tierId}${podTag}${loraTag} · ${summary.backend} · ${tokenCount} tok · ${decodeTokPerSec} tok/s · TTFT ${ttftSec.toFixed(1)}s · total ${elapsedTotal.toFixed(1)}s`;
      statusText.value = `Ready — ${loadedModel.value?.tierId ?? summary.tierId}`;
      await refreshCatalogAndMemories();
      persist();
    } catch (err) {
      errorText.value = err instanceof Error ? err.message : String(err);
      reactiveAssistant.answer = `Error: ${errorText.value}`;
      statusText.value = "Error";
      persist();
    } finally {
      stopTimer();
      activeAbort = null;
      isBusy.value = false;
    }
  }

  async function teach(trigger: string, fact: string) {
    if (!trigger.trim() || !fact.trim()) return;
    await engine.teach(trigger, fact);
    await refreshCatalogAndMemories();
  }

  let ramTimer: ReturnType<typeof setInterval> | null = null;
  let uaMemInFlight = false;
  let lastUaHeapMb: number | null = null;

  function applyRamSample(heapMb: number) {
    const entry = loadedModel.value
      ? catalog.value.find((c) => c.id === loadedModel.value?.tierId)
      : undefined;
    // Orca fleets keep only 1 pod resident at a time; approxSizeMb is total disk across 13 pods.
    const activeResidentMb = entry
      ? entry.family === "orca"
        ? Math.max(0, entry.recommendedRamMb - 120)
        : entry.approxSizeMb
      : 0;
    const runtimeOverheadMb = loadedModel.value ? 120 : 0;
    const totalMb =
      heapMb < activeResidentMb ? heapMb + activeResidentMb + runtimeOverheadMb : heapMb;
    currentRamMb.value = totalMb;
    peakRamMb.value = Math.max(peakRamMb.value, totalMb);
  }

  async function sampleRam() {
    const perf = performance as Performance & {
      measureUserAgentSpecificMemory?: () => Promise<{ bytes: number }>;
      memory?: { usedJSHeapSize: number };
    };
    const syncHeapMb = perf.memory?.usedJSHeapSize
      ? Math.round(perf.memory.usedJSHeapSize / (1024 * 1024))
      : lastUaHeapMb ?? 0;
    applyRamSample(syncHeapMb);

    if (
      !uaMemInFlight &&
      typeof perf.measureUserAgentSpecificMemory === "function" &&
      globalThis.crossOriginIsolated
    ) {
      uaMemInFlight = true;
      try {
        const res = await perf.measureUserAgentSpecificMemory();
        lastUaHeapMb = Math.round(res.bytes / (1024 * 1024));
        applyRamSample(lastUaHeapMb);
      } catch {
        // Ignore transient browser throttle
      } finally {
        uaMemInFlight = false;
      }
    }
  }

  onMounted(() => {
    void init("gpu");
    void sampleRam();
    ramTimer = setInterval(() => {
      void sampleRam();
    }, 2000);
  });

  return {
    capabilities,
    catalog,
    devicePref,
    selectedLora,
    loadedModel,
    memories,
    pullProgress,
    isBusy,
    elapsedSec,
    currentRamMb,
    peakRamMb,
    statusText,
    errorText,
    messages,
    init,
    switchDevicePref,
    pullAndLoad,
    unload,
    clearSession,
    stopGeneration,
    sendPrompt,
    teach,
  };
}
