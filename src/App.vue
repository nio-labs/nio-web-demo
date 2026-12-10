<script setup lang="ts">
import { computed, nextTick, reactive, ref, watch } from "vue";
import { ORCA_PODS, OWL_FOLIOS, type CatalogEntry } from "@nio-labs/web-sdk";
import { useNioEngine } from "./composables/useNioEngine";
import { renderMarkdown } from "./utils/markdown";

const {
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
} = useNioEngine();

const promptInput = ref("");
const teachTrigger = ref("");
const teachFact = ref("");

const selectedTierByGroup = reactive<Record<string, string>>({
  orca: "orca-mini",
  mink: "mink-1.5b",
  owl: "owl",
  rhino: "rhino-flash",
  companion: "cheetah",
  lora: "mink_loras",
});

function groupKeyForEntry(entry: CatalogEntry): "orca" | "mink" | "owl" | "rhino" | "companion" | "lora" {
  if (entry.family === "orca") return "orca";
  if (entry.family === "mink") return "mink";
  if (entry.family === "owl" || entry.id === "owl-folios") return "owl";
  if (entry.family === "rhino") return "rhino";
  if (entry.family === "companion") return "companion";
  return "lora";
}

const groupedCatalog = computed(() => {
  const groups: Array<{
    key: "orca" | "mink" | "owl" | "rhino" | "companion" | "lora";
    label: string;
    items: CatalogEntry[];
  }> = [
    { key: "orca", label: "Orca", items: catalog.value.filter((c) => groupKeyForEntry(c) === "orca") },
    { key: "mink", label: "Mink", items: catalog.value.filter((c) => groupKeyForEntry(c) === "mink") },
    { key: "owl", label: "Owl", items: catalog.value.filter((c) => groupKeyForEntry(c) === "owl") },
    { key: "rhino", label: "Rhino", items: catalog.value.filter((c) => groupKeyForEntry(c) === "rhino") },
    {
      key: "companion",
      label: "Companions",
      items: catalog.value.filter((c) => groupKeyForEntry(c) === "companion"),
    },
    {
      key: "lora",
      label: "LoRA Packs",
      items: catalog.value.filter((c) => groupKeyForEntry(c) === "lora"),
    },
  ];
  return groups
    .filter((g) => g.items.length > 0)
    .map((g) => {
      const selId = selectedTierByGroup[g.key];
      const selected = g.items.find((i) => i.id === selId) ?? g.items[0]!;
      return { ...g, selected };
    });
});

watch(
  loadedModel,
  (m) => {
    if (!m) return;
    const entry = catalog.value.find((c) => c.id === m.tierId);
    if (!entry) return;
    selectedTierByGroup[groupKeyForEntry(entry)] = entry.id;
  },
  { immediate: true }
);

const configOpen = ref(false);
const inspectedTierId = ref<string | null>(null);
const configPanelEl = ref<HTMLDetailsElement | null>(null);

const activeConfigTierId = computed(() => inspectedTierId.value ?? loadedModel.value?.tierId ?? "");

const activeConfigCaps = computed(() => {
  const id = activeConfigTierId.value;
  if (!id) return modelConfigCaps.value;
  const isOrca = id.startsWith("orca-");
  const isMink = id.startsWith("mink");
  const isOwl = id.startsWith("owl");
  const isRhino = id.startsWith("rhino");
  const supportsThink =
    isOrca || isMink || isRhino || id === "beluga" || id === "rabbit" || id === "fox" || id === "tiger";
  return {
    isOrca,
    isMink,
    isOwl,
    isRhino,
    isCompanion: !isOrca && !isMink && !isOwl && !isRhino,
    supportsThink,
    supportsVerify: !isOwl,
    supportsPod: isOrca,
    supportsFolio: isOwl,
    supportsWeb: isOrca || isOwl,
    supportsMemory: isMink,
  };
});

async function openConfigFor(tierId: string) {
  inspectedTierId.value = tierId;
  configOpen.value = true;
}

const webGpuTooltip = computed(() => {
  const caps = capabilities.value;
  if (!caps) return "";
  if (caps.webGpu) return "WebGPU adapter ready";
  const reason = (caps as { webGpuReason?: string }).webGpuReason;
  switch (reason) {
    case "insecure-context":
      return "WebGPU requires https:// or http://localhost / http://127.0.0.1";
    case "no-navigator-gpu":
      return "navigator.gpu not exposed by this browser";
    case "no-adapter":
      return "navigator.gpu.requestAdapter() returned null — enable WebGPU + Vulkan in browser flags (e.g. brave://flags)";
    default:
      return "WebGPU unavailable; falling back to WASM SIMD";
  }
});

const pullPercent = computed(() => {
  if (!pullProgress.value || !pullProgress.value.totalBytes) return 0;
  return Math.min(
    100,
    Math.round((pullProgress.value.downloadedBytes / pullProgress.value.totalBytes) * 100)
  );
});

function formatMemory(mb: number | null): string {
  if (mb === null) return "0 MB";
  return mb >= 1024 ? `${(mb / 1024).toFixed(2)} GB` : `${mb} MB`;
}

async function onSend() {
  const text = promptInput.value;
  promptInput.value = "";
  await sendPrompt(text);
}

async function onTeach() {
  await teach(teachTrigger.value, teachFact.value);
  teachTrigger.value = "";
  teachFact.value = "";
}
</script>

<template>
  <div class="shell">
    <header class="topbar">
      <div>
        <h1>Nio Web Demo</h1>
        <p class="subtitle">Orca · Mink · Owl · Companions (135M–3B) running client-side via @nio-labs/web-sdk</p>
      </div>
      <div v-if="capabilities" class="caps">
        <span class="pill" :class="{ ok: capabilities.wasmSimd }">WASM SIMD</span>
        <span class="pill" :class="{ ok: capabilities.webGpu }" :title="webGpuTooltip">
          WebGPU {{ capabilities.webGpu ? "On" : "Off" }}
        </span>
        <span class="pill" :class="{ ok: capabilities.crossOriginIsolated }">
          COOP/COEP {{ capabilities.crossOriginIsolated ? "MT" : "1T" }}
        </span>
        <span class="pill" :class="{ ok: capabilities.opfs }">
          {{ capabilities.opfs ? "OPFS" : "IndexedDB" }}
        </span>
        <span v-if="loadedModel" class="pill ok">
          Active: {{ loadedModel.backend.toUpperCase() }}
        </span>
        <span class="pill ok">
          RAM {{ formatMemory(currentRamMb) }} · Peak {{ formatMemory(peakRamMb) }}
        </span>
      </div>
    </header>

    <div class="status-bar">
      <div class="status-left">
        <span v-if="isBusy" class="spinner" aria-hidden="true" />
        <span>{{ statusText }}<template v-if="isBusy && elapsedSec > 0"> ({{ elapsedSec }}s)</template></span>
      </div>
      <div class="status-actions">
        <select
          class="backend-select"
          :value="devicePref"
          :disabled="isBusy"
          @change="switchDevicePref(($event.target as HTMLSelectElement).value as 'auto' | 'gpu' | 'cpu')"
        >
          <option value="auto">Backend: Auto</option>
          <option value="gpu" :disabled="!capabilities?.webGpu">WebGPU (Nio)</option>
          <option value="cpu">WASM SIMD (wllama)</option>
        </select>
        <button v-if="loadedModel" class="btn-secondary" :disabled="isBusy" @click="unload">
          Unload {{ loadedModel.tierId }}
        </button>
        <button class="btn-secondary" :disabled="isBusy" title="Delete cached models from OPFS/IndexedDB" @click="clearCache">
          Clear Cache
        </button>
      </div>
    </div>

    <div v-if="pullProgress" class="progress-wrap">
      <div class="progress-label">
        Downloading {{ pullProgress.artifactId }} — {{ pullPercent }}%
      </div>
      <div class="progress-track">
        <div class="progress-fill" :style="{ width: pullPercent + '%' }" />
      </div>
    </div>

    <div v-if="errorText" class="error-banner">{{ errorText }}</div>

    <main class="grid">
      <section class="panel">
        <div class="section-head">
          <h2>Sessions</h2>
          <button class="btn-secondary btn-xs" :disabled="isBusy" @click="createSession">
            + New
          </button>
        </div>
        <div class="session-list">
          <div
            v-for="s in sessions"
            :key="s.id"
            class="session-item"
            :class="{ active: s.id === activeSessionId }"
            @click="switchSession(s.id)"
          >
            <div class="session-info">
              <span class="session-title">{{ s.title }}</span>
              <span class="session-meta">{{ s.messages.length }} msg{{ s.tierId ? ` · ${s.tierId}` : "" }}</span>
            </div>
            <button
              class="session-del"
              title="Delete session"
              :disabled="isBusy"
              @click.stop="deleteSession(s.id)"
            >
              ×
            </button>
          </div>
        </div>

        <h2 class="mt">Model Catalog</h2>
        <div class="lora-bar">
          <input
            v-model="selectedLora"
            placeholder="Optional LoRA / Owl Folio (e.g. rust, folio-kids, finance)"
          />
        </div>
        <div class="catalog-list">
          <div
            v-for="group in groupedCatalog"
            :key="group.key"
            class="card"
            :class="{ active: loadedModel?.tierId === group.selected.id }"
          >
            <div class="card-head">
              <strong>{{ group.label }}</strong>
              <span class="badge">{{ formatMemory(group.selected.approxSizeMb) }}</span>
            </div>
            <select
              v-model="selectedTierByGroup[group.key]"
              class="tier-select"
              :disabled="isBusy"
            >
              <option v-for="item in group.items" :key="item.id" :value="item.id">
                {{ item.name }}{{ item.installed ? " ✓" : "" }}
              </option>
            </select>
            <p class="desc">{{ group.selected.description }}</p>
            <div class="card-meta">
              <span>RAM: ~{{ formatMemory(group.selected.recommendedRamMb) }}</span>
              <span>{{ group.selected.preferredWebBackend }}</span>
              <span v-if="!group.selected.mobileCompatible" class="warn">Desktop</span>
            </div>
            <div class="card-actions">
              <button
                v-if="loadedModel?.tierId === group.selected.id"
                class="btn-secondary"
                :disabled="isBusy"
                @click="unload"
              >
                Unload
              </button>
              <button
                v-else
                class="btn-primary"
                :disabled="isBusy || group.selected.artifacts.length === 0"
                @click="
                  pullAndLoad(
                    group.selected.id,
                    group.selected.id.startsWith('mink') && genConfig.lora === 'no-loras'
                      ? undefined
                      : (selectedLora || (group.selected.id.startsWith('mink') && genConfig.lora !== 'auto' ? genConfig.lora : undefined))
                  )
                "
              >
                {{ group.selected.installed ? "Load" : "Pull & Load" }}
              </button>
              <button
                class="btn-icon"
                type="button"
                title="Model Config"
                aria-label="Model Config"
                @click="openConfigFor(group.selected.id)"
              >
                ⚙
              </button>
            </div>
          </div>
        </div>

        <details v-if="loadedModel" class="config-panel">
          <summary>Model Config ({{ loadedModel.tierId }})</summary>
          <div class="config-grid">
            <label class="cfg-field">
              <span>Max Tokens</span>
              <input v-model.number="genConfig.maxTokens" type="number" min="32" max="4096" step="64" />
            </label>
            <label class="cfg-field">
              <span>Temp</span>
              <input v-model.number="genConfig.temperature" type="number" min="0" max="1.5" step="0.1" />
            </label>
            <label v-if="modelConfigCaps.supportsPod" class="cfg-field cfg-full">
              <span>Orca Pod (--pod)</span>
              <select v-model="genConfig.pod">
                <option value="auto">auto (Lead router)</option>
                <option value="no-pods">no-pods (Lead only)</option>
                <option v-for="pod in ORCA_PODS" :key="pod" :value="pod">{{ pod }}</option>
              </select>
            </label>
            <label v-if="modelConfigCaps.supportsFolio" class="cfg-field cfg-full">
              <span>Owl Folio (--folio)</span>
              <select v-model="genConfig.folio">
                <option value="auto">auto (prompt router)</option>
                <option value="no-folios">no-folios (Base Owl only)</option>
                <option v-for="folio in OWL_FOLIOS" :key="folio" :value="folio">{{ folio }}</option>
              </select>
            </label>
            <label v-if="modelConfigCaps.supportsThink" class="cfg-check">
              <input v-model="genConfig.think" type="checkbox" />
              <span>--think</span>
            </label>
            <label v-if="modelConfigCaps.supportsVerify" class="cfg-check">
              <input v-model="genConfig.verify" type="checkbox" />
              <span>--verify</span>
            </label>
            <label v-if="modelConfigCaps.supportsVerify && genConfig.verify" class="cfg-field">
              <span>--retries</span>
              <input v-model.number="genConfig.retries" type="number" min="1" max="10" />
            </label>
            <label v-if="modelConfigCaps.supportsWeb" class="cfg-check">
              <input v-model="genConfig.useWeb" type="checkbox" />
              <span>--web</span>
            </label>
            <label v-if="modelConfigCaps.supportsMemory" class="cfg-field cfg-full">
              <span>Mink LoRA (--lora)</span>
              <select v-model="genConfig.lora">
                <option value="auto">auto (use LoRA bar)</option>
                <option value="no-loras">no-loras (Base Mink only)</option>
                <option value="rust">rust</option>
                <option value="python-async">python-async</option>
              </select>
            </label>
            <label v-if="modelConfigCaps.supportsMemory" class="cfg-check">
              <input v-model="genConfig.useMemory" type="checkbox" />
              <span>--memory</span>
            </label>
            <label v-if="modelConfigCaps.supportsMemory" class="cfg-field cfg-full">
              <span>Mink LoRA (--lora)</span>
              <select v-model="genConfig.lora">
                <option value="auto">auto (use LoRA bar)</option>
                <option value="no-loras">no-loras (Base Mink only)</option>
                <option value="rust">rust</option>
                <option value="python-async">python-async</option>
              </select>
            </label>
            <label v-if="modelConfigCaps.supportsMemory" class="cfg-check">
              <input v-model="genConfig.noScout" type="checkbox" />
              <span>--no-scout</span>
            </label>
            <label class="cfg-check">
              <input v-model="genConfig.verbose" type="checkbox" />
              <span>--verbose</span>
            </label>
          </div>
        </details>

        <template v-if="loadedModel?.tierId.startsWith('mink')">
          <h2 class="mt">Episodic Memory (/teach)</h2>
          <form class="teach-form" @submit.prevent="onTeach">
            <input v-model="teachTrigger" placeholder="Trigger (e.g. editor)" />
            <input v-model="teachFact" placeholder="Fact (e.g. Neovim)" />
            <button class="btn-secondary" type="submit">Teach</button>
          </form>
          <ul class="mem-list">
            <li v-for="m in memories" :key="m.id">
              <strong>{{ m.trigger }}:</strong> {{ m.content }}
            </li>
          </ul>
        </template>
      </section>

      <section class="panel chat-panel">
        <div class="chat-header">
          <h2>Chat</h2>
          <button
            v-if="messages.length > 0"
            class="btn-secondary"
            :disabled="isBusy"
            @click="clearSession"
          >
            New Chat
          </button>
        </div>
        <div class="messages">
          <div v-if="messages.length === 0" class="empty">
            Select a model on the left (try <strong>Orca XS</strong> or <strong>Mink XS</strong> on
            mobile, or <strong>Mink 1.5B</strong> on desktop WebGPU), then send a prompt.
          </div>
          <div v-for="(msg, idx) in messages" :key="msg.id" class="msg" :class="msg.role">
            <div class="msg-role">{{ msg.role === "user" ? "You" : "Nio" }}</div>
            <details v-if="msg.think" class="think-box" open>
              <summary>Thinking</summary>
              <pre>{{ msg.think }}</pre>
            </details>
            <div
              v-if="msg.role === 'assistant' && !msg.content && !msg.answer && isBusy && idx === messages.length - 1"
              class="thinking-loading"
            >
              <span class="spinner" aria-hidden="true" />
              <span>{{ statusText }} ({{ elapsedSec }}s)</span>
            </div>
            <div v-else-if="msg.role === 'user'" class="msg-body">{{ msg.content }}</div>
            <div
              v-else
              class="msg-body md-body"
              v-html="renderMarkdown(msg.answer || msg.content || '(stopped)')"
            />
            <div v-if="msg.meta" class="msg-meta">{{ msg.meta }}</div>
          </div>
        </div>

        <form class="composer" @submit.prevent="onSend">
          <input
            v-model="promptInput"
            :disabled="!loadedModel || isBusy"
            placeholder="Ask Nio anything... (or 'Remember that my favorite language is Rust')"
          />
          <button
            v-if="isBusy && loadedModel"
            class="btn-secondary"
            type="button"
            @click="stopGeneration"
          >
            Stop
          </button>
          <button v-else class="btn-primary" type="submit" :disabled="!loadedModel || isBusy">
            Send
          </button>
        </form>
      </section>
    </main>
    <div
      v-if="configOpen && activeConfigTierId"
      class="modal-backdrop"
      @click.self="configOpen = false"
    >
      <div class="modal-card" role="dialog" aria-modal="true" aria-label="Model Config">
        <div class="modal-head">
          <h3>Model Config · {{ activeConfigTierId }}</h3>
          <button class="modal-close" type="button" @click="configOpen = false">×</button>
        </div>
        <div class="config-grid">
          <label class="cfg-field">
            <span>Max Tokens</span>
            <input v-model.number="genConfig.maxTokens" type="number" min="32" max="4096" step="64" />
          </label>
          <label class="cfg-field">
            <span>Temp</span>
            <input v-model.number="genConfig.temperature" type="number" min="0" max="1.5" step="0.1" />
          </label>
          <label v-if="activeConfigCaps.supportsPod" class="cfg-field cfg-full">
            <span>Orca Pod (--pod)</span>
            <select v-model="genConfig.pod">
              <option value="auto">auto (Lead router)</option>
              <option value="no-pods">no-pods (Lead only)</option>
              <option v-for="pod in ORCA_PODS" :key="pod" :value="pod">{{ pod }}</option>
            </select>
          </label>
          <label v-if="activeConfigCaps.supportsFolio" class="cfg-field cfg-full">
            <span>Owl Folio (--folio)</span>
            <select v-model="genConfig.folio">
              <option value="auto">auto (prompt router)</option>
              <option value="no-folios">no-folios (Base Owl only)</option>
              <option v-for="folio in OWL_FOLIOS" :key="folio" :value="folio">{{ folio }}</option>
            </select>
          </label>
          <label v-if="activeConfigCaps.supportsThink" class="cfg-check">
            <input v-model="genConfig.think" type="checkbox" />
            <span>--think</span>
          </label>
          <label v-if="activeConfigCaps.supportsVerify" class="cfg-check">
            <input v-model="genConfig.verify" type="checkbox" />
            <span>--verify</span>
          </label>
          <label v-if="activeConfigCaps.supportsVerify && genConfig.verify" class="cfg-field">
            <span>--retries</span>
            <input v-model.number="genConfig.retries" type="number" min="1" max="10" />
          </label>
          <label v-if="activeConfigCaps.supportsWeb" class="cfg-check">
            <input v-model="genConfig.useWeb" type="checkbox" />
            <span>--web</span>
          </label>
          <label v-if="activeConfigCaps.supportsMemory" class="cfg-field cfg-full">
            <span>Mink LoRA (--lora)</span>
            <select v-model="genConfig.lora">
              <option value="auto">auto (use LoRA bar)</option>
              <option value="no-loras">no-loras (Base Mink only)</option>
              <option value="rust">rust</option>
              <option value="python-async">python-async</option>
            </select>
          </label>
          <label v-if="activeConfigCaps.supportsMemory" class="cfg-check">
            <input v-model="genConfig.useMemory" type="checkbox" />
            <span>--memory</span>
          </label>
          <label v-if="activeConfigCaps.supportsMemory" class="cfg-field cfg-full">
            <span>Mink LoRA (--lora)</span>
            <select v-model="genConfig.lora">
              <option value="auto">auto (use LoRA bar)</option>
              <option value="no-loras">no-loras (Base Mink only)</option>
              <option value="rust">rust</option>
              <option value="python-async">python-async</option>
            </select>
          </label>
          <label v-if="activeConfigCaps.supportsMemory" class="cfg-check">
            <input v-model="genConfig.noScout" type="checkbox" />
            <span>--no-scout</span>
          </label>
          <label class="cfg-check">
            <input v-model="genConfig.verbose" type="checkbox" />
            <span>--verbose</span>
          </label>
        </div>
        <div class="modal-foot">
          <button class="btn-primary" type="button" @click="configOpen = false">Done</button>
        </div>
      </div>
    </div>
  </div>
</template>
