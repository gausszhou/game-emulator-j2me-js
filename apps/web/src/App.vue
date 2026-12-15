<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import SettingsPanel from "./components/SettingsPanel.vue";
import ToolIcon from "./components/ToolIcon.vue";
import { useEmulator } from "./emulator/useEmulator.ts";
import { useLibrary } from "./useLibrary.ts";
import { isSampleInstalled, type SampleGame } from "./samples.ts";
import { OsHost } from "./os/host.ts";
import { idbStorage } from "./os/idb.ts";
import { mapKey } from "./input.ts";
import type { AudioStyle } from "./emulator/audio.ts";
import type { FontRenderMode } from "./emulator/fontRender.ts";
import type { RenderFilter } from "./emulator/renderFilter.ts";
import { publicUrl } from "./publicUrl.ts";


const canvas = ref<HTMLCanvasElement | null>(null);
const fileInput = ref<HTMLInputElement | null>(null);
const libraryOpen = ref(
  new URLSearchParams(window.location.search).has("library") ||
    new URLSearchParams(window.location.search).has("store"),
);
const settingsOpen = ref(
  new URLSearchParams(window.location.search).has("settings") ||
    new URLSearchParams(window.location.search).has("keymap"),
);
const showHits = ref(
  new URLSearchParams(window.location.search).has("hits") ||
    localStorage.getItem("j2me:show-hits") === "1",
);
watch(
  showHits,
  (visible) => {
    document.documentElement.classList.toggle("show-hits", visible);
    localStorage.setItem("j2me:show-hits", visible ? "1" : "0");
  },
  { immediate: true },
);
const capture = new URLSearchParams(window.location.search).has("capture");
/**
 * OS 外壳模式（S3）：默认进入 Symbian 待机/菜单，拖入 JAR 变成「安装」。
 * `?os=0` 退回直接全屏运行；`?jar=` 仍保持快速试玩直达。
 */
const startupParams = new URLSearchParams(window.location.search);
const osMode = ref(
  startupParams.get("os") === "1" ||
    (startupParams.get("os") !== "0" && !startupParams.has("jar")),
);
const osCanvas = ref<HTMLCanvasElement | null>(null);
let osHost: OsHost | null = null;

const {
  status,
  paused,
  fps,
  fullscreenAvailable,
  zoom,
  gamepadConnected,
  midlets,
  selectedMidlet,
  start,
  dispose,
  togglePause,
  reset,
  audioStyle,
  setAudioStyle,
  renderFilter,
  setRenderFilter,
  fontRenderMode,
  setFontRenderMode,
  keyDown,
  keyUp,
  softKeyLeft,
  softKeyRight,
  screenshot,
  toggleFullscreen,
  selectMidlet,
  loadJar,
  running,
} = useEmulator(canvas);

const library = useLibrary({
  onPlay: (name, bytes) => {
    // OS 模式下拖入 JAR 是「安装」，不是「直接运行」。
    if (osMode.value && osHost) {
      void osHost.install(bytes);
      return;
    }
    loadJar(name, bytes);
  },
  onError: (error) => {
    status.value = `错误：${error instanceof Error ? error.message : String(error)}`;
  },
});


function applyAudioStyle(style: AudioStyle): void {
  setAudioStyle(style);
  osHost?.setAudioStyle(style);
}

function applyRenderFilter(filter: RenderFilter): void {
  setRenderFilter(filter);
  osHost?.setRenderFilter(filter);
}

function applyFontRenderMode(mode: FontRenderMode): void {
  setFontRenderMode(mode);
  osHost?.setFontRenderMode(mode);
}

function openTasks(): void {
  osHost?.openTasks();
}

const deviceStyle = computed(() => ({ zoom: String(zoom.value) }));


/**
 * 应用商店条目。
 *
 * 清单放在 `public/samples.json` 而不是写死在这里：产品代码不许出现具体游戏名
 * （`packages/jvm/test/no-game-hacks.test.ts` 会拦），数据不是逻辑。
 *
 * 目标站没给 `Access-Control-Allow-Origin`，跨域会被浏览器拦下，
 * 所以失败要给出可操作的提示（换同源部署、或先下载再拖入），而不是只报 network error。
 */
const samples = ref<SampleGame[]>([]);
const sampleLoading = ref<string>("");
const sampleError = ref<string>("");

async function loadSampleCatalog(): Promise<void> {
  try {
    const response = await fetch(publicUrl("samples.json"));
    if (!response.ok) return;
    const data = (await response.json()) as { games?: SampleGame[] };
    samples.value = Array.isArray(data.games) ? data.games : [];
  } catch {
    // 没有清单就不显示在线条目，不影响正常使用
  }
}

/** 商店里的条目就是 samples.json 的全部应用。 */
const storeSamples = computed(() => samples.value);

async function playSample(sample: SampleGame): Promise<void> {
  if (sampleLoading.value) return;
  sampleLoading.value = sample.name;
  sampleError.value = "";
  try {
    const response = await fetch(encodeURI(sample.url));
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.length === 0) throw new Error("下载到的是空文件");
    if (osMode.value && osHost) {
      // 商店里已经点过一次安装，不再弹 S60 确认框；进度/结果页画在 Symbian 屏幕上，先收起应用商店避免遮挡。
      libraryOpen.value = false;
      const result = await osHost.install(bytes, { confirm: false });
      if (result === "failed" || result === "cancelled") return;
      await library.refresh();
    } else {
      await library.importGame(sample.name, bytes);
    }
    closeLibraryOnMobile();
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    sampleError.value =
      `「${sample.name}」载入失败：${reason}。` +
      "常见原因是服务器未允许跨域（CORS）——先把 JAR 下载到本地再拖进窗口即可。";
  } finally {
    sampleLoading.value = "";
  }
}

type KeypadGlyph = "globe" | "lock" | "tape" | "plus" | "mute";

interface KeypadKey {
  readonly label: string;
  readonly code: number;
  readonly legend?: string;
  readonly glyphs?: readonly KeypadGlyph[];
}

const keypad: KeypadKey[] = [
  { label: "1", code: 49, legend: "∞" },
  { label: "2", code: 50, legend: "abc" },
  { label: "3", code: 51, legend: "def" },
  { label: "4", code: 52, legend: "ghi" },
  { label: "5", code: 53, legend: "jkl" },
  { label: "6", code: 54, legend: "mno" },
  { label: "7", code: 55, legend: "pqrs" },
  { label: "8", code: 56, legend: "tuv" },
  { label: "9", code: 57, legend: "wxyz" },
  { label: "*", code: 42, glyphs: ["tape", "plus"] },
  { label: "0", code: 48, glyphs: ["globe"] },
  { label: "#", code: 35, glyphs: ["lock", "mute"] },
];

let repeatTimer: number | undefined;

function stopRepeat(): void {
  if (repeatTimer !== undefined) {
    window.clearTimeout(repeatTimer);
    window.clearInterval(repeatTimer);
    repeatTimer = undefined;
  }
}

function onPointerDown(event: PointerEvent): void {
  const target = (event.target as Element).closest<Element>("[data-key], [data-soft], [data-action]");
  if (!target) return;
  event.preventDefault();
  (target as Element & { setPointerCapture?: (id: number) => void }).setPointerCapture?.(event.pointerId);
  if (target.getAttribute("data-action") === "pause") {
    togglePause();
    return;
  }
  if (osMode.value && osHost) {
    // OS 模式下按键先给外壳：菜单导航/选择由它处理，应用视图下再透传给应用。
    const osKey = target.getAttribute("data-key") ?? undefined;
    if (osKey !== undefined) {
      osHost.handleKey(Number(osKey));
    } else if (target.getAttribute("data-soft") === "left") {
      osHost.handleKey(-6);
    } else if (target.getAttribute("data-soft") === "right") {
      osHost.handleKey(-7);
    }
    return;
  }

  const key = target.getAttribute("data-key") ?? undefined;
  if (key !== undefined) {
    keyDown(Number(key));
    stopRepeat();
    repeatTimer = window.setTimeout(() => {
      repeatTimer = window.setInterval(() => keyDown(Number(key)), 100);
    }, 400);
  } else if (target.getAttribute("data-soft") === "left") {
    softKeyLeft();
  } else if (target.getAttribute("data-soft") === "right") {
    softKeyRight();
  }
}

function onPointerUp(event: PointerEvent): void {
  stopRepeat();
  const target = (event.target as Element).closest("[data-key]");
  if (!target) return;
  const key = target.getAttribute("data-key") ?? undefined;
  if (key === undefined) return;
  if (osMode.value && osHost) {
    osHost.handleKeyUp(Number(key));
    return;
  }
  keyUp(Number(key));
}

function onPointerCancel(event: PointerEvent): void {
  stopRepeat();
  const target = (event.target as Element).closest("[data-key]");
  if (!target) return;
  const key = target.getAttribute("data-key") ?? undefined;
  if (key !== undefined) keyUp(Number(key));
}

function onOsKeyDown(event: KeyboardEvent): void {
  if (!osMode.value || !osHost) return;
  if (document.documentElement.classList.contains("settings-open")) return;
  // 只拦映射得到的键，避免抢走浏览器快捷键（刷新、开发者工具等）。
  const code = mapKey(event);
  if (code === undefined) return;
  event.preventDefault();
  if (event.repeat) return;
  osHost.handleKey(code);
}

function onOsKeyUp(event: KeyboardEvent): void {
  if (!osMode.value || !osHost) return;
  if (document.documentElement.classList.contains("settings-open")) return;
  const code = mapKey(event);
  if (code === undefined) return;
  event.preventDefault();
  osHost.handleKeyUp(code);
}

function onMidletChange(event: Event): void {
  selectMidlet(Number((event.target as HTMLSelectElement).value));
}

function pickFile(): void {
  if (!running.value) fileInput.value?.click();
}

function closeLibraryOnMobile(): void {
  if (window.matchMedia("(max-width: 760px)").matches) libraryOpen.value = false;
}

async function importFile(file: File): Promise<void> {
  if (osMode.value && osHost) {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const result = await osHost.install(bytes);
      if (result !== "failed" && result !== "cancelled") await library.refresh();
    } catch (error) {
      status.value = `错误：${error instanceof Error ? error.message : String(error)}`;
    }
    return;
  }
  void library.importFile(file);
}

function onFileChange(): void {
  const file = fileInput.value?.files?.[0];
  if (!file) return;
  void importFile(file);
  fileInput.value!.value = "";
}

function onDrop(event: DragEvent): void {
  const file = event.dataTransfer?.files?.[0];
  if (file) void importFile(file);
}

onMounted(() => {
  document.documentElement.classList.toggle("capture", capture);
  if (window.matchMedia("(pointer: coarse)").matches || navigator.maxTouchPoints > 0) {
    document.body.classList.add("has-touch");
  }
  if (osMode.value && osCanvas.value) {
    // OS 外壳模式：外壳自己画待机/菜单，应用在点图标后启动。
    osHost = new OsHost({
      canvas: osCanvas.value,
      storage: idbStorage,
      renderFilter: renderFilter.value,
      fontRenderMode: fontRenderMode.value,
      onFps: (value) => {
        fps.value = value;
      },
      onError: (error) => {
        status.value = `错误：${error instanceof Error ? error.message : String(error)}`;
      },
    });
    osHost.start();
    void osHost.load();
    // e2e 钩子：验收脚本用它在浏览器里装 JAR、启动应用、断言视图。
    // 只在 OS 模式下挂载，不影响普通模式。
    (window as unknown as { __os?: OsHost }).__os = osHost;
    window.addEventListener("keydown", onOsKeyDown);
    window.addEventListener("keyup", onOsKeyUp);
  } else {
    start();
  }
  void library.refresh();
  window.addEventListener("dragover", preventDefault);
  window.addEventListener("drop", onWindowDrop);
  void loadSampleCatalog();
});

onBeforeUnmount(() => {
  osHost?.stop();
  osHost = null;
  window.removeEventListener("keydown", onOsKeyDown);
  window.removeEventListener("keyup", onOsKeyUp);
  dispose();
  stopRepeat();
  window.removeEventListener("dragover", preventDefault);
  window.removeEventListener("drop", onWindowDrop);
});

function preventDefault(event: Event): void {
  event.preventDefault();
}

function onWindowDrop(event: DragEvent): void {
  event.preventDefault();
  onDrop(event);
}
</script>

<template>
  <main class="app" :class="{ 'app--capture': capture, 'app--library': libraryOpen }">
    <header class="toolbar">
      <div class="toolbar__actions">
        <select v-model.number="zoom" class="toolbar__zoom" aria-label="缩放倍率">
          <option :value="0.5">0.5×</option>
          <option :value="1">1×</option>
          <option :value="1.25">1.25×</option>
          <option :value="1.5">1.5×</option>
          <option :value="2">2×</option>
        </select>
        <button
          type="button"
          :aria-label="libraryOpen ? '关闭应用商店' : '应用商店'"
          :aria-expanded="libraryOpen"
          :aria-pressed="libraryOpen"
          title="应用商店"
          @click="libraryOpen = !libraryOpen; settingsOpen = false"
        >
          <ToolIcon name="store" />
        </button>
        <button v-if="osMode" type="button" aria-label="任务列表" title="任务列表" @click="openTasks">
          <ToolIcon name="tasks" />
        </button>
        <button
          type="button"
          :aria-label="settingsOpen ? '关闭设置' : '设置'"
          :aria-expanded="settingsOpen"
          :aria-pressed="settingsOpen"
          title="设置"
          @click="settingsOpen = !settingsOpen; libraryOpen = false"
        >
          <ToolIcon name="settings" />
        </button>
        <button type="button" :aria-label="paused ? '继续' : '暂停'" title="暂停" @click="togglePause">
          <ToolIcon :name="paused ? 'play' : 'pause'" />
        </button>
        <button type="button" aria-label="重置" title="重置" @click="reset"><ToolIcon name="reset" /></button>
        <button type="button" aria-label="截图" title="截图" @click="screenshot"><ToolIcon name="camera" /></button>
        <button v-if="fullscreenAvailable" type="button" aria-label="全屏" title="全屏" @click="toggleFullscreen">
          <ToolIcon name="fullscreen" />
        </button>
      </div>
    </header>

    <section
      class="device"
      :style="deviceStyle"
      aria-label="手机"
      @pointerdown="onPointerDown"
      @pointerup="onPointerUp"
      @pointercancel="onPointerCancel"
      @contextmenu.prevent
    >
      <div class="device__screen">
        <canvas v-if="osMode" ref="osCanvas" width="240" height="320" />
        <canvas v-else ref="canvas" width="240" height="320" @click="pickFile" />
      </div>

      <div class="device__keypad">
        <div class="keypad__top">
          <button type="button" class="key key--soft key--soft-left" data-soft="left" aria-label="左软键" title="左软键">
            <svg class="key__icon key__icon--dash" viewBox="0 0 40 10" aria-hidden="true">
              <path d="M4 5h32" />
            </svg>
          </button>

          <div class="device__dpad" aria-label="方向键">
            <button type="button" class="key key--up" data-key="-1" aria-label="上" title="上"></button>
            <button type="button" class="key key--left" data-key="-3" aria-label="左" title="左"></button>
            <button type="button" class="key key--fire" data-key="-5" aria-label="确认" title="确认"></button>
            <button type="button" class="key key--right" data-key="-4" aria-label="右" title="右"></button>
            <button type="button" class="key key--down" data-key="-2" aria-label="下" title="下"></button>
          </div>

          <button type="button" class="key key--soft key--soft-right" data-soft="right" aria-label="右软键" title="右软键">
            <svg class="key__icon key__icon--dash" viewBox="0 0 40 10" aria-hidden="true">
              <path d="M4 5h32" />
            </svg>
          </button>

          <button type="button" class="key key--call" data-key="-6" aria-label="呼叫" title="呼叫">
            <svg class="key__icon" viewBox="0 0 40 20" aria-hidden="true">
              <path d="M5 17.5v-4C5 9 10 6.3 20 6.3s15 2.7 15 7.2v4" />
            </svg>
          </button>
          <button type="button" class="key key--end" data-key="-7" aria-label="挂断" title="挂断">
            <svg class="key__icon" viewBox="0 0 40 20" aria-hidden="true">
              <path d="M6 11.5v-1.2c0-2.7 4.2-4.8 14-4.8s14 2.1 14 4.8v1.2" />
              <circle cx="20" cy="14.2" r="3.4" />
              <circle cx="20" cy="14.2" r="0.9" class="key__icon-dot" />
            </svg>
          </button>
        </div>

        <div class="device__numpad" aria-label="数字键">
          <button
            v-for="item in keypad"
            :key="item.code"
            type="button"
            class="key key--num"
            :data-key="item.code"
          >
            <span class="key__cap" :class="{ 'key__cap--text': item.legend }">
              <span class="key__num">{{ item.label }}</span>
              <span class="key__extra">
                <span v-if="item.legend" class="key__legend">{{ item.legend }}</span>
                <svg
                  v-for="glyph in item.glyphs ?? []"
                  :key="glyph"
                  class="key__glyph"
                  :class="{ 'key__glyph--globe': glyph === 'globe' }"
                  viewBox="0 0 24 24"
                  aria-hidden="true"
                >
                  <template v-if="glyph === 'globe'">
                    <circle cx="12" cy="8" r="5" />
                    <path d="M7 8h10M12 3c2 1.8 2 8.2 0 10M12 3c-2 1.8-2 8.2 0 10" />
                    <path d="M8 21h8" />
                  </template>
                  <template v-else-if="glyph === 'lock'">
                    <rect x="6" y="10" width="12" height="11" rx="2" />
                    <path d="M9 10V7.5a3 3 0 0 1 6 0V10" />
                  </template>
                  <template v-else-if="glyph === 'tape'">
                    <circle cx="7" cy="12" r="3.2" />
                    <circle cx="17" cy="12" r="3.2" />
                    <path d="M7 15.2h10" />
                  </template>
                  <template v-else-if="glyph === 'plus'">
                    <path d="M12 4v16M4 12h16" />
                  </template>
                  <template v-else>
                    <path d="M6 17h12l-1.5-2.5V10a4.5 4.5 0 0 0-9 0v4.5z" />
                    <path d="M4 4l16 16M10 20h4" />
                  </template>
                </svg>
              </span>
            </span>
          </button>
        </div>
      </div>

      <div class="device__chin">
        <span class="device__mic" aria-hidden="true"></span>
      </div>
    </section>

    <p v-if="status" class="status" aria-live="polite">{{ status }}</p>
    <p class="debug">
      FPS {{ fps }} · 屏幕 240×320 · 缩放 {{ zoom }}× · 手柄{{ gamepadConnected ? "已连接" : "未连接" }}
    </p>

    <div v-if="libraryOpen" class="library-backdrop" @click="libraryOpen = false" />

    <section v-if="libraryOpen" class="library library--store" aria-label="应用商店">
      <header class="library__head">
        <span>应用商店</span>
        <button type="button" class="library__close" aria-label="关闭应用商店" @click="libraryOpen = false">✕</button>
      </header>
      <ul class="library__list">
        <li v-for="sample in storeSamples" :key="sample.url">
          <span class="library__name">{{ sample.name }}</span>
          <button
            type="button"
            :data-sample="sample.name"
            :disabled="sampleLoading !== '' || isSampleInstalled(sample, library.games.value)"
            @click="playSample(sample)"
          >
            {{
              sampleLoading === sample.name
                ? "安装中…"
                : isSampleInstalled(sample, library.games.value)
                  ? "已安装"
                  : "安装"
            }}
          </button>
        </li>
      </ul>
      <p v-if="sampleError" class="library__error" role="alert">{{ sampleError }}</p>
      <p v-if="storeSamples.length === 0" class="library__empty">
        {{ library.unavailable.value ? "应用商店不可用" : "应用商店暂无可安装应用" }}
      </p>
    </section>

    <select
      v-if="midlets.length > 1"
      class="picker"
      aria-label="选择 MIDlet"
      :value="selectedMidlet"
      @change="onMidletChange"
    >
      <option v-for="(name, index) in midlets" :key="index" :value="index">{{ name }}</option>
    </select>

    <SettingsPanel
      v-model:show-hits="showHits"
      :audio-style="audioStyle"
      :render-filter="renderFilter"
      :font-render-mode="fontRenderMode"
      :open="settingsOpen"
      @close="settingsOpen = false"
      @update:audio-style="applyAudioStyle"
      @update:render-filter="applyRenderFilter"
      @update:font-render-mode="applyFontRenderMode"
    />

    <input ref="fileInput" type="file" accept=".jar" hidden @change="onFileChange" />
  </main>
</template>
