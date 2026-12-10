import { computed, onMounted, reactive, ref } from "vue";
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

export interface ChatSession {
  id: string;
  title: string;
  tierId: string | null;
  updatedAt: number;
  messages: ChatMessage[];
}

interface PersistedSessionStore {
  activeSessionId: string;
  sessions: ChatSession[];
}

const LEGACY_SESSION_KEY = "nio_web_demo_session_v1";
const SESSIONS_KEY = "nio_web_demo_sessions_v2";

function makeSessionId(): string {
  return `s_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
}

function deriveSessionTitle(msgs: ChatMessage[]): string {
  const firstUser = msgs.find((m) => m.role === "user" && m.content.trim().length > 0);
  if (!firstUser) return "New Chat";
  const text = firstUser.content.trim().replace(/\s+/g, " ");
  return text.length > 36 ? `${text.slice(0, 36)}...` : text;
}

function createEmptySession(tierId: string | null = null): ChatSession {
  return {
    id: makeSessionId(),
    title: "New Chat",
    tierId,
    updatedAt: Date.now(),
    messages: [],
  };
}

function loadSessionStore(): PersistedSessionStore {
  try {
    const rawV2 = localStorage.getItem(SESSIONS_KEY);
    if (rawV2) {
      const parsed = JSON.parse(rawV2) as Partial<PersistedSessionStore>;
      if (Array.isArray(parsed.sessions) && parsed.sessions.length > 0) {
        const valid = parsed.sessions.filter(
          (s): s is ChatSession =>
            Boolean(s && typeof s.id === "string" && Array.isArray(s.messages))
        );
        if (valid.length > 0) {
          const activeId =
            typeof parsed.activeSessionId === "string" &&
            valid.some((s) => s.id === parsed.activeSessionId)
              ? parsed.activeSessionId
              : valid[0]!.id;
          return { activeSessionId: activeId, sessions: valid };
        }
      }
    }
    const rawV1 = localStorage.getItem(LEGACY_SESSION_KEY);
    if (rawV1) {
      const legacy = JSON.parse(rawV1) as { activeTierId?: string | null; messages?: ChatMessage[] };
      const msgs = Array.isArray(legacy.messages) ? legacy.messages : [];
      const migrated: ChatSession = {
        id: makeSessionId(),
        title: deriveSessionTitle(msgs),
        tierId: typeof legacy.activeTierId === "string" ? legacy.activeTierId : null,
        updatedAt: Date.now(),
        messages: msgs,
      };
      return { activeSessionId: migrated.id, sessions: [migrated] };
    }
  } catch {
    // Ignore parse errors
  }
  const initial = createEmptySession();
  return { activeSessionId: initial.id, sessions: [initial] };
}

function saveSessionStore(store: PersistedSessionStore) {
  try {
    localStorage.setItem(SESSIONS_KEY, JSON.stringify(store));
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
  const isLocalhost =
    typeof window !== "undefined" &&
    (window.location.hostname === "localhost" || window.location.hostname === "127.0.0.1");
  const envProxyBase = (import.meta.env.VITE_MODEL_PROXY_BASE as string | undefined)?.replace(/\/+$/, "");
  const modelProxyBase = isLocalhost ? "/gh-models" : envProxyBase;

  const catalogDefs = modelProxyBase
    ? DEFAULT_WEB_CATALOG.map((entry) => ({
        ...entry,
        artifacts: entry.artifacts.map((art) => ({
          ...art,
          url: art.url.startsWith(GH_RELEASE_PREFIX)
            ? `${modelProxyBase}/${art.url.slice(GH_RELEASE_PREFIX.length)}`
            : art.url,
        })),
      }))
    : DEFAULT_WEB_CATALOG;

  const wasmBase = isLocalhost
    ? "/wasm"
    : "https://cdn.jsdelivr.net/npm/@wllama/wllama@2.3.5/esm";

  const engine = new NioWebEngine({
    catalog: catalogDefs,
    webGpuRunner: new NioWebGpuRunner(),
    wasmOptions: {
      wllamaFactory: async (paths) => {
        const { Wllama } = await import("@wllama/wllama");
        return new Wllama({
          "single-thread/wllama.wasm":
            paths["single-thread/wllama.wasm"] ?? `${wasmBase}/single-thread/wllama.wasm`,
          "multi-thread/wllama.wasm":
            paths["multi-thread/wllama.wasm"] ?? `${wasmBase}/multi-thread/wllama.wasm`,
        });
      },
    },
  });

  const devicePref = ref<DevicePref>("auto");
  const selectedLora = ref<string>("");

  const genConfig = reactive({
    maxTokens: 512,
    temperature: 0.2,
    topP: 0.9,
    think: false,
    verify: false,
    retries: 3,
    pod: "auto",
    folio: "auto",
    lora: "auto",
    noScout: false,
    useWeb: true,
    useMemory: true,
    verbose: false,
  });

  const modelConfigCaps = computed(() => {
    const id = loadedModel.value?.tierId ?? "";
    const isOrca = id.startsWith("orca-");
    const isMink = id.startsWith("mink");
    const isOwl = id.startsWith("owl");
    const isRhino = id.startsWith("rhino");
    const isCompanion = !isOrca && !isMink && !isOwl && !isRhino && id.length > 0;
    const supportsThink =
      isOrca ||
      isMink ||
      isRhino ||
      id === "beluga" ||
      id === "rabbit" ||
      id === "fox" ||
      id === "tiger";
    return {
      isOrca,
      isMink,
      isOwl,
      isRhino,
      isCompanion,
      supportsThink,
      supportsVerify: !isOwl,
      supportsPod: isOrca,
      supportsFolio: isOwl,
      supportsWeb: isOrca || isOwl,
      supportsMemory: isMink,
    };
  });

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
  const initialStore = loadSessionStore();
  const sessions = ref<ChatSession[]>(initialStore.sessions);
  const activeSessionId = ref<string>(initialStore.activeSessionId);
  const messages = ref<ChatMessage[]>(
    initialStore.sessions.find((s) => s.id === initialStore.activeSessionId)?.messages ?? []
  );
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
    const idx = sessions.value.findIndex((s) => s.id === activeSessionId.value);
    if (idx !== -1) {
      const cur = sessions.value[idx]!;
      sessions.value[idx] = {
        ...cur,
        title: deriveSessionTitle(messages.value),
        tierId: loadedModel.value?.tierId ?? cur.tierId,
        updatedAt: Date.now(),
        messages: messages.value,
      };
    }
    saveSessionStore({
      activeSessionId: activeSessionId.value,
      sessions: sessions.value,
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

  async function init(pref?: DevicePref) {
    errorText.value = null;
    await engine.init("nio-web-models", pref ?? "auto");
    const caps = await engine.capabilities();
    capabilities.value = caps;
    const resolvedPref: DevicePref =
      pref === "cpu" ? "cpu" : caps.webGpu ? "gpu" : "auto";
    await engine.init("nio-web-models", resolvedPref);
    devicePref.value = resolvedPref;
    await refreshCatalogAndMemories();

    const active = sessions.value.find((s) => s.id === activeSessionId.value);
    messages.value = active ? [...active.messages] : [];
    const restoreTierId = active?.tierId ?? null;

    if (restoreTierId) {
      const installed = catalog.value.find(
        (c) => c.id === restoreTierId && c.installed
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

  function createSession() {
    if (isBusy.value) return;
    persist();
    const fresh = createEmptySession(loadedModel.value?.tierId ?? null);
    sessions.value = [fresh, ...sessions.value];
    activeSessionId.value = fresh.id;
    messages.value = [];
    persist();
  }

  function switchSession(id: string) {
    if (isBusy.value || id === activeSessionId.value) return;
    const target = sessions.value.find((s) => s.id === id);
    if (!target) return;
    persist();
    activeSessionId.value = target.id;
    messages.value = [...target.messages];
    saveSessionStore({
      activeSessionId: activeSessionId.value,
      sessions: sessions.value,
    });
  }

  function deleteSession(id: string) {
    if (isBusy.value) return;
    const remaining = sessions.value.filter((s) => s.id !== id);
    if (remaining.length === 0) {
      const fresh = createEmptySession(loadedModel.value?.tierId ?? null);
      sessions.value = [fresh];
      activeSessionId.value = fresh.id;
      messages.value = [];
    } else {
      sessions.value = remaining;
      if (activeSessionId.value === id) {
        activeSessionId.value = remaining[0]!.id;
        messages.value = [...remaining[0]!.messages];
      }
    }
    saveSessionStore({
      activeSessionId: activeSessionId.value,
      sessions: sessions.value,
    });
  }

  function clearSession() {
    messages.value = [];
    persist();
  }

  async function clearCache() {
    if (isBusy.value) return;
    isBusy.value = true;
    errorText.value = null;
    try {
      await unload();
      if (typeof navigator !== "undefined" && navigator.storage?.getDirectory) {
        const root = await navigator.storage.getDirectory();
        await root.removeEntry("nio-web-models", { recursive: true }).catch(() => {});
      }
      if (typeof indexedDB !== "undefined") {
        await new Promise<void>((resolve) => {
          const req = indexedDB.deleteDatabase("nio-web-models");
          req.onsuccess = () => resolve();
          req.onerror = () => resolve();
          req.onblocked = () => resolve();
        });
      }
      await refreshCatalogAndMemories();
      statusText.value = "Cleared cached models";
    } catch (err) {
      errorText.value = err instanceof Error ? err.message : String(err);
    } finally {
      isBusy.value = false;
    }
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
          temperature:
            opts?.temperature ??
            (modelConfigCaps.value.isOwl && genConfig.temperature === 0.2
              ? undefined
              : genConfig.temperature),
          maxTokens: opts?.maxTokens ?? genConfig.maxTokens,
          topP: genConfig.topP,
          think: modelConfigCaps.value.supportsThink ? genConfig.think : undefined,
          verify: modelConfigCaps.value.supportsVerify ? genConfig.verify : false,
          retries: genConfig.retries,
          pod: modelConfigCaps.value.supportsPod ? genConfig.pod : undefined,
          folio: modelConfigCaps.value.supportsFolio ? genConfig.folio : undefined,
          lora:
            modelConfigCaps.value.supportsMemory && genConfig.lora !== "auto"
              ? genConfig.lora
              : undefined,
          noScout: modelConfigCaps.value.supportsMemory ? genConfig.noScout : undefined,
          useWeb: modelConfigCaps.value.supportsWeb ? genConfig.useWeb : false,
          useMemory: modelConfigCaps.value.supportsMemory ? genConfig.useMemory : false,
          verbose: genConfig.verbose,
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
      const healTag = summary.healed ? " · healed" : "";
      const verboseTag = genConfig.verbose && genConfig.think ? " · think" : "";
      reactiveAssistant.meta = `${summary.tierId}${podTag}${loraTag}${healTag}${verboseTag} · ${summary.backend} · ${tokenCount} tok · ${decodeTokPerSec} tok/s · TTFT ${ttftSec.toFixed(1)}s · total ${elapsedTotal.toFixed(1)}s`;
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
    // Orca/Rhino fleets keep active pods/herds resident rather than all specialists at once.
    const activeResidentMb = entry
      ? entry.family === "orca" || entry.family === "rhino"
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
    void init();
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
    genConfig,
    modelConfigCaps,
    loadedModel,
    memories,
    pullProgress,
    isBusy,
    elapsedSec,
    currentRamMb,
    peakRamMb,
    statusText,
    errorText,
    sessions,
    activeSessionId,
    messages,
    init,
    switchDevicePref,
    pullAndLoad,
    unload,
    clearCache,
    createSession,
    switchSession,
    deleteSession,
    clearSession,
    stopGeneration,
    sendPrompt,
    teach,
  };
}
