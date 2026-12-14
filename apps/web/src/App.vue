<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import ButtonShapes from "./components/ButtonShapes.vue";
import SvgButtons from "./components/SvgButtons.vue";
import SvgButtonsNgage from "./components/SvgButtonsNgage.vue";
import KeymapPanel from "./components/KeymapPanel.vue";
import ToolIcon from "./components/ToolIcon.vue";
import ThemeFrame from "./components/ThemeFrame.vue";
import { useEmulator } from "./emulator/useEmulator.ts";
import { DEFAULT_THEME, LISTED_THEMES, findTheme } from "./layouts/index.ts";
import { useLibrary } from "./useLibrary.ts";
import { OsHost } from "./os/host.ts";
import { idbStorage } from "./os/idb.ts";
import { mapKey } from "./input.ts";

const THEME_KEY = "j2me:theme";

const canvas = ref<HTMLCanvasElement | null>(null);
const fileInput = ref<HTMLInputElement | null>(null);
const libraryOpen = ref(new URLSearchParams(window.location.search).has("library"));
const keymapOpen = ref(new URLSearchParams(window.location.search).has("keymap"));
const showHits = ref(
  new URLSearchParams(window.location.search).has("hits") ||
    localStorage.getItem("j2me:show-hits") === "1",
);
const showSkin = ref(
  !new URLSearchParams(window.location.search).has("noskin") &&
    localStorage.getItem("j2me:show-skin") !== "0",
);

watch(
  showSkin,
  (visible) => {
    document.documentElement.classList.toggle("no-skin", !visible);
    localStorage.setItem("j2me:show-skin", visible ? "1" : "0");
  },
  { immediate: true },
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
/** OS 外壳模式（S3）：`?os=1` 进入 Symbian 待机/菜单，拖入 JAR 变成「安装」。 */
const osMode = ref(new URLSearchParams(window.location.search).get("os") === "1");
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
  resetZoom,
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

const theme = ref(readTheme());

function readTheme(): string {
  try {
    // URL 显式指定的主题不设限：`?theme=ngage` 仍可用来单独验证已下线的主题。
    const fromUrl = new URLSearchParams(window.location.search).get("theme");
    if (fromUrl) return findTheme(fromUrl)?.id ?? DEFAULT_THEME;
    // 本地记住的主题必须是下拉列表里还在的；否则（例如 N-Gage 下线后旧值还在）
    // 回落到默认主题，避免出现「下拉显示 Classic、机身却是 N-Gage」。
    const stored = localStorage.getItem(THEME_KEY);
    if (stored && LISTED_THEMES.some((option) => option.id === stored)) return stored;
    return DEFAULT_THEME;
  } catch {
    return DEFAULT_THEME;
  }
}

const brand = computed(() => findTheme(theme.value)?.brand ?? "J2ME");
const deviceStyle = computed(() => ({ zoom: String(zoom.value) }));

watch(theme, (value) => {
  try {
    localStorage.setItem(THEME_KEY, value);
  } catch {
    // 隐私模式：只在本次会话生效
  }
  resetZoom();
});

const keypad = [
  { label: "1", code: 49 },
  { label: "2", code: 50 },
  { label: "3", code: 51 },
  { label: "4", code: 52 },
  { label: "5", code: 53 },
  { label: "6", code: 54 },
  { label: "7", code: 55 },
  { label: "8", code: 56 },
  { label: "9", code: 57 },
  { label: "*", code: 42 },
  { label: "0", code: 48 },
  { label: "#", code: 35 },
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
  // 只拦映射得到的键，避免抢走浏览器快捷键（刷新、开发者工具等）。
  const code = mapKey(event);
  if (code === undefined) return;
  event.preventDefault();
  if (event.repeat) return;
  osHost.handleKey(code);
}

function onOsKeyUp(event: KeyboardEvent): void {
  if (!osMode.value || !osHost) return;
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

function onFileChange(): void {
  const file = fileInput.value?.files?.[0];
  if (!file) return;
  void library.importFile(file);
  fileInput.value!.value = "";
}

function onDrop(event: DragEvent): void {
  const file = event.dataTransfer?.files?.[0];
  if (file) void library.importFile(file);
}

onMounted(() => {
  document.documentElement.classList.toggle("capture", capture);
  if (window.matchMedia("(pointer: coarse)").matches || navigator.maxTouchPoints > 0) {
    document.body.classList.add("has-touch");
  }
  if (osMode.value && osCanvas.value) {
    // OS 外壳模式：外壳自己画待机/菜单，应用在点图标后启动。
    osHost = new OsHost({ canvas: osCanvas.value, storage: idbStorage });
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
        <select v-model="theme" class="toolbar__theme" aria-label="手机主题">
          <option v-for="option in LISTED_THEMES" :key="option.id" :value="option.id">{{ option.label }}</option>
        </select>
        <select v-model.number="zoom" class="toolbar__zoom" aria-label="缩放倍率">
          <option :value="0.5">0.5×</option>
          <option :value="1">1×</option>
          <option :value="1.25">1.25×</option>
          <option :value="1.5">1.5×</option>
          <option :value="2">2×</option>
        </select>
        <button
          type="button"
          :aria-label="libraryOpen ? '收起游戏库' : '游戏库'"
          :aria-expanded="libraryOpen"
          :aria-pressed="libraryOpen"
          title="游戏库"
          @click="libraryOpen = !libraryOpen; keymapOpen = false"
        >
          <ToolIcon name="library" />
        </button>
        <button
          type="button"
          :aria-expanded="keymapOpen"
          :aria-pressed="keymapOpen"
          aria-label="按键映射"
          title="按键映射"
          @click="keymapOpen = !keymapOpen; libraryOpen = false"
        >
          <ToolIcon name="keyboard" />
        </button>
        <button
          type="button"
          :aria-pressed="showSkin"
          :aria-label="showSkin ? '隐藏机身图片' : '显示机身图片'"
          :title="showSkin ? '隐藏机身图片' : '显示机身图片'"
          @click="showSkin = !showSkin"
        >
          <ToolIcon name="skin" />
        </button>
        <button
          type="button"
          :aria-pressed="showHits"
          aria-label="显示按键响应区域"
          title="显示按键响应区域"
          @click="showHits = !showHits"
        >
          <ToolIcon name="hits" />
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
      :data-theme="theme"
      :style="deviceStyle"
      aria-label="手机"
      @pointerdown="onPointerDown"
      @pointerup="onPointerUp"
      @pointercancel="onPointerCancel"
      @contextmenu.prevent
    >
      <ThemeFrame :theme="theme" />
      <ButtonShapes />
      <SvgButtons v-if="theme === 'nokia216'" />
      <SvgButtonsNgage v-if="theme === 'ngage'" />
      <span class="device__brand">{{ brand }}</span>

      <div class="device__dpad" aria-label="方向键">
        <button type="button" class="key key--up" data-key="-1" aria-label="上">▲</button>
        <button type="button" class="key key--left" data-key="-3" aria-label="左">◀</button>
        <button type="button" class="key key--fire" data-key="-5" aria-label="确认">●</button>
        <button type="button" class="key key--right" data-key="-4" aria-label="右">▶</button>
        <button type="button" class="key key--down" data-key="-2" aria-label="下">▼</button>
      </div>

      <div class="device__screen">
        <canvas v-if="osMode" ref="osCanvas" width="240" height="320" />
        <canvas v-else ref="canvas" width="240" height="320" @click="pickFile" />
      </div>

      <button type="button" class="key key--menu" data-action="pause" aria-label="暂停">MENU</button>

      <div class="device__face" aria-label="功能键">
        <button type="button" class="key key--face key--x" data-key="-5" aria-label="X">X</button>
        <button type="button" class="key key--face key--y" data-key="-5" aria-label="Y">Y</button>
        <button type="button" class="key key--face key--a" data-key="-5" aria-label="A">A</button>
        <button type="button" class="key key--face key--b" data-key="-5" aria-label="B">B</button>
      </div>

      <div class="device__soft" aria-label="软键">
        <button type="button" class="key key--soft" data-soft="left" aria-label="左软键">L</button>
        <button type="button" class="key key--soft" data-soft="right" aria-label="右软键">R</button>
        <button type="button" class="key key--soft key--call" data-key="-6" aria-label="呼叫">☎</button>
        <button type="button" class="key key--soft key--end" data-key="-7" aria-label="挂断">✕</button>
      </div>

      <div class="device__numpad" aria-label="数字键">
        <button
          v-for="item in keypad"
          :key="item.code"
          type="button"
          class="key key--num"
          :data-key="item.code"
        >
          {{ item.label }}
        </button>
      </div>
    </section>

    <p class="status" aria-live="polite">{{ status }}</p>
    <p class="debug">
      FPS {{ fps }} · 屏幕 240×320 · 缩放 {{ zoom }}× · 手柄{{ gamepadConnected ? "已连接" : "未连接" }}
    </p>

    <div v-if="libraryOpen" class="library-backdrop" @click="libraryOpen = false" />

    <section v-if="libraryOpen" class="library" aria-label="游戏库">
      <header class="library__head">
        <span>游戏库</span>
        <button type="button" class="library__close" aria-label="关闭游戏库" @click="libraryOpen = false">✕</button>
      </header>
      <ul class="library__list">
        <li v-for="game in library.games.value" :key="game.id">
          <button type="button" :data-play="game.id" @click="library.play(game.id); closeLibraryOnMobile()">{{ game.name }}</button>
          <button type="button" @click="library.exportGame(game.id)">导出</button>
          <button type="button" @click="library.remove(game.id)">删除</button>
        </li>
      </ul>
      <p v-if="library.games.value.length === 0" class="library__empty">
        {{ library.unavailable.value ? "游戏库不可用" : "空" }}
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

    <KeymapPanel v-model:show-hits="showHits" :open="keymapOpen" @close="keymapOpen = false" />

    <input ref="fileInput" type="file" accept=".jar" hidden @change="onFileChange" />
  </main>
</template>
