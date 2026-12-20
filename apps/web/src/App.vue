<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";
import SettingsPanel from "./components/SettingsPanel.vue";
import KeymapPanel from "./components/KeymapPanel.vue";
import ErrorDialog from "./components/ErrorDialog.vue";
import ToolIcon from "./components/ToolIcon.vue";
import ServiceWorkerUpdateBar from "./components/ServiceWorkerUpdateBar.vue";
import { diagnostics } from "@gausszhou/j2me";
import { errorSummary, formatErrorReport, type ErrorDetails } from "./errorReport.ts";
import { useEmulator } from "./emulator/useEmulator.ts";
import { useLibrary } from "./useLibrary.ts";
import type { SampleGame } from "./samples.ts";
import type { OsHost } from "./os/host.ts";
import { idbStorage } from "./os/idb.ts";
import { mapKey } from "./input.ts";
import type { AudioStyle } from "./emulator/audio.ts";
import type { FontRenderMode } from "./emulator/fontRender.ts";
import type { FontSize } from "./emulator/fontSize.ts";
import type { GameSpeed } from "./emulator/gameSpeed.ts";
import type { LogicFrameRate } from "./emulator/logicFrameRate.ts";
import {
  initialEmulatorMode,
  modeSwitchUrl,
  saveEmulatorMode,
  type EmulatorMode,
} from "./emulator/emulatorMode.ts";
import type { RenderFilter } from "./emulator/renderFilter.ts";
import type { RendererMode } from "./emulator/rendererMode.ts";
import {
  deviceProfileFontSize,
  resolveDeviceProfile,
} from "./emulator/deviceProfile.ts";
import {
  loadDevicePosition,
  saveDevicePosition,
  type DevicePosition,
} from "./emulator/devicePosition.ts";
import { publicUrl } from "./publicUrl.ts";
import { waitForPixelFonts } from "./emulator/textPainter.ts";
import { syncVConsole } from "./emulator/vconsole.ts";
import { createBrowserNetworkRuntime } from "./emulator/network/index.ts";
import { serviceWorkerUpdateReady } from "./serviceWorker.ts";


const screenHost = ref<HTMLElement | null>(null);
const fileInput = ref<HTMLInputElement | null>(null);
const settingsOpen = ref(new URLSearchParams(window.location.search).has("settings"));
const keymapOpen = ref(new URLSearchParams(window.location.search).has("keymap"));
const screenOn = ref(true);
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
const showFps = ref(
  new URLSearchParams(window.location.search).has("fps") ||
    localStorage.getItem("j2me:show-fps") === "1",
);
watch(
  showFps,
  (visible) => {
    localStorage.setItem("j2me:show-fps", visible ? "1" : "0");
  },
  { immediate: true },
);
const showVConsole = ref(
  new URLSearchParams(window.location.search).has("vconsole") ||
    localStorage.getItem("j2me:show-vconsole") === "1",
);
watch(
  showVConsole,
  (visible) => {
    localStorage.setItem("j2me:show-vconsole", visible ? "1" : "0");
    syncVConsole(visible);
  },
  { immediate: true },
);
const showKeypad = ref(localStorage.getItem("j2me:show-keypad") !== "0");
watch(
  showKeypad,
  (visible) => {
    localStorage.setItem("j2me:show-keypad", visible ? "1" : "0");
  },
  { immediate: true },
);
const devicePosition = ref<DevicePosition>(loadDevicePosition());
watch(devicePosition, saveDevicePosition);
const capture = new URLSearchParams(window.location.search).has("capture");
/** 工具栏动作的短暂反馈：按钮本身只有图标，没有 toast 时用户不知道点没点上。 */
const toast = ref("");
let toastTimer: ReturnType<typeof setTimeout> | undefined;

function showToast(message: string): void {
  toast.value = message;
  if (toastTimer) clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    toast.value = "";
    toastTimer = undefined;
  }, 1800);
}
/**
 * OS 外壳模式（S3）：默认进入 Symbian 待机/菜单，拖入 JAR 变成「安装」。
 * `?os=0` 退回直接全屏运行；`?jar=` 仍保持快速试玩直达。
 */
const errorDetails = ref<ErrorDetails | null>(null);

/** 记录并弹出可复制的错误报告；相同错误不重复刷新弹窗内容。 */
function showError(error: unknown, context = "运行游戏"): void {
  const summary = errorSummary(error);
  if (errorDetails.value?.summary === summary && errorDetails.value.context === context) return;
  errorDetails.value = {
    summary,
    context,
    report: formatErrorReport(error, {
      context,
      diagnosticsText: diagnostics.dump(),
    }),
  };
  status.value = `错误：${summary}`;
}

function closeErrorDialog(): void {
  errorDetails.value = null;
}

const startupParams = new URLSearchParams(window.location.search);
const osMode = ref(initialEmulatorMode(window.location.search) === "os");
const osGameRunning = ref(false);
const osCanvas = ref<HTMLCanvasElement | null>(null);
let osHost: OsHost | null = null;
let unmounted = false;

const networkRuntime = createBrowserNetworkRuntime();

const {
  status,
  ifps,
  fullscreenAvailable,
  zoom,
  midlets,
  selectedMidlet,
  start,
  dispose,
  togglePause,
  audioStyle,
  volume,
  setAudioStyle,
  setVolume,
  renderFilter,
  setRenderFilter,
  rendererMode,
  setRendererMode,
  fontRenderMode,
  setFontRenderMode,
  fontSize,
  setFontSize,
  gameSpeed,
  setGameSpeed,
  logicFrameRate,
  setLogicFrameRate,
  deviceProfile,
  setDeviceProfile,
  keyDown,
  keyUp,
  softKeyLeft,
  softKeyRight,
  softKeyLeftUp,
  softKeyRightUp,
  hangup: hangupMidlet,
  screenshot,
  toggleFullscreen,
  selectMidlet,
  loadJar,
  running,
  canvas,
} = useEmulator(screenHost, {
  onError: (error) => showError(error, "运行游戏"),
  network: networkRuntime,
});

const activeProfile = computed(() => resolveDeviceProfile(deviceProfile.value));
const showUpdateBar = computed(
  () => serviceWorkerUpdateReady.value && !osGameRunning.value && !running.value,
);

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
    showError(error, "导入游戏");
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

function applyRendererMode(mode: RendererMode): void {
  setRendererMode(mode);
  osHost?.setRendererMode(mode);
}

function applyFontRenderMode(mode: FontRenderMode): void {
  setFontRenderMode(mode);
  osHost?.setFontRenderMode(mode);
}

function applyFontSize(size: FontSize): void {
  setFontSize(size);
  osHost?.setFontSize(size);
}

function applyGameSpeed(speed: GameSpeed): void {
  setGameSpeed(speed);
  osHost?.setGameSpeed(speed);
}

function applyLogicFrameRate(rate: LogicFrameRate): void {
  setLogicFrameRate(rate);
  osHost?.setLogicFrameRate(rate);
}

/**
 * 切换运行模式：先保存选择（点击当前模式也保存为默认，不重载），
 * 真正切换时去掉 URL 覆盖参数并替换当前历史记录后重载页面。
 */
function applyEmulatorMode(mode: EmulatorMode): void {
  saveEmulatorMode(mode);
  if ((mode === "os") === osMode.value) return;
  const target = modeSwitchUrl(window.location.href);
  if (target === window.location.href) window.location.reload();
  else window.location.replace(target);
}

function applyDeviceProfile(id: string): void {
  setDeviceProfile(id);
  osHost?.setDeviceProfile(id);
  const nextFontSize = deviceProfileFontSize(resolveDeviceProfile(id));
  if (fontSize.value !== nextFontSize) applyFontSize(nextFontSize);
}

function applyZoom(value: number): void {
  zoom.value = value;
}

function openTasks(): void {
  settingsOpen.value = false;
  keymapOpen.value = false;
  osHost?.openTasks();
}

function goHome(): void {
  settingsOpen.value = false;
  keymapOpen.value = false;
  if (!osHost) return;
  // 任务列表页的主页键改为清空全部任务；应用内仍挂起当前任务并回主菜单。
  if (osHost.shell.currentView === "tasks") {
    osHost.clearTasks();
    return;
  }
  if (osHost.goHome()) showToast("已转入后台运行");
}

/** 底部导航「返回」：复用右软键的返回/取消语义；待机页没有上一级。 */
function goBack(): void {
  settingsOpen.value = false;
  keymapOpen.value = false;
  if (!osMode.value || !osHost) return;
  if (osHost.shell.currentView === "standby") return;
  const code = activeProfile.value.softkeys.right;
  osHost.handleKey(code);
  osHost.handleKeyUp(code);
}

function toggleSettings(): void {
  settingsOpen.value = !settingsOpen.value;
  keymapOpen.value = false;
}

function toggleKeymap(): void {
  keymapOpen.value = !keymapOpen.value;
  settingsOpen.value = false;
}

function toggleScreen(): void {
  screenOn.value = !screenOn.value;
  showToast(screenOn.value ? "屏幕已点亮" : "屏幕已熄灭");
}

const VOLUME_LEVELS = [0, 20, 40, 60, 80, 100] as const;

/** 机身音量键：每按一次前进/后退一档，到边界后保持不动。 */
function stepVolume(direction: 1 | -1): void {
  const next =
    direction > 0
      ? VOLUME_LEVELS.find((level) => level > volume.value) ?? VOLUME_LEVELS[VOLUME_LEVELS.length - 1]
      : [...VOLUME_LEVELS].reverse().find((level) => level < volume.value) ?? VOLUME_LEVELS[0];
  if (next === volume.value) return;
  setVolume(next);
  osHost?.setVolume(next);
  showToast(next === 0 ? "已静音（0%）" : `音量 ${next}%`);
}

async function captureScreenshot(): Promise<void> {
  const target = osMode.value ? osCanvas.value : canvas.value;
  showToast((await screenshot(target)) ? "截图已保存" : "截图失败：没有可截图的画面");
}

async function requestFullscreen(): Promise<void> {
  const ok = await toggleFullscreen();
  showToast(ok ? (document.fullscreenElement ? "已进入全屏" : "已退出全屏") : "全屏不可用");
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
async function loadSampleCatalog(): Promise<void> {
  try {
    const response = await fetch(publicUrl("samples.json"));
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = (await response.json()) as { games?: SampleGame[] };
    osHost?.setStoreCatalog(Array.isArray(data.games) ? data.games : []);
  } catch {
    // 没有清单时商店显示不可用，不影响正常使用
    osHost?.setStoreCatalog([], true);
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
  const action = target.getAttribute("data-action");
  if (action === "pause") {
    togglePause();
    return;
  }
  if (action === "hangup") {
    if (osMode.value && osHost) {
      if (osHost.hangup()) showToast("已转入后台运行");
    } else {
      hangupMidlet();
    }
    return;
  }
  if (osMode.value && osHost) {
    // OS 模式下按键先给外壳：菜单导航/选择由它处理，应用视图下再透传给应用。
    const osKey = target.getAttribute("data-key") ?? undefined;
    if (osKey !== undefined) {
      osHost.handleKey(Number(osKey));
    } else if (target.getAttribute("data-soft") === "left") {
      osHost.handleKey(activeProfile.value.softkeys.left);
    } else if (target.getAttribute("data-soft") === "right") {
      osHost.handleKey(activeProfile.value.softkeys.right);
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

function releaseSoftKey(which: "left" | "right"): void {
  const code =
    which === "left"
      ? activeProfile.value.softkeys.left
      : activeProfile.value.softkeys.right;
  if (osMode.value && osHost) {
    osHost.handleKeyUp(code);
  } else if (which === "left") {
    softKeyLeftUp();
  } else {
    softKeyRightUp();
  }
}

function onPointerUp(event: PointerEvent): void {
  stopRepeat();
  const element = event.target as Element;
  const soft = element.closest("[data-soft]")?.getAttribute("data-soft");
  if (soft === "left" || soft === "right") {
    releaseSoftKey(soft);
    return;
  }
  const target = element.closest("[data-key]");
  if (!target) return;
  const key = target.getAttribute("data-key") ?? undefined;
  if (key === undefined) return;
  releaseKey(Number(key));
}

function releaseKey(key: number): void {
  if (osMode.value && osHost) osHost.handleKeyUp(key);
  else keyUp(key);
}

function onPointerCancel(event: PointerEvent): void {
  stopRepeat();
  const element = event.target as Element;
  const soft = element.closest("[data-soft]")?.getAttribute("data-soft");
  if (soft === "left" || soft === "right") {
    releaseSoftKey(soft);
    return;
  }
  const target = element.closest("[data-key]");
  if (!target) return;
  const key = target.getAttribute("data-key") ?? undefined;
  if (key !== undefined) releaseKey(Number(key));
}

function onOsKeyDown(event: KeyboardEvent): void {
  if (!osMode.value || !osHost) return;
  if (
    document.documentElement.classList.contains("settings-open") ||
    document.documentElement.classList.contains("keymap-open") ||
    document.documentElement.classList.contains("error-dialog-open")
  ) {
    return;
  }
  // 只拦映射得到的键，避免抢走浏览器快捷键（刷新、开发者工具等）。
  const code = mapKey(event);
  if (code === undefined) return;
  event.preventDefault();
  if (event.repeat) return;
  osHost.handleKey(code);
}

function onOsKeyUp(event: KeyboardEvent): void {
  if (!osMode.value || !osHost) return;
  if (
    document.documentElement.classList.contains("settings-open") ||
    document.documentElement.classList.contains("keymap-open") ||
    document.documentElement.classList.contains("error-dialog-open")
  ) {
    return;
  }
  const code = mapKey(event);
  if (code === undefined) return;
  event.preventDefault();
  osHost.handleKeyUp(code);
}

function onMidletChange(event: Event): void {
  selectMidlet(Number((event.target as HTMLSelectElement).value));
}

/** 工具栏入口：任何模式下都显式打开文件选择器（直接模式运行中也可换 JAR）。 */
function openFilePicker(): void {
  fileInput.value?.click();
}

/** 直接模式未运行时点击空白屏幕的快捷入口：运行中保留屏幕点击给游戏。 */
function pickFile(): void {
  if (!running.value) openFilePicker();
}

async function importFile(file: File): Promise<void> {
  if (osMode.value && osHost) {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const result = await osHost.install(bytes);
      if (result !== "failed" && result !== "cancelled") await library.refresh();
    } catch (error) {
      showError(error, "安装游戏");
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

onMounted(async () => {
  document.documentElement.classList.toggle("capture", capture);
  if (window.matchMedia("(pointer: coarse)").matches || navigator.maxTouchPoints > 0) {
    document.body.classList.add("has-touch");
  }
  if (osMode.value && osCanvas.value) {
    // OS 外壳模式：外壳自己画待机/菜单，应用在点图标后启动。
    // OS 宿主与 zrender 渲染器只在 OS 模式加载；直接运行模式不下载这部分代码。
    // 首帧渲染前先等点阵字体就绪（与分块并行加载），否则 zrender 会先用
    // 浏览器回落字体画一遍，字体加载完成后再跳变一次；浏览器字体模式无需等待。
    const canvas = osCanvas.value;
    const fontReady = waitForPixelFonts(fontRenderMode.value);
    const { OsHost } = await import("./os/host.ts");
    await fontReady;
    if (unmounted || osCanvas.value !== canvas) return;
    osHost = new OsHost({
      canvas,
      storage: idbStorage,
      renderFilter: renderFilter.value,
      fontRenderMode: fontRenderMode.value,
      fontSize: fontSize.value,
      gameSpeed: gameSpeed.value,
      logicFrameRate: logicFrameRate.value,
      deviceProfile: deviceProfile.value,
      rendererMode: rendererMode.value,
      onIfps: (value) => {
        ifps.value = value;
        osGameRunning.value = osHost?.shell.currentView === "app";
      },
      onTaskEvicted: (name) => {
        showToast(`后台任务过多，已关闭「${name}」`);
      },
      onError: (error) => {
        showError(error, "OS 模式运行游戏");
      },
      network: networkRuntime,
    });
    osHost.start();
    void osHost.load().then(() => {
      if (startupParams.has("store")) osHost?.openStore();
    });
    // e2e 钩子：验收脚本用它在浏览器里装 JAR、启动应用、断言视图。
    // 只在 OS 模式下挂载，不影响普通模式。
    (window as unknown as { __os?: OsHost }).__os = osHost;
    window.addEventListener("keydown", onOsKeyDown);
    window.addEventListener("keyup", onOsKeyUp);
  } else {
    start();
  }
  window.addEventListener("dragover", preventDefault);
  window.addEventListener("drop", onWindowDrop);
  if (osHost) void loadSampleCatalog();
});

onBeforeUnmount(() => {
  unmounted = true;
  if (toastTimer) clearTimeout(toastTimer);
  osHost?.dispose();
  osHost = null;
  window.removeEventListener("keydown", onOsKeyDown);
  window.removeEventListener("keyup", onOsKeyUp);
  dispose();
  networkRuntime.dispose();
  stopRepeat();
  window.removeEventListener("dragover", preventDefault);
  window.removeEventListener("drop", onWindowDrop);
  syncVConsole(false);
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
  <main
    class="app"
    :class="[`app--device-${devicePosition}`, { 'app--capture': capture }]"
  >
    <p v-if="showFps" class="debug device__fps" aria-label="模拟器帧率">
      <span>FPS {{ ifps }}</span>
    </p>
    <div class="device-stage">
      <header class="toolbar">
        <div class="toolbar__actions">
          <button
            type="button"
            aria-label="选择 JAR 文件"
            title="选择 JAR 文件（也可拖入）"
            @click="openFilePicker"
          >
            <ToolIcon name="file" />
          </button>
          <button
            type="button"
            class="corner-tool"
            :aria-label="settingsOpen ? '关闭设置' : '设置'"
            :aria-expanded="settingsOpen"
            :aria-pressed="settingsOpen"
            title="设置"
            @click="toggleSettings"
          >
            <ToolIcon name="settings" />
          </button>
          <button
            type="button"
            :aria-label="keymapOpen ? '关闭按键映射' : '按键映射'"
            :aria-expanded="keymapOpen"
            :aria-pressed="keymapOpen"
            title="按键映射"
            @click="toggleKeymap"
          >
            <ToolIcon name="keyboard" />
          </button>
          <button type="button" aria-label="截图" title="截图" @click="captureScreenshot">
            <ToolIcon name="camera" />
          </button>
          <button
            v-if="fullscreenAvailable"
            type="button"
            aria-label="全屏"
            title="全屏"
            @click="requestFullscreen"
          >
            <ToolIcon name="fullscreen" />
          </button>
        </div>
      </header>

      <section
        class="device"
        :class="{ 'device--screen-off': !screenOn }"
        :style="deviceStyle"
        aria-label="手机"
        @contextmenu.prevent
        @selectstart.prevent
        @pointerdown="onPointerDown"
        @pointerup="onPointerUp"
        @pointercancel="onPointerCancel"
      >
        <div class="device__screen">
          <canvas v-if="osMode" ref="osCanvas" width="240" height="320" />
          <div v-else ref="screenHost" class="device__screen__host" @click="pickFile" />
        </div>

      <div class="device__keypad">
        <div class="keypad__top">
          <button type="button" class="key key--soft key--soft-left" data-soft="left" aria-label="左软键" title="左软键">
            <svg class="key__icon key__icon--dash" viewBox="0 0 40 10" aria-hidden="true">
              <path d="M4 5h32" />
            </svg>
          </button>

          <div class="device__dpad" aria-label="方向键">
            <button type="button" class="key key--up" :data-key="activeProfile.keymap.up" aria-label="上" title="上"></button>
            <button type="button" class="key key--left" :data-key="activeProfile.keymap.left" aria-label="左" title="左"></button>
            <button type="button" class="key key--fire" :data-key="activeProfile.keymap.fire" aria-label="确认" title="确认"></button>
            <button type="button" class="key key--right" :data-key="activeProfile.keymap.right" aria-label="右" title="右"></button>
            <button type="button" class="key key--down" :data-key="activeProfile.keymap.down" aria-label="下" title="下"></button>
          </div>

          <button type="button" class="key key--soft key--soft-right" data-soft="right" aria-label="右软键" title="右软键">
            <svg class="key__icon key__icon--dash" viewBox="0 0 40 10" aria-hidden="true">
              <path d="M4 5h32" />
            </svg>
          </button>

          <button type="button" class="key key--call" :data-key="activeProfile.keymap.softLeft" aria-label="呼叫" title="呼叫">
            <svg class="key__icon" viewBox="0 0 40 20" aria-hidden="true">
              <path d="M5 17.5v-4C5 9 10 6.3 20 6.3s15 2.7 15 7.2v4" />
            </svg>
          </button>
          <button type="button" class="key key--end" data-action="hangup" aria-label="挂断" title="挂断">
            <svg class="key__icon" viewBox="0 0 40 20" aria-hidden="true">
              <path d="M6 11.5v-1.2c0-2.7 4.2-4.8 14-4.8s14 2.1 14 4.8v1.2" />
              <circle cx="20" cy="14.2" r="3.4" />
              <circle cx="20" cy="14.2" r="0.9" class="key__icon-dot" />
            </svg>
          </button>
        </div>

        <div v-if="showKeypad" class="device__numpad" aria-label="数字键">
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
                    <circle cx="12" cy="9.5" r="5" />
                    <path d="M7 9.5h10M12 4.5c2 1.8 2 8.2 0 10M12 4.5c-2 1.8-2 8.2 0 10" />
                    <path d="M8 19.5h8" />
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

        <nav v-if="osMode" class="device__nav" aria-label="系统导航">
          <button type="button" class="device__nav-key" aria-label="返回" title="返回" @click="goBack">
            <svg class="device__nav-icon" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M14.5 5 7 12l7.5 7z" fill="currentColor" stroke="none" />
            </svg>
          </button>
          <button type="button" class="device__nav-key" aria-label="主页" title="主页（应用内回主菜单 / 任务列表页清空任务）" @click="goHome">
            <svg class="device__nav-icon" viewBox="0 0 24 24" aria-hidden="true">
              <circle cx="12" cy="12" r="6.5" />
            </svg>
          </button>
          <button type="button" class="device__nav-key" aria-label="任务列表" title="任务列表" @click="openTasks">
            <svg class="device__nav-icon" viewBox="0 0 24 24" aria-hidden="true">
              <rect x="5.5" y="5.5" width="13" height="13" rx="1.2" />
            </svg>
          </button>
        </nav>
        <div v-else class="device__chin">
          <span class="device__mic" aria-hidden="true"></span>
        </div>

        <div class="device__side" role="group" aria-label="机身侧键">
          <button
            type="button"
            class="device__side-key device__side-key--power"
            :aria-label="screenOn ? '熄灭屏幕' : '点亮屏幕'"
            :title="screenOn ? '电源：熄灭屏幕' : '电源：点亮屏幕'"
            :aria-pressed="!screenOn"
            @click="toggleScreen"
          ></button>
          <span class="device__rocker" role="group" aria-label="音量键">
            <button
              type="button"
              class="device__side-key"
              aria-label="增大音量"
              title="增大音量"
              @click="stepVolume(1)"
            >+</button>
            <button
              type="button"
              class="device__side-key"
              aria-label="减小音量"
              title="减小音量"
              @click="stepVolume(-1)"
            >−</button>
          </span>
        </div>
      </section>
    </div>

    <p v-if="status" class="status" aria-live="polite">{{ status }}</p>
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
      :mode="osMode ? 'os' : 'direct'"
      v-model:show-hits="showHits"
      v-model:show-fps="showFps"
      v-model:show-v-console="showVConsole"
      v-model:show-keypad="showKeypad"
      v-model:device-position="devicePosition"
      :audio-style="audioStyle"
      :render-filter="renderFilter"
      :renderer-mode="rendererMode"
      :font-render-mode="fontRenderMode"
      :font-size="fontSize"
      :game-speed="gameSpeed"
      :logic-frame-rate="logicFrameRate"
      :zoom="zoom"
      :device-profile="deviceProfile"
      :open="settingsOpen"
      @close="settingsOpen = false"
      @update:audio-style="applyAudioStyle"
      @update:render-filter="applyRenderFilter"
      @update:renderer-mode="applyRendererMode"
      @update:font-render-mode="applyFontRenderMode"
      @update:font-size="applyFontSize"
      @update:game-speed="applyGameSpeed"
      @update:logic-frame-rate="applyLogicFrameRate"
      @update:mode="applyEmulatorMode"
      @update:zoom="applyZoom"
      @update:device-profile="applyDeviceProfile"
    />

    <KeymapPanel :open="keymapOpen" @close="keymapOpen = false" />

    <div v-if="toast" class="toast" role="status" aria-live="polite">{{ toast }}</div>

    <ServiceWorkerUpdateBar :open="showUpdateBar" />

    <ErrorDialog v-if="errorDetails" :details="errorDetails" @close="closeErrorDialog" />

    <input
      ref="fileInput"
      type="file"
      accept=".jar,application/java-archive"
      hidden
      @change="onFileChange"
    />
  </main>
</template>
