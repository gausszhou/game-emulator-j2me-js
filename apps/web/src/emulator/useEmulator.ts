import { computed, ref, watch, type Ref } from "vue";
import {
  applyDeviceProfile,
  createRuntime,
  Interpreter,
  Jar,
  Suite,
  diagnostics,
  planLogicSteps,
  runFrameSlices,
  type DeviceProfile,
} from "@gausszhou/j2me";
import { DisplayHost, Font, installLcdui, Surface } from "@gausszhou/j2me";
import { createCanvasTextPainter, preloadPixelFonts, waitForPixelFonts } from "./textPainter.ts";
import {
  loadFontRenderMode,
  saveFontRenderMode,
  type FontRenderMode,
} from "./fontRender.ts";
import { loadFontSize, saveFontSize, type FontSize } from "./fontSize.ts";
import { loadGameSpeed, saveGameSpeed, type GameSpeed } from "./gameSpeed.ts";
import {
  loadLogicFrameRate,
  saveLogicFrameRate,
  type LogicFrameRate,
} from "./logicFrameRate.ts";
import { VirtualClock } from "./virtualClock.ts";
import {
  resolveScreenSize,
  type ScreenSizeId,
} from "./screenSize.ts";
import {
  actionCode,
  actionSpecial,
  fallbackCode,

  readMappedPad,
  resolveKeyboard,
  type ActionId,
} from "../keymap.ts";
import {
  BrowserAudio,
  loadAudioStyle,
  loadVolume,
  saveAudioStyle,
  saveVolume,
  type AudioStyle,
} from "./audio.ts";
import { applyRenderFilter, loadRenderFilter, saveRenderFilter, type RenderFilter } from "./renderFilter.ts";
import {
  createFramePresenter,
  presenterPreferenceForRendererMode,
  type FramePresenter,
  type PixelSurface,
} from "./presenter.ts";
import {
  createM3gBackendSlot,
  syncM3gBackend,
} from "./m3gBackend.ts";
import { createM3dBackendSlot, syncM3dBackend } from "./m3dBackend.ts";
import {
  initialRendererMode,
  saveRendererMode,
  type RendererMode,
} from "./rendererMode.ts";
import { localStorageRms } from "./rms.ts";
import { localStorageFileStorage } from "./fileStorage.ts";
import { localStoragePimStorage } from "./pimStorage.ts";
import { getBrowserHostServices } from "./browserServices.ts";
import { appUid } from "@gausszhou/j2me-symbian";
import {
  createBrowserNetworkRuntime,
  type BrowserNetworkRuntime,
} from "./network/index.ts";
import { paintSkeleton } from "./skeleton.ts";
import { ZOOM_LEVELS } from "./zoom.ts";
import {
  findDeviceProfile,
  loadDeviceProfileId,
  normalizeDeviceProfileId,
  resolveDeviceProfile,
  saveDeviceProfileId,
  deviceProfileSizeId,
} from "./deviceProfile.ts";

interface LastBoot {
  suite: Suite;
  name: string;
  index: number;
  identity: string;
}

export function useEmulator(
  screenHost: Ref<HTMLElement | null>,
  options: {
    readonly onError?: (error: unknown) => void;
    /** 共享的浏览器网络运行时；`false` 关闭默认网络注入。 */
    readonly network?: BrowserNetworkRuntime | false;
  } = {},
) {
  const networkRuntime =
    options.network === false ? undefined : (options.network ?? createBrowserNetworkRuntime());
  const canvas = ref<HTMLCanvasElement | null>(null);
  const status = ref("");
  const paused = ref(false);
  /** 宿主 rAF 刷新率（浏览器呈现循环频率，不代表游戏逻辑频率）。 */
  const fps = ref(0);
  /** 游戏真实帧率（IFPS）：每秒实际触发渲染/绘制的新帧数。 */
  const ifps = ref(0);
  const initialZoom = Number(new URLSearchParams(window.location.search).get("zoom"));
  const zoom = ref<number>(
    (ZOOM_LEVELS as readonly number[]).includes(initialZoom) ? initialZoom : 1,
  );
  const running = ref(false);
  const fullscreen = ref(false);
  const fullscreenAvailable = ref(true);
  const gamepadConnected = ref(false);
  const midlets = ref<string[]>([]);
  const selectedMidlet = ref(0);
  const audioStyle = ref<AudioStyle>(loadAudioStyle());
  const volume = ref<number>(loadVolume());
  const renderFilter = ref<RenderFilter>(loadRenderFilter());
  const rendererMode = ref<RendererMode>(initialRendererMode());
  const fontRenderMode = ref<FontRenderMode>(loadFontRenderMode());
  const fontSize = ref<FontSize>(loadFontSize());
  const gameSpeed = ref<GameSpeed>(loadGameSpeed());
  const logicFrameRate = ref<LogicFrameRate>(loadLogicFrameRate());
  /** 游戏虚拟时钟：只在逻辑帧推进，Thread.sleep / 定时器 / 时间 API 都读它。 */
  const gameClock = new VirtualClock();
  const startupParams = new URLSearchParams(window.location.search);
  const startupDevice = startupParams.get("device");
  const startupProfile = startupDevice ? findDeviceProfile(startupDevice) : undefined;
  const deviceProfile = ref<string>(
    startupProfile ? startupProfile.id : loadDeviceProfileId(),
  );
  /** 分辨率由设备档案派生，不再单独提供切换与持久化。 */
  const screenSize = computed<ScreenSizeId>(() =>
    deviceProfileSizeId(resolveDeviceProfile(deviceProfile.value)),
  );

  /** 所有 MIDlet 会话共用一套音频输出；切换/重置时由旧会话的 shutdown 停干净。 */
  const audio = new BrowserAudio(undefined, audioStyle.value, volume.value);
  let host: DisplayHost | null = null;
  let interpreter: Interpreter | null = null;
  let currentRuntime: ReturnType<typeof createRuntime> | null = null;
  let lastBoot: LastBoot | null = null;
  let loopStarted = false;
  let frameId = 0;
  let frameCount = 0;
  let paintedCount = 0;
  let fpsWindowStart = performance.now();
  /** 逻辑帧累计：真实 delta × 倍速，每满一个逻辑帧步长推进一步。 */
  let lastTick = 0;
  let stepAccumulator = 0;
  let listenersAttached = false;
  /** 启动序号：等字体加载期间又切了游戏/重置时，丢弃过期的启动。 */
  let bootGeneration = 0;
  /** 字体渲染模式切换序号：异步点阵字体加载完成后丢弃过期的重绘。 */
  let fontPaintGeneration = 0;

  let padHeldActions = new Set<ActionId>();
  let padSoftLeft = false;
  let padSoftRight = false;
  let padStart = false;
  let presenter: FramePresenter | null = null;
  let lastPresented: { surface: PixelSurface; filter: RenderFilter } | null = null;
  const m3gSlot = createM3gBackendSlot();
  const m3dSlot = createM3dBackendSlot();

  // 缩放由外层 .device 的 CSS zoom 统一处理，canvas 只负责填满屏幕。
  const canvasStyle = computed(() => ({}));

  function fail(error: unknown): void {
    const message = error instanceof Error ? error.message : String(error);
    diagnostics.error("host", "运行期错误", { message });
    console.error(error);
    console.error("最近诊断事件：\n" + diagnostics.dump());
    status.value = `错误：${message}`;
    options.onError?.(error);
  }

  /** 把核心层诊断事件打到控制台，并把入口挂到 window 方便现场取日志。 */
  function installDiagnostics(): void {
    diagnostics.setListener((event) => {
      const line = diagnostics.format(event);
      if (event.level === "error") console.error("[j2me]", line);
      else if (event.level === "warn") console.warn("[j2me]", line);
      else console.info("[j2me]", line);
    });
    (window as unknown as { __j2meDiag: unknown }).__j2meDiag = {
      snapshot: diagnostics.snapshot,
      dump: diagnostics.dump,
      clear: diagnostics.clear,
      count: diagnostics.count,
    };
    // 只读观测钩子：端到端验收脚本据此读取实时帧率与运行状态，
    // 避免为了取证在界面里塞测试专用逻辑。
    (window as unknown as { __j2me: unknown }).__j2me = {
      get fps() {
        return fps.value;
      },
      get ifps() {
        return ifps.value;
      },
      get status() {
        return status.value;
      },
      get running() {
        return running.value;
      },
      get gameSpeed() {
        return gameSpeed.value;
      },
      get logicFrameRate() {
        return logicFrameRate.value;
      },
      virtualNow: () => gameClock.now(),
      get screenSize() {
        return screenSize.value;
      },
      get surfaceSize() {
        if (!host || host.destroyed) return null;
        return { width: host.surface.width, height: host.surface.height };
      },
      get deviceProfile() {
        return deviceProfile.value;
      },
      get platform() {
        return currentRuntime?.systemProperty("microedition.platform") ?? null;
      },
      get threads() {
        return interpreter?.describeThreads() ?? [];
      },
      get renderer() {
        return presenter?.kind ?? null;
      },
      get rendererStats() {
        return presenter?.getStats?.() ?? null;
      },
      get m3gRenderer() {
        return m3gSlot.active?.kind ?? null;
      },
      get m3gStats() {
        return m3gSlot.getStats();
      },
      get m3dRenderer() {
        return m3dSlot.active?.kind ?? null;
      },
      get m3dStats() {
        return m3dSlot.getStats?.() ?? null;
      },
    };
  }

  /** 创建并挂载直接模式的 canvas；由宿主而非模板持有，才能接住呈现器的 2D 回落画布。 */
  function ensureCanvas(): HTMLCanvasElement | null {
    if (canvas.value) return canvas.value;
    const hostElement = screenHost.value;
    if (!hostElement) return null;
    const element = document.createElement("canvas");
    element.width = 240;
    element.height = 320;
    hostElement.replaceChildren(element);
    canvas.value = element;
    return element;
  }

  function ensurePresenter(): FramePresenter | null {
    const target = ensureCanvas();
    if (!target) return null;
    if (!presenter) {
      presenter = createFramePresenter(
        target,
        presenterPreferenceForRendererMode(rendererMode.value),
      );
      if (presenter.canvas !== target) {
        target.replaceWith(presenter.canvas);
        canvas.value = presenter.canvas;
      }
      syncM3gBackend(m3gSlot, rendererMode.value, presenter);
      syncM3dBackend(m3dSlot, presenter, rendererMode.value);
    }
    return presenter;
  }

  function presentSurface(surface: PixelSurface, filter: RenderFilter): void {
    const active = ensurePresenter();
    if (!active) return;
    lastPresented = { surface, filter };
    // Canvas2D 模式下 M3G 槽为空，避免无条件读取 surface.pixels 触发隐藏
    // Canvas2D 回读，毁掉 2D 路径的零拷贝上屏；GPU 槽存在时也只读原始像素键，
    // 不经过会同步隐藏 canvas 的 pixels getter。
    const pixels = surface.peekPixels ? surface.peekPixels() : surface.pixels;
    const gpuFrame =
      (m3gSlot.active ? m3gSlot.getCompositedFrame(pixels) : null) ??
      (m3dSlot.active ? m3dSlot.getCompositedFrame(pixels) : null);
    active.present(surface, filter, gpuFrame);
  }

  function disposePresenter(): void {
    m3gSlot.set(null);
    m3dSlot.set(null);
    if (presenter) {
      presenter.dispose();
      presenter = null;
    }
  }

  // 切换渲染器会替换 canvas（同一 canvas 不能从 WebGL context 切回 2D），
  // 新元素挂载后重建呈现器并立即重放当前帧。
  function remountCanvas(): void {
    const previous = canvas.value;
    disposePresenter();
    const hostElement = screenHost.value;
    if (hostElement) {
      const next = document.createElement("canvas");
      next.width = 240;
      next.height = 320;
      if (previous && previous.parentNode === hostElement) {
        hostElement.replaceChild(next, previous);
      } else {
        hostElement.replaceChildren(next);
      }
      canvas.value = next;
    } else {
      canvas.value = null;
    }
    ensurePresenter();
    if (host && !host.destroyed) present();
    else if (lastPresented) presentSurface(lastPresented.surface, lastPresented.filter);
  }

  watch(screenHost, (next, previous) => {
    if (next === previous) return;
    if (!next) {
      disposePresenter();
      canvas.value = null;
      return;
    }
    if (!canvas.value) ensureCanvas();
  });

  /**
   * 端到端脚本读取画面的只读钩子。
   *
   * WebGL canvas 不能再 `getContext("2d")` 取像素，这里直接返回当前核心
   * Surface（或占位画面）应用宿主滤镜后的副本，脚本无需关心具体呈现后端。
   */
  function installFrameHook(): void {
    (window as unknown as { __j2meFrame: unknown }).__j2meFrame = {
      get renderer() {
        return presenter?.kind ?? null;
      },
      snapshot() {
        const captured = presenter?.capture?.();
        if (captured) {
          return {
            width: captured.width,
            height: captured.height,
            pixels: Array.from(captured.pixels),
          };
        }
        const frame = lastPresented;
        if (!frame) return null;
        const pixels = new Uint8ClampedArray(frame.surface.pixels);
        applyRenderFilter(pixels, frame.surface.width, frame.surface.height, frame.filter);
        return {
          width: frame.surface.width,
          height: frame.surface.height,
          pixels: Array.from(pixels),
        };
      },
    };
  }

  function present(): void {
    if (!host) return;
    presentSurface(host.surface, renderFilter.value);
  }

  function startLoop(): void {
    if (loopStarted) return;
    loopStarted = true;
    lastTick = 0;
    stepAccumulator = 0;
    frameId = requestAnimationFrame(frame);
  }

  function stopLoop(): void {
    loopStarted = false;
    cancelAnimationFrame(frameId);
  }

  function frame(): void {
    if (!host || !interpreter) return;
    if (host.destroyed) {
      status.value = "MIDlet 已退出";
      stopLoop();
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
      const elapsed = now - fpsWindowStart;
      fps.value = Math.round((frameCount * 1000) / elapsed);
      ifps.value = Math.round((paintedCount * 1000) / elapsed);
      frameCount = 0;
      paintedCount = 0;
      fpsWindowStart = now;
    }

    if (paused.value) {
      lastTick = 0;
      stepAccumulator = 0;
    } else {
      const frameRate = logicFrameRate.value;
      // lastTick 为 0 只表示首拍/恢复后的第一拍，按 0 真实时间累计，
      // 不发放合成步长；切档时由 setter 对齐到当前时间。
      const delta = lastTick === 0 ? 0 : now - lastTick;
      lastTick = now;
      // 逻辑帧率决定单步虚拟时间；倍速只放大每秒执行的逻辑帧数。
      const plan = planLogicSteps(stepAccumulator, delta, frameRate, gameSpeed.value);
      stepAccumulator = plan.accumulatorMs;
      let steps = 0;
      let painted = false;
      while (steps < plan.steps) {
        steps += 1;
        gameClock.advance(plan.stepMs);
        try {
          host.dispatchEvents(interpreter);
          runFrameSlices(interpreter);
          if (host.repaintRequested) {
            host.render(interpreter);
            painted = true;
          }
        } catch (error) {
          fail(error);
          return;
        }
      }
      if (painted) {
        present();
        paintedCount += 1;
      }
    }

    frameId = requestAnimationFrame(frame);
  }

  function loadJar(name: string, bytes: Uint8Array): void {
    try {
      const jar = new Jar(bytes);
      const suite = Suite.fromJar(jar);
      if (suite.midlets.length === 0) {
        throw new Error("套件里没有 MIDlet-1");
      }
      midlets.value = suite.midlets.map((midlet) => midlet.name);
      selectedMidlet.value = 0;
      bootSuite(suite, name, 0, appUid(bytes));
    } catch (error) {
      fail(error);
    }
  }

  /** 结束当前会话：停循环、松开手柄键、走 MIDlet 销毁流程并停音频。 */
  function teardown(): void {
    stopLoop();
    releasePadKeys();
    const oldHost = host;
    const oldInterpreter = interpreter;
    host = null;
    interpreter = null;
    currentRuntime = null;
    running.value = false;
    oldHost?.shutdown(oldInterpreter ?? undefined);
  }

  /** 把设备档案（平台串）与实际屏幕尺寸写入运行时系统属性。 */
  function applyProfileToRuntime(
    runtime: ReturnType<typeof createRuntime>,
    profile: DeviceProfile,
    size: { width: number; height: number },
  ): void {
    applyDeviceProfile(runtime, profile);
    runtime.setSystemProperty("j2me.screen.width", String(size.width));
    runtime.setSystemProperty("j2me.screen.height", String(size.height));
  }

  function bootSuite(suite: Suite, name: string, index: number, identity: string): void {
    // 等点阵字体就绪再启动。只触发加载是不够的：静态画面不会自己重绘，
    // 第一帧用回落字形画出来的糊字会一直留在屏幕上。
    const generation = ++bootGeneration;
    void waitForPixelFonts(fontRenderMode.value).then(() => {
      if (generation !== bootGeneration) return;
      bootSuiteNow(suite, name, index, identity);
    });
  }

  function bootSuiteNow(suite: Suite, name: string, index: number, identity: string): void {
    let networkBackend: ReturnType<BrowserNetworkRuntime["createBackend"]> | undefined;
    try {
      teardown();
      const runtime = createRuntime();
      currentRuntime = runtime;
      gameClock.reset();
      runtime.setClock(() => gameClock.now());
      applyProfileToRuntime(
        runtime,
        resolveDeviceProfile(deviceProfile.value),
        resolveScreenSize(screenSize.value),
      );
      Font.setTextPainter(createCanvasTextPainter(fontRenderMode.value, "j2mejs", fontSize.value));
      installDiagnostics();
      const size = resolveScreenSize(screenSize.value);
      ensurePresenter();
      networkBackend = networkRuntime?.createBackend({
        id: identity,
        name: suite.name ?? name,
        ...(suite.vendor ? { vendor: suite.vendor } : {}),
      });
      const services = networkBackend
        ? { ...getBrowserHostServices(), network: networkBackend }
        : getBrowserHostServices();
      const appHost = new DisplayHost(
        size.width,
        size.height,
        localStorageRms,
        audio,
        undefined,
        localStorageFileStorage,
        "direct",
        localStoragePimStorage,
        "direct",
        services,
        m3gSlot,
        m3dSlot,
      );
      appHost.enableEventThread();
      installLcdui(runtime, appHost);
      for (const [key, value] of suite.attributes.entries()) {
        appHost.properties.set(key, value);
      }
      runtime.loadSuite(suite);

      const appInterpreter = new Interpreter(runtime);
      const midletInfo = suite.midlets[index];
      const midlet = appInterpreter.newInstance(midletInfo.className, "()V");
      appInterpreter.beginVirtual(midlet, "startApp", "()V");

      // 游戏用 `repaint() + serviceRepaints()` 写忙等主循环时，serviceRepaints()
      // 只作为让出点（noteYield 在单次切片内让出次数达到上限后会交还宿主）。
      // 真正绘制统一交给下面的 rAF 循环按 repaintRequested 做一次，避免忙等线程
      // 在回调里渲染一次、rAF 又渲染一次造成重复 paint 与闪屏。
      appHost.onServiceRepaints = () => undefined;

      appHost.interpreter = appInterpreter;
      host = appHost;
      interpreter = appInterpreter;
      lastBoot = { suite, name, index, identity };
      running.value = true;
      paused.value = false;
      status.value = midletInfo.name;
      present();
      startLoop();
    } catch (error) {
      networkBackend?.close();
      fail(error);
    }
  }

  function selectMidlet(index: number): void {
    selectedMidlet.value = index;
    if (!lastBoot) return;
    bootSuite(lastBoot.suite, lastBoot.name, index, lastBoot.identity);
  }

  function togglePause(): void {
    paused.value = !paused.value;
    if (!paused.value) {
      frameCount = 0;
      paintedCount = 0;
      fpsWindowStart = performance.now();
    }
  }

  function setAudioStyle(style: AudioStyle): void {
    audioStyle.value = style;
    audio.setStyle(style);
    saveAudioStyle(style);
  }

  function setVolume(value: number): void {
    const next = Math.max(0, Math.min(100, Math.round(value)));
    volume.value = next;
    audio.setVolume(next);
    saveVolume(next);
  }

  function setRenderFilter(filter: RenderFilter): void {
    renderFilter.value = filter;
    saveRenderFilter(filter);
    // 暂停/静态画面也要立即切换，不等下一次 paint。
    present();
  }

  function setRendererMode(mode: RendererMode): void {
    if (rendererMode.value === mode) return;
    rendererMode.value = mode;
    saveRendererMode(mode);
    remountCanvas();
  }

  /** 切换游戏速度倍率：1× / 2×，持久化并立即改变每秒执行的逻辑帧数。 */
  function setGameSpeed(speed: GameSpeed): void {
    if (gameSpeed.value === speed) return;
    gameSpeed.value = speed;
    saveGameSpeed(speed);
  }

  /** 切换逻辑帧率：改变单步虚拟时间，重置累计并按当前时间重新起算节拍。 */
  function setLogicFrameRate(rate: LogicFrameRate): void {
    if (logicFrameRate.value === rate) return;
    logicFrameRate.value = rate;
    saveLogicFrameRate(rate);
    lastTick = loopStarted ? performance.now() : 0;
    stepAccumulator = 0;
  }

  /** 字体切换后重画当前 Displayable（暂停/静态标题页同样立即生效）。 */
  function redrawCurrentFrame(): void {
    if (!host || !interpreter) return;
    try {
      if (!host.destroyed) host.render(interpreter);
      present();
    } catch (error) {
      fail(error);
    }
  }

  function setFontRenderMode(mode: FontRenderMode): void {
    fontRenderMode.value = mode;
    saveFontRenderMode(mode);
    const generation = ++fontPaintGeneration;
    Font.setTextPainter(createCanvasTextPainter(mode, "j2mejs", fontSize.value));
    redrawCurrentFrame();
    if (mode !== "pixel") return;
    // 点阵字体可能还没加载完：就绪后重建绘制器并重画一次，避免把回落字形留在静态画面上。
    void preloadPixelFonts()
      .then(() => {
        if (generation !== fontPaintGeneration || fontRenderMode.value !== "pixel") return;
        Font.setTextPainter(createCanvasTextPainter("pixel", "j2mejs", fontSize.value));
        redrawCurrentFrame();
      })
      .catch(() => undefined);
  }

  /** 切换应用字号（12/14/16px），浏览器字体与点阵字体立即生效。 */
  function setFontSize(size: FontSize): void {
    fontSize.value = size;
    saveFontSize(size);
    const generation = ++fontPaintGeneration;
    Font.setTextPainter(createCanvasTextPainter(fontRenderMode.value, "j2mejs", size));
    redrawCurrentFrame();
    if (fontRenderMode.value !== "pixel") return;
    void preloadPixelFonts()
      .then(() => {
        if (generation !== fontPaintGeneration || fontSize.value !== size) return;
        Font.setTextPainter(createCanvasTextPainter("pixel", "j2mejs", fontSize.value));
        redrawCurrentFrame();
      })
      .catch(() => undefined);
  }

  /** 按设备档案的原生分辨率重排直接运行模式的 DisplayHost 与 canvas。 */
  function resizeForScreenSize(normalized: ScreenSizeId): void {
    const size = resolveScreenSize(normalized);
    if (currentRuntime) {
      currentRuntime.setSystemProperty("j2me.screen.width", String(size.width));
      currentRuntime.setSystemProperty("j2me.screen.height", String(size.height));
    }
    if (host) {
      try {
        const changed = host.setSize(
          size.width,
          size.height,
          paused.value ? undefined : (interpreter ?? undefined),
        );
        if (changed && interpreter && !host.destroyed) {
          host.render(interpreter);
        }
        present();
      } catch (error) {
        fail(error);
      }
      return;
    }
    if (!canvas.value) return;
    const placeholder = new Surface(size.width, size.height);
    paintSkeleton(placeholder);
    presentSurface(placeholder, "none");
  }

  /** 切换设备档案：更新平台串并同步到该档案的原生屏幕尺寸。 */
  function setDeviceProfile(next: string): void {
    const id = normalizeDeviceProfileId(next);
    const profile = resolveDeviceProfile(id);
    const previousSize = screenSize.value;
    deviceProfile.value = id;
    saveDeviceProfileId(id);
    const sizeId = deviceProfileSizeId(profile);
    if (previousSize !== sizeId) resizeForScreenSize(sizeId);
    if (currentRuntime) {
      applyProfileToRuntime(currentRuntime, profile, resolveScreenSize(screenSize.value));
    }
  }

  function cycleZoom(): void {
    const index = ZOOM_LEVELS.indexOf(zoom.value as (typeof ZOOM_LEVELS)[number]);
    zoom.value = ZOOM_LEVELS[(index + 1) % ZOOM_LEVELS.length];
  }

  function resetZoom(): void {
    zoom.value = 1;
  }

  function keyDown(code: number): void {
    if (!host || !interpreter) return;
    try {
      host.keyPressed(interpreter, code);
    } catch (error) {
      fail(error);
    }
  }

  function keyUp(code: number): void {
    if (!host || !interpreter) return;
    try {
      host.keyReleased(interpreter, code);
    } catch (error) {
      fail(error);
    }
  }

  function softKeyLeft(): void {
    if (!host || !interpreter) return;
    try {
      host.softKeyLeft(interpreter);
    } catch (error) {
      fail(error);
    }
  }

  function softKeyRight(): void {
    if (!host || !interpreter) return;
    try {
      host.softKeyRight(interpreter);
    } catch (error) {
      fail(error);
    }
  }

  function softKeyLeftUp(): void {
    if (!host || !interpreter) return;
    try {
      host.keyReleased(interpreter, -6);
    } catch (error) {
      fail(error);
    }
  }

  function softKeyRightUp(): void {
    if (!host || !interpreter) return;
    try {
      host.keyReleased(interpreter, -7);
    } catch (error) {
      fail(error);
    }
  }

  /** 挂断键：宿主销毁会话并停止音频（真机上由系统结束 MIDlet）。 */
  function hangup(): void {
    if (!host || !interpreter) return;
    try {
      host.shutdown(interpreter);
      status.value = "已退出";
    } catch (error) {
      fail(error);
    }
  }

  /**
   * 把当前画面存成 PNG。
   *
   * 用 `toBlob` + `<a download>`，而不是裸 `toDataURL().click()`：
   * 某些浏览器要求下载链接先挂到 DOM 上，否则点击被静默丢弃；
   * Blob URL 也避免超长 data URL 在移动端被截断。
   */
  async function screenshot(sourceCanvas: HTMLCanvasElement | null = canvas.value): Promise<boolean> {
    if (!sourceCanvas) return false;
    try {
      // WebGL canvas 在 preserveDrawingBuffer=false 时合成后缓冲会被清空，
      // 优先从呈现器读回实际合成画面；旧路径从核心 Surface 重新合成。
      let target = sourceCanvas;
      if (sourceCanvas === canvas.value && presenter && presenter.kind !== "2d") {
        const captured = presenter.capture?.();
        if (captured) {
          target = document.createElement("canvas");
          target.width = captured.width;
          target.height = captured.height;
          const context = target.getContext("2d");
          if (context) {
            context.putImageData(
              new ImageData(captured.pixels as Uint8ClampedArray<ArrayBuffer>, captured.width, captured.height),
              0,
              0,
            );
          }
        } else if (lastPresented) {
          const { surface, filter } = lastPresented;
          target = document.createElement("canvas");
          target.width = surface.width;
          target.height = surface.height;
          const context = target.getContext("2d");
          if (context) {
            const pixels = new Uint8ClampedArray(surface.pixels);
            applyRenderFilter(pixels, surface.width, surface.height, filter);
            context.putImageData(new ImageData(pixels, surface.width, surface.height), 0, 0);
          }
        }
      }
      const blob = await new Promise<Blob | null>((resolve) =>
        target.toBlob((value) => resolve(value), "image/png"),
      );
      if (!blob) return false;
      const url = URL.createObjectURL(blob);
      const link = document.createElement("a");
      link.download = `j2me-${Date.now()}.png`;
      link.href = url;
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      return true;
    } catch (error) {
      status.value = `截图失败：${error instanceof Error ? error.message : String(error)}`;
      return false;
    }
  }

  async function toggleFullscreen(): Promise<boolean> {
    if (!document.documentElement.requestFullscreen) return false;
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
      } else {
        await document.documentElement.requestFullscreen();
      }
      return true;
    } catch (error) {
      status.value = `全屏不可用：${error instanceof Error ? error.message : String(error)}`;
      return false;
    }
  }

  function releasePadKeys(): void {
    if (host && interpreter) {
      for (const action of padHeldActions) {
        const code = actionCode(action);
        if (code === undefined) continue;
        try {
          host.keyReleased(interpreter, code);
        } catch (error) {
          fail(error);
        }
      }
    }
    padHeldActions = new Set();
    padSoftLeft = false;
    padSoftRight = false;
    padStart = false;
  }

  function pollGamepad(): void {
    if (typeof navigator.getGamepads !== "function") return;
    const pad = Array.from(navigator.getGamepads()).find((candidate) => candidate?.connected);
    if (!pad) {
      if (gamepadConnected.value) {
        gamepadConnected.value = false;
        releasePadKeys();
      }
      return;
    }
    if (!gamepadConnected.value) {
      gamepadConnected.value = true;
    }
    if (!host || !interpreter) {
      padHeldActions = readMappedPad(pad).actions;
      return;
    }

    const next = readMappedPad(pad, padHeldActions);
    for (const action of next.actions) {
      if (padHeldActions.has(action)) continue;
      const special = actionSpecial(action);
      // 左右软键与开始键由下面的边沿检测统一触发，避免同一帧触发两次。
      if (special === "softLeft" || special === "softRight" || special === "start") continue;
      const code = actionCode(action);
      if (code !== undefined) {
        try {
          host.keyPressed(interpreter, code);
        } catch (error) {
          fail(error);
        }
      }
    }
    for (const action of padHeldActions) {
      if (next.actions.has(action)) continue;
      const code = actionCode(action);
      if (code === undefined) continue;
      try {
        host.keyReleased(interpreter, code);
      } catch (error) {
        fail(error);
      }
    }
    padHeldActions = next.actions;

    if (next.softLeft && !padSoftLeft) softKeyLeft();
    if (!next.softLeft && padSoftLeft) softKeyLeftUp();
    if (next.softRight && !padSoftRight) softKeyRight();
    if (!next.softRight && padSoftRight) softKeyRightUp();
    padSoftLeft = next.softLeft;
    padSoftRight = next.softRight;

    if (next.start && !padStart) togglePause();
    padStart = next.start;
  }

  function onKeyDown(event: KeyboardEvent): void {
    if (!host || !interpreter) return;
    if (
      document.documentElement.classList.contains("settings-open") ||
      document.documentElement.classList.contains("keymap-open") ||
      document.documentElement.classList.contains("error-dialog-open")
    ) {
      return;
    }
    const action = resolveKeyboard(event);
    if (action) {
      event.preventDefault();
      const special = actionSpecial(action);
      if (special === "softLeft") softKeyLeft();
      else if (special === "softRight") softKeyRight();
      else if (special === "start") togglePause();
      else {
        const code = actionCode(action);
        if (code !== undefined) keyDown(code);
      }
      return;
    }
    const code = fallbackCode(event);
    if (code === undefined) return;
    event.preventDefault();
    keyDown(code);
  }

  function onKeyUp(event: KeyboardEvent): void {
    if (
      document.documentElement.classList.contains("settings-open") ||
      document.documentElement.classList.contains("keymap-open") ||
      document.documentElement.classList.contains("error-dialog-open")
    ) {
      return;
    }
    const action = resolveKeyboard(event);
    if (action) {
      event.preventDefault();
      const special = actionSpecial(action);
      if (special === "softLeft") softKeyLeftUp();
      else if (special === "softRight") softKeyRightUp();
      else {
        const code = actionCode(action);
        if (code !== undefined) keyUp(code);
      }
      return;
    }
    const code = fallbackCode(event);
    if (code === undefined) return;
    event.preventDefault();
    keyUp(code);
  }

  function onGamepadConnected(): void {
    gamepadConnected.value = true;
  }

  function onGamepadDisconnected(): void {
    gamepadConnected.value = false;
    releasePadKeys();
  }

  function onFullscreenChange(): void {
    fullscreen.value = document.fullscreenElement !== null;
  }

  function attachListeners(): void {
    if (listenersAttached) return;
    listenersAttached = true;
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("gamepadconnected", onGamepadConnected);
    window.addEventListener("gamepaddisconnected", onGamepadDisconnected);
    document.addEventListener("fullscreenchange", onFullscreenChange);
    fullscreenAvailable.value = Boolean(document.documentElement.requestFullscreen);
  }

  function detachListeners(): void {
    if (!listenersAttached) return;
    listenersAttached = false;
    window.removeEventListener("keydown", onKeyDown);
    window.removeEventListener("keyup", onKeyUp);
    window.removeEventListener("gamepadconnected", onGamepadConnected);
    window.removeEventListener("gamepaddisconnected", onGamepadDisconnected);
    document.removeEventListener("fullscreenchange", onFullscreenChange);
  }

  async function loadDemo(): Promise<void> {
    const jarUrl = new URLSearchParams(window.location.search).get("jar");
    const url = jarUrl ?? "hello-canvas.jar";
    try {
      const response = await fetch(url);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const bytes = new Uint8Array(await response.arrayBuffer());
      loadJar(jarUrl ?? "hello-canvas.jar", bytes);
    } catch {
      status.value = "";
    }
  }

  function start(): void {
    const capture = new URLSearchParams(window.location.search).has("capture");
    installFrameHook();
    ensureCanvas();
    if (canvas.value && !capture) {
      const size = resolveScreenSize(screenSize.value);
      const placeholder = new Surface(size.width, size.height);
      paintSkeleton(placeholder);
      presentSurface(placeholder, "none");
    }
    attachListeners();
    if (!capture) {
      void loadDemo();
    }
  }

  function dispose(): void {
    detachListeners();
    bootGeneration += 1;
    teardown();
    m3gSlot.dispose();
    m3dSlot.dispose();
    presenter?.dispose();
    presenter = null;
    lastPresented = null;
  }

  return {
    status,
    paused,
    fps,
    ifps,
    zoom,
    running,
    fullscreen,
    fullscreenAvailable,
    gamepadConnected,
    midlets,
    selectedMidlet,
    audioStyle,
    volume,
    renderFilter,
    rendererMode,
    fontRenderMode,
    fontSize,
    gameSpeed,
    logicFrameRate,
    screenSize,
    deviceProfile,
    canvasStyle,
    canvas,
    start,
    dispose,
    loadJar,
    selectMidlet,
    togglePause,
    setAudioStyle,
    setVolume,
    setRenderFilter,
    setRendererMode,
    setFontRenderMode,
    setFontSize,
    setGameSpeed,
    setLogicFrameRate,
    setDeviceProfile,
    cycleZoom,
    resetZoom,
    keyDown,
    keyUp,
    softKeyLeft,
    softKeyRight,
    softKeyLeftUp,
    softKeyRightUp,
    hangup,
    screenshot,
    toggleFullscreen,
    fail,
  };
}
