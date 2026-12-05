<script setup lang="ts">
import { computed, ref } from "vue";
import { useNioEngine } from "./composables/useNioEngine";
import { renderMarkdown } from "./utils/markdown";

const {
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
  switchDevicePref,
  pullAndLoad,
  unload,
  clearSession,
  stopGeneration,
  sendPrompt,
  teach,
} = useNioEngine();

const promptInput = ref("");
const teachTrigger = ref("");
const teachFact = ref("");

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
        <p class="subtitle">Orca · Mink · Owl running client-side via @nio-labs/web-sdk</p>
      </div>
      <div v-if="capabilities" class="caps">
        <span class="pill" :class="{ ok: capabilities.wasmSimd }">WASM SIMD</span>
        <span class="pill" :class="{ ok: capabilities.webGpu }">
          WebGPU {{ capabilities.webGpu ? "On" : "Off" }}
        </span>
        <span class="pill" :class="{ ok: capabilities.crossOriginIsolated }">
          COOP/COEP {{ capabilities.crossOriginIsolated ? "MT" : "1T" }}
        </span>
        <span class="pill" :class="{ ok: capabilities.opfs }">
          {{ capabilities.opfs ? "OPFS" : "IndexedDB" }}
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
        <h2>Model Catalog</h2>
        <div class="lora-bar">
          <input
            v-model="selectedLora"
            placeholder="Optional LoRA / Owl Folio (e.g. rust, folio-kids, finance)"
          />
        </div>
        <div class="catalog-list">
          <div
            v-for="item in catalog"
            :key="item.id"
            class="card"
            :class="{ active: loadedModel?.tierId === item.id }"
          >
            <div class="card-head">
              <strong>{{ item.name }}</strong>
              <span class="badge">{{ formatMemory(item.approxSizeMb) }}</span>
            </div>
            <p class="desc">{{ item.description }}</p>
            <div class="card-meta">
              <span>RAM: ~{{ formatMemory(item.recommendedRamMb) }}</span>
              <span>{{ item.preferredWebBackend }}</span>
              <span v-if="!item.mobileCompatible" class="warn">Desktop</span>
            </div>
            <button
              v-if="loadedModel?.tierId === item.id"
              class="btn-secondary"
              :disabled="isBusy"
              @click="unload"
            >
              Unload
            </button>
            <button
              v-else
              class="btn-primary"
              :disabled="isBusy || item.artifacts.length === 0"
              @click="pullAndLoad(item.id, selectedLora || undefined)"
            >
              {{ item.installed ? "Load" : "Pull & Load" }}
            </button>
          </div>
        </div>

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
  </div>
</template>
