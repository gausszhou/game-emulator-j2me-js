import { Interpreter, Jar, Runtime, Suite } from "@gausszhou/j2me";
import { DisplayHost, decodeTtl, installLcdui, Surface, type AudioOutput, type RmsStorage } from "@gausszhou/midp";
import { mapKey, readPad } from "./input.ts";
import { getGame, listGames, saveGame, deleteGame, touchGame } from "./library.ts";
import "./style.css";

/** 默认设备档案：SonyEricsson S700（240×320），首批目标的运行平台。 */
const SCREEN_WIDTH = 240;
const SCREEN_HEIGHT = 320;

/** localStorage 里的 RMS 键前缀，避免和其他站点数据冲突。 */
const RMS_PREFIX = "j2me:rms:";

/** 浏览器端存档：名字 → 可 JSON 序列化的 RecordStore。 */
const localStorageRms: RmsStorage = {
  load(name) {
    try {
      const raw = localStorage.getItem(RMS_PREFIX + name);
      return raw === null ? undefined : (JSON.parse(raw) as never);
    } catch {
      return undefined;
    }
  },
  save(name, store) {
    try {
      localStorage.setItem(RMS_PREFIX + name, JSON.stringify(store));
    } catch {
      // 隐私模式或配额满：退化为内存存档
    }
  },
  remove(name) {
    try {
      localStorage.removeItem(RMS_PREFIX + name);
    } catch {
      // ignore
    }
  },
  list() {
    try {
      return Object.keys(localStorage)
        .filter((key) => key.startsWith(RMS_PREFIX))
        .map((key) => key.slice(RMS_PREFIX.length));
    } catch {
      return [];
    }
  },
};

/** 浏览器端音频输出：首次播放时才创建 AudioContext（受自动播放策略限制）。 */
class BrowserAudio implements AudioOutput {
  private context: AudioContext | undefined;
  private source: AudioBufferSourceNode | undefined;
  private readonly tones: OscillatorNode[] = [];

  private ensure(): AudioContext {
    this.context ??= new AudioContext();
    if (this.context.state === "suspended") void this.context.resume();
    return this.context;
  }

  playPcm(samples: Float32Array, sampleRate: number, loop: boolean): void {
    this.stop();
    const context = this.ensure();
    const buffer = context.createBuffer(1, samples.length, sampleRate);
    buffer.getChannelData(0).set(samples);
    const source = context.createBufferSource();
    source.buffer = buffer;
    source.loop = loop;
    source.connect(context.destination);
    source.start();
    this.source = source;
  }

  playTone(sequence: Uint8Array): void {
    this.stop();
    const events = decodeTtl(sequence);
    if (events.length === 0) return;
    const context = this.ensure();
    let at = context.currentTime;
    for (const event of events) {
      const duration = event.durationMs / 1000;
      if (event.frequency > 0) {
        const oscillator = context.createOscillator();
        const gain = context.createGain();
        oscillator.type = "square";
        oscillator.frequency.value = event.frequency;
        gain.gain.value = Math.max(0, Math.min(100, event.volume)) / 100 * 0.15;
        oscillator.connect(gain);
        gain.connect(context.destination);
        oscillator.start(at);
        oscillator.stop(at + duration);
        this.tones.push(oscillator);
      }
      at += duration;
    }
  }

  stop(): void {
    for (const oscillator of this.tones.splice(0)) {
      try {
        oscillator.stop();
      } catch {
        // 已停止的振荡器忽略
      }
    }
    try {
      this.source?.stop();
    } catch {
      // 已停止的 source 会抛 InvalidStateError，忽略
    }
    this.source = undefined;
  }
}


/** 手柄状态：只在按下/松开边沿向运行时发送事件。 */
let padHeld = new Set<number>();
let padSoftLeft = false;
let padSoftRight = false;
let padStart = false;
let padConnected = false;

function updatePadLabel(): void {
  if (!gamepadLabel) return;
  gamepadLabel.textContent = padConnected ? "🎮" : "🎮";
  gamepadLabel.dataset.connected = String(padConnected);
}

function releasePadKeys(): void {
  if (host && interpreter) {
    for (const code of padHeld) {
      try {
        host.keyReleased(interpreter, code);
      } catch (error) {
        fail(error);
      }
    }
  }
  padHeld = new Set();
  padSoftLeft = false;
  padSoftRight = false;
  padStart = false;
}

function pollGamepad(): void {
  if (typeof navigator.getGamepads !== "function") return;
  const pad = Array.from(navigator.getGamepads()).find((candidate) => candidate?.connected);
  if (!pad) {
    if (padConnected) {
      padConnected = false;
      releasePadKeys();
      updatePadLabel();
    }
    return;
  }
  if (!padConnected) {
    padConnected = true;
    updatePadLabel();
  }
  if (!host || !interpreter) {
    padHeld = readPad(pad).codes;
    return;
  }

  const next = readPad(pad, padHeld);
  for (const code of next.codes) {
    if (!padHeld.has(code)) host.keyPressed(interpreter, code);
  }
  for (const code of padHeld) {
    if (!next.codes.has(code)) host.keyReleased(interpreter, code);
  }
  padHeld = next.codes;

  if (next.softLeft && !padSoftLeft) host.softKeyLeft(interpreter);
  if (next.softRight && !padSoftRight) host.softKeyRight(interpreter);
  padSoftLeft = next.softLeft;
  padSoftRight = next.softRight;

  if (next.start && !padStart) togglePause();
  padStart = next.start;
}

function requireElement<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`缺少元素：${selector}`);
  return element;
}

/** 在 surface 上画一个能在 240×320 下一眼看清的占位画面。 */
function paintSkeleton(surface: Surface): void {
  const { width, height, pixels } = surface;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      const vignette = 1 - Math.hypot(x - width / 2, y - height / 2) / height;
      const border = x < 2 || y < 2 || x >= width - 2 || y >= height - 2;
      if (border) {
        pixels[i] = 0x3d;
        pixels[i + 1] = 0x5a;
        pixels[i + 2] = 0x5a;
        pixels[i + 3] = 0xff;
        continue;
      }
      const glow = Math.max(0.15, Math.min(1, vignette));
      pixels[i] = Math.round(0x18 + 0x20 * glow);
      pixels[i + 1] = Math.round(0x2b + 0x5a * glow);
      pixels[i + 2] = Math.round(0x24 + 0x3c * glow);
      pixels[i + 3] = 0xff;
    }
  }

  for (let y = height / 2 - 24; y < height / 2 + 24; y += 8) {
    for (let x = width / 2 - 24; x < width / 2 + 24; x += 8) {
      if (((x + y) / 8) % 2 === 0) {
        continue;
      }
      for (let dy = 0; dy < 8; dy += 1) {
        for (let dx = 0; dx < 8; dx += 1) {
          const i = ((y + dy) * width + (x + dx)) * 4;
          surface.pixels[i] = 0x9f;
          surface.pixels[i + 1] = 0xd8;
          surface.pixels[i + 2] = 0x7a;
          surface.pixels[i + 3] = 0xff;
        }
      }
    }
  }
}

/** 把 surface 的像素贴到页面 canvas（最近邻，由 CSS 放大）。 */
function present(canvas: HTMLCanvasElement, surface: Surface): void {
  const context = canvas.getContext("2d");
  if (!context) throw new Error("无法获取 canvas 2d 上下文");

  const image = new ImageData(
    new Uint8ClampedArray(surface.pixels),
    surface.width,
    surface.height,
  );
  context.putImageData(image, 0, 0);
}

const screen = requireElement<HTMLCanvasElement>("[data-screen]");
const status = requireElement<HTMLElement>("[data-status]");
const picker = requireElement<HTMLSelectElement>("[data-midlets]");
const pauseButton = requireElement<HTMLButtonElement>("[data-pause]");
const resetButton = requireElement<HTMLButtonElement>("[data-reset]");
const zoomButton = requireElement<HTMLButtonElement>("[data-zoom]");
const shotButton = requireElement<HTMLButtonElement>("[data-shot]");
const fullscreenButton = requireElement<HTMLButtonElement>("[data-fullscreen]");
const gamepadLabel = requireElement<HTMLElement>("[data-gamepad]");
const fpsLabel = requireElement<HTMLElement>("[data-fps]");
const libraryList = requireElement<HTMLElement>("[data-library]");
const libraryEmpty = requireElement<HTMLElement>("[data-library-empty]");
const device = requireElement<HTMLElement>("[data-device]");
const brand = requireElement<HTMLElement>(".device__brand");
const themeSelect = requireElement<HTMLSelectElement>("[data-theme]");
const libraryPanel = requireElement<HTMLElement>("[data-library-panel]");
const libraryToggle = requireElement<HTMLButtonElement>("[data-library-toggle]");

const placeholder = new Surface(SCREEN_WIDTH, SCREEN_HEIGHT);
paintSkeleton(placeholder);
present(screen, placeholder);
status.textContent = `等待 JAR · ${SCREEN_WIDTH}×${SCREEN_HEIGHT} · 拖入 .jar 或点击屏幕选择`;

let host: DisplayHost | null = null;
let interpreter: Interpreter | null = null;
let loopStarted = false;
let paused = false;
let lastBoot: { suite: Suite; name: string; index: number } | null = null;
const ZOOM_LEVELS = [1, 1.5, 2] as const;
let zoomIndex = 0;
let frameCount = 0;
let fpsWindowStart = performance.now();

function startLoop(): void {
  if (!loopStarted) {
    loopStarted = true;
    requestAnimationFrame(frame);
  }
}

function fail(error: unknown): void {
  const message = error instanceof Error ? error.message : String(error);
  console.error(error);
  status.textContent = `错误：${message}`;
}

/** 载入 JAR：解析套件并启动选中的 MIDlet。 */
function loadJar(name: string, bytes: Uint8Array): void {
  try {
    const jar = new Jar(bytes);
    const suite = Suite.fromJar(jar);
    if (suite.midlets.length === 0) {
      throw new Error("套件里没有 MIDlet-1");
    }

    picker.innerHTML = "";
    for (const [index, midlet] of suite.midlets.entries()) {
      const option = document.createElement("option");
      option.value = String(index);
      option.textContent = midlet.name;
      picker.append(option);
    }
    picker.hidden = suite.midlets.length <= 1;
    picker.value = "0";
    picker.onchange = () => bootSuite(suite, name, Number(picker.value));
    bootSuite(suite, name, 0);
  } catch (error) {
    fail(error);
  }
}

/** 每个 MIDlet 用独立的 Runtime 启动，避免重复定义套件类。 */
function bootSuite(suite: Suite, name: string, index: number): void {
  try {
    const runtime = new Runtime();
    const appHost = new DisplayHost(SCREEN_WIDTH, SCREEN_HEIGHT, localStorageRms, new BrowserAudio());
    appHost.enableEventThread();
    installLcdui(runtime, appHost);
    for (const [key, value] of suite.attributes.entries()) {
      appHost.properties.set(key, value);
    }
    runtime.loadSuite(suite);

    const appInterpreter = new Interpreter(runtime);
    const midletInfo = suite.midlets[index];
    const midlet = appInterpreter.newInstance(midletInfo.className, "()V");
    appInterpreter.invokeVirtual(midlet, "startApp", "()V");

    host = appHost;
    interpreter = appInterpreter;
    lastBoot = { suite, name, index };
    status.textContent = midletInfo.name;
    startLoop();
  } catch (error) {
    fail(error);
  }
}

function frame(): void {
  if (!host || !interpreter) return;
  if (host.destroyed) {
    status.textContent = "MIDlet 已退出（notifyDestroyed）";
    return;
  }

  try {
    pollGamepad();
  } catch (error) {
    fail(error);
  }

  frameCount += 1;
  const now = performance.now();
  if (now - fpsWindowStart >= 1000) {
    fpsLabel.textContent = String(Math.round((frameCount * 1000) / (now - fpsWindowStart)));
    frameCount = 0;
    fpsWindowStart = now;
  }

  if (paused) {
    requestAnimationFrame(frame);
    return;
  }

  // 协作调度：先跑 callSerially，再让 Thread 与主线程轮流推进。
  try {
    host.dispatchEvents(interpreter);
    interpreter.runSlice();
  } catch (error) {
    fail(error);
    return;
  }

  if (host.repaintRequested) {
    try {
      host.render(interpreter);
      present(screen, host.surface);
    } catch (error) {
      fail(error);
      return;
    }
  }

  requestAnimationFrame(frame);
}

function togglePause(): void {
  paused = !paused;
  pauseButton.textContent = paused ? "▶" : "⏸";
  pauseButton.setAttribute("aria-label", paused ? "继续" : "暂停");
  pauseButton.setAttribute("aria-pressed", String(paused));
}

pauseButton.addEventListener("click", togglePause);

if (!document.documentElement.requestFullscreen) {
  fullscreenButton.hidden = true;
}

fullscreenButton.addEventListener("click", () => {
  const active = document.fullscreenElement !== null;
  const request = active
    ? document.exitFullscreen()
    : document.documentElement.requestFullscreen?.();
  void request?.catch((error: unknown) => {
    status.textContent = `全屏不可用：${error instanceof Error ? error.message : String(error)}`;
  });
});

document.addEventListener("fullscreenchange", () => {
  fullscreenButton.textContent = document.fullscreenElement ? "⤢" : "⛶";
});

window.addEventListener("gamepadconnected", () => {
  padConnected = true;
  updatePadLabel();
});

window.addEventListener("gamepaddisconnected", () => {
  padConnected = false;
  releasePadKeys();
  updatePadLabel();
});

resetButton.addEventListener("click", () => {
  if (!lastBoot) return;
  paused = false;
  pauseButton.textContent = "⏸";
  pauseButton.setAttribute("aria-pressed", "false");
  bootSuite(lastBoot.suite, lastBoot.name, lastBoot.index);
});

zoomButton.addEventListener("click", () => {
  zoomIndex = (zoomIndex + 1) % ZOOM_LEVELS.length;
  const scale = ZOOM_LEVELS[zoomIndex];
  screen.style.width = `${SCREEN_WIDTH * scale}px`;
  screen.style.height = `${SCREEN_HEIGHT * scale}px`;
  zoomButton.textContent = `${scale}×`;
});

shotButton.addEventListener("click", () => {
  const link = document.createElement("a");
  link.download = `j2me-${Date.now()}.png`;
  link.href = screen.toDataURL("image/png");
  link.click();
});

async function refreshLibrary(): Promise<void> {
  try {
    const games = await listGames();
    libraryList.replaceChildren(
      ...games.map((game) => {
        const item = document.createElement("li");
        const play = document.createElement("button");
        play.type = "button";
        play.dataset.play = game.id;
        play.textContent = game.name;
        const exportButton = document.createElement("button");
        exportButton.type = "button";
        exportButton.dataset.export = game.id;
        exportButton.textContent = "导出";
        const remove = document.createElement("button");
        remove.type = "button";
        remove.dataset.remove = game.id;
        remove.textContent = "删除";
        item.append(play, exportButton, remove);
        return item;
      }),
    );
    libraryEmpty.hidden = games.length > 0;
  } catch (error) {
    console.warn("游戏库不可用", error);
    libraryEmpty.textContent = "当前浏览器不支持 IndexedDB，游戏不会被保存";
  }
}

function download(name: string, bytes: Uint8Array): void {
  const url = URL.createObjectURL(new Blob([bytes.slice().buffer], { type: "application/java-archive" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name.endsWith(".jar") ? name : `${name}.jar`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function importGame(name: string, bytes: Uint8Array): Promise<void> {
  try {
    await saveGame(name, bytes);
    await refreshLibrary();
  } catch (error) {
    console.warn("保存到游戏库失败", error);
  }
  loadJar(name, bytes);
}

if (window.matchMedia("(pointer: coarse)").matches || navigator.maxTouchPoints > 0) {
  document.body.classList.add("has-touch");
}
let padRepeat: number | undefined;
function stopPadRepeat(): void {
  if (padRepeat !== undefined) {
    window.clearTimeout(padRepeat);
    window.clearInterval(padRepeat);
    padRepeat = undefined;
  }
}
device.addEventListener("pointerdown", (event) => {
  const target = (event.target as HTMLElement).closest<HTMLButtonElement>("button[data-key], button[data-soft]");
  if (!target || !host || !interpreter) return;
  event.preventDefault();
  target.setPointerCapture?.(event.pointerId);
  try {
    const key = target.dataset.key;
    if (key !== undefined) {
      host.keyPressed(interpreter, Number(key));
      stopPadRepeat();
      padRepeat = window.setTimeout(() => {
        padRepeat = window.setInterval(() => {
          if (host && interpreter) host.keyPressed(interpreter, Number(key));
        }, 100);
      }, 400);
    } else if (target.dataset.soft === "left") host.softKeyLeft(interpreter);
    else if (target.dataset.soft === "right") host.softKeyRight(interpreter);
  } catch (error) {
    fail(error);
  }
});
device.addEventListener("pointerup", (event) => {
  stopPadRepeat();
  const target = (event.target as HTMLElement).closest<HTMLButtonElement>("button[data-key]");
  if (!target || !host || !interpreter) return;
  const key = target.dataset.key;
  if (key === undefined) return;
  try {
    host.keyReleased(interpreter, Number(key));
  } catch (error) {
    fail(error);
  }
});
device.addEventListener("pointercancel", (event) => {
  stopPadRepeat();
  const target = (event.target as HTMLElement).closest<HTMLButtonElement>("button[data-key]");
  if (!target || !host || !interpreter) return;
  const key = target.dataset.key;
  if (key === undefined) return;
  host.keyReleased(interpreter, Number(key));
});
device.addEventListener("contextmenu", (event) => event.preventDefault());

const THEME_KEY = "j2me:theme";
const THEME_BRAND: Record<string, string> = {
  ngage: "N-GAGE",
  s700: "Sony Ericsson",
  classic: "J2ME",
};

function applyTheme(theme: string): void {
  const next = theme in THEME_BRAND ? theme : "ngage";
  device.dataset.theme = next;
  brand.textContent = THEME_BRAND[next];
  themeSelect.value = next;
  zoomIndex = 0;
  screen.style.removeProperty("width");
  screen.style.removeProperty("height");
  zoomButton.textContent = "1×";
  try {
    localStorage.setItem(THEME_KEY, next);
  } catch {
    // 隐私模式：只在本次会话生效
  }
}

try {
  const fromUrl = new URLSearchParams(window.location.search).get("theme");
  applyTheme(fromUrl ?? localStorage.getItem(THEME_KEY) ?? "ngage");
} catch {
  applyTheme("ngage");
}

themeSelect.addEventListener("change", () => applyTheme(themeSelect.value));

libraryToggle.addEventListener("click", () => {
  const open = libraryPanel.hidden;
  libraryPanel.hidden = !open;
  libraryToggle.setAttribute("aria-expanded", String(open));
  libraryToggle.textContent = open ? "▾" : "▤";
});

libraryList.addEventListener("click", (event) => {
  const target = event.target as HTMLElement;
  const playId = target.dataset.play;
  const exportId = target.dataset.export;
  const removeId = target.dataset.remove;
  if (playId) {
    getGame(playId)
      .then(async (game) => {
        if (!game) return;
        await touchGame(playId);
        loadJar(game.name, game.bytes);
        await refreshLibrary();
      })
      .catch(fail);
  } else if (exportId) {
    getGame(exportId)
      .then((game) => {
        if (game) download(game.name, game.bytes);
      })
      .catch(fail);
  } else if (removeId) {
    deleteGame(removeId)
      .then(refreshLibrary)
      .catch(fail);
  }
});

void refreshLibrary();

window.addEventListener("keydown", (event) => {
  if (!host || !interpreter) return;

  if (event.key === "F1") {
    event.preventDefault();
    try {
      host.softKeyLeft(interpreter);
    } catch (error) {
      fail(error);
    }
    return;
  }
  if (event.key === "F2" || event.key === "Escape") {
    event.preventDefault();
    try {
      host.softKeyRight(interpreter);
      status.textContent = "已退出";
    } catch (error) {
      fail(error);
    }
    return;
  }

  const code = mapKey(event);
  if (code === undefined) return;
  event.preventDefault();
  try {
    host.keyPressed(interpreter, code);
  } catch (error) {
    fail(error);
  }
});

window.addEventListener("keyup", (event) => {
  if (!host || !interpreter) return;
  const code = mapKey(event);
  if (code === undefined) return;
  event.preventDefault();
  try {
    host.keyReleased(interpreter, code);
  } catch (error) {
    fail(error);
  }
});

window.addEventListener("dragover", (event) => {
  event.preventDefault();
});

window.addEventListener("drop", (event) => {
  event.preventDefault();
  const file = event.dataTransfer?.files[0];
  if (!file) return;
  file
    .arrayBuffer()
    .then((buffer) => importGame(file.name, new Uint8Array(buffer)))
    .catch(fail);
});

const filePicker = document.createElement("input");
filePicker.type = "file";
filePicker.accept = ".jar";
filePicker.style.display = "none";
document.body.append(filePicker);
screen.addEventListener("click", () => {
  if (!host) filePicker.click();
});
filePicker.addEventListener("change", () => {
  const file = filePicker.files?.[0];
  if (!file) return;
  file
    .arrayBuffer()
    .then((buffer) => importGame(file.name, new Uint8Array(buffer)))
    .catch(fail);
});

async function fetchJar(url: string): Promise<Uint8Array> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return new Uint8Array(await response.arrayBuffer());
}

const jarUrl = new URLSearchParams(location.search).get("jar");
if (jarUrl) {
  fetchJar(jarUrl).then((bytes) => loadJar(jarUrl, bytes)).catch(fail);
} else {
  // 默认加载内置演示（构建时由 pnpm build:demo 生成）；失败则保留占位画面。
  fetchJar("hello-canvas.jar")
    .then((bytes) => loadJar("hello-canvas.jar", bytes))
    .catch(() => {
      status.textContent = `等待 JAR · ${SCREEN_WIDTH}×${SCREEN_HEIGHT} · 拖入 .jar 或点击屏幕选择`;
    });
}
