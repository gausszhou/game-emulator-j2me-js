import {
  DisplayHost,
  Font,
  Interpreter,
  Jar,
  Runtime,
  Suite,
  applyDeviceProfile,
  type RecordStorage,
  type AudioSink,
  type M3dRenderBackend,
  type M3gRenderBackend,
  type DeviceProfile,
  type PersistedStore,
  type FileStorage,
  type PimStorage,
  type HostServices,
  type Surface,
  createRuntime,
  diagnostics,
  installLcdui,
} from "@gausszhou/j2me";
import {
  appArea,
  resolveScreenSize,
  type AppRecord,
  type PackageRecord,
  type ScreenSize,
  type ScreenSizeId,
} from "./types.ts";

/**
 * 一个运行中的应用（S3）。
 *
 * 职责边界（ADR-0015）：
 * - 只做「把这个 MIDlet 跑起来」的编排，不画任何 OS 界面；
 * - 不碰 DOM：帧由宿主驱动（`step`），画面是 RGBA `Surface`；
 * - 全屏切换只转发尺寸变化，应用区在整屏的落点由 `Shell` 决定。
 *
 * 每个应用一套独立的 `Runtime`/`Interpreter`，堆与静态区天然隔离。
 */

/** 平台层提供的存档后端：按应用 uid 隔离。 */
export interface SessionStorage {
  /**
   * 取该应用的 `RecordStorage`。
   *
   * 隔离方式：RMS 的 store 名映射成 `${uid}/${store}`，
   * 这样一个应用卸载时能按前缀清干净，也不会和别的应用撞名。
   */
  forApp(uid: string): RecordStorage;
}

export interface RuntimeSessionOptions {
  readonly record: PackageRecord;
  readonly app: AppRecord;
  /** 套件原始字节。 */
  readonly jar: Uint8Array;
  readonly storage: SessionStorage;
  readonly audio?: AudioSink;
  /** 注入时钟，测试里可固定。 */
  readonly clock?: () => number;
  /** 整屏尺寸档案，缺省 240×320；应用区高度随尺寸与全屏状态计算。 */
  readonly screenSize?: ScreenSize | ScreenSizeId;
  /** 设备档案的 `microedition.platform` 值（由宿主按所选设备注入）。 */
  readonly platform?: string;
  /** 完整设备档案（平台串/键码表/字体集）；注入后写入系统属性。 */
  readonly deviceProfile?: DeviceProfile;
  /** JSR-75 虚拟盘持久化适配器；缺省为纯内存虚拟盘。 */
  readonly fileStorage?: FileStorage;
  /** 虚拟盘快照命名空间，缺省用应用 uid 隔离。 */
  readonly fileStorageName?: string;
  /** JSR-75 PIM 联系人持久化适配器；缺省为纯内存存储。 */
  readonly pimStorage?: PimStorage;
  /** PIM 快照命名空间，缺省用应用 uid 隔离。 */
  readonly pimStorageName?: string;
  /** 宿主注入的可选硬件/服务后端。 */
  readonly services?: HostServices;
  /** 可选 M3G GPU 渲染后端（Web 宿主注入 WebGL2；无头环境省略走软件光栅器）。 */
  readonly m3gBackend?: M3gRenderBackend;
  /** 可选 Micro3D GPU 渲染后端（Web 宿主注入 WebGL2；无头环境省略走软件光栅器）。 */
  readonly m3dBackend?: M3dRenderBackend;
}

/** 应用的可观测状态，供 Shell 决定画什么。 */
export type SessionState = "created" | "running" | "paused" | "destroyed";

/** 单拍内推进应用线程的 CPU 预算；与 Web 直接模式保持一致。 */
const FRAME_RUN_BUDGET_MS = 8;
const MAX_FRAME_SLICES = 32;

function elapsedNow(): number {
  const perf = (globalThis as { performance?: { now?: () => number } }).performance;
  return typeof perf?.now === "function" ? perf.now() : Date.now();
}

export class RuntimeSession {
  readonly record: PackageRecord;
  readonly app: AppRecord;
  readonly display: DisplayHost;

  private readonly suite: Suite;
  private readonly runtime: Runtime;
  private interpreter: Interpreter | undefined;
  private midlet = 0;
  private state: SessionState = "created";
  private fullscreen = false;
  private screenSize: ScreenSize;
  /** 最近一次 step() 是否真正回调了应用显示渲染；宿主据此决定 OS 是否上屏。 */
  private paintedInLastStep = false;

  constructor(options: RuntimeSessionOptions) {
    this.record = options.record;
    this.app = options.app;
    this.suite = Suite.fromJar(new Jar(options.jar));
    this.screenSize = resolveScreenSize(options.screenSize);

    // 应用区默认按「非全屏」分配：240×320 时为 240×272，176×208 时为 176×160；
    // 扣掉的 48px 归 OS 状态栏与软键栏。
    const area = appArea(false, this.screenSize);
    this.display = new DisplayHost(
      this.screenSize.width,
      area.height,
      options.storage.forApp(options.record.uid),
      options.audio,
      undefined,
      options.fileStorage,
      options.fileStorageName ?? options.record.uid,
      options.pimStorage,
      options.pimStorageName ?? options.record.uid,
      options.services,
      options.m3gBackend,
      options.m3dBackend,
    );

    // 全屏切换：应用调 setFullScreenMode 时改尺寸，并让 Shell 知道要重排。
    this.display.onFullScreenChange = (fullscreen) => {
      this.fullscreen = fullscreen;
      const next = appArea(fullscreen, this.screenSize);
      this.display.setSize(this.screenSize.width, next.height, this.interpreter);
      diagnostics.info("symbian", "应用区尺寸变化", {
        fullscreen,
        width: this.screenSize.width,
        height: next.height,
      });
    };
    this.display.onDestroy = () => {
      this.state = "destroyed";
      diagnostics.info("symbian", "应用调用 notifyDestroyed", { app: this.app.id });
    };
    // 应用自行退出时回菜单：由 Shell 检测 state 变化后处理。
    this.runtime = createRuntime();
    if (options.deviceProfile) {
      applyDeviceProfile(this.runtime, options.deviceProfile);
    } else if (options.platform) {
      this.runtime.setSystemProperty("microedition.platform", options.platform);
    }
    // 会话可能由宿主按自定义分辨率启动，屏幕属性以实际应用区整屏尺寸为准。
    this.runtime.setSystemProperty("j2me.screen.width", String(this.screenSize.width));
    this.runtime.setSystemProperty("j2me.screen.height", String(this.screenSize.height));
    this.runtime.loadProgram(this.suite);
    for (const [key, value] of this.suite.attributes.entries()) {
      this.display.properties.set(key, value);
    }
    installLcdui(this.runtime, this.display);
    // serviceRepaints 由外层 step() 统一在每拍末尾绘制一次，避免忙等循环
    // 在单拍里同步重绘多次（仙剑等游戏会因此画面闪动）。
    this.display.onServiceRepaints = () => undefined;
    // 字体绘制器由宿主注入；未注入时只保留占位度量，不绘制字形。
    this.display.enableEventThread();
  }

  get status(): SessionState {
    return this.state;
  }

  /** 当前运行时的 `microedition.platform` 值，供宿主/验收断言设备档案生效。 */
  get platform(): string | undefined {
    return this.runtime.systemProperty("microedition.platform");
  }

  get isFullscreen(): boolean {
    return this.fullscreen;
  }

  /** 当前整屏尺寸档案。 */
  get currentScreenSize(): ScreenSize {
    return { ...this.screenSize };
  }

  /**
   * 宿主切换分辨率时重排应用区。
   *
   * 全屏应用直接拿到整屏尺寸，普通应用扣掉状态栏与软键栏；正在运行的会话
   * 会收到 `sizeChanged(w,h)`，掉到后台的会话只换缓冲，恢复后按新尺寸绘制。
   */
  setScreenSize(size: ScreenSize | ScreenSizeId | string): boolean {
    const next = resolveScreenSize(size);
    if (next.width === this.screenSize.width && next.height === this.screenSize.height) {
      return false;
    }
    this.screenSize = next;
    this.runtime.setSystemProperty("j2me.screen.width", String(next.width));
    this.runtime.setSystemProperty("j2me.screen.height", String(next.height));
    const area = appArea(this.fullscreen, this.screenSize);
    this.display.setSize(
      this.screenSize.width,
      area.height,
      this.state === "running" ? this.interpreter : undefined,
    );
    diagnostics.info("symbian", "屏幕尺寸变化", {
      app: this.app.id,
      width: this.screenSize.width,
      height: this.screenSize.height,
      fullscreen: this.fullscreen,
    });
    return true;
  }

  /** 切换设备档案时更新 `microedition.platform`，已创建的会话也能读到新值。 */
  setPlatform(platform: string): void {
    this.runtime.setSystemProperty("microedition.platform", platform);
  }

  /** 切换完整设备档案：更新平台串、键码表与字体集系统属性。 */
  setDeviceProfile(profile: DeviceProfile): void {
    applyDeviceProfile(this.runtime, profile);
    this.runtime.setSystemProperty("j2me.screen.width", String(this.screenSize.width));
    this.runtime.setSystemProperty("j2me.screen.height", String(this.screenSize.height));
  }

  /** 应用画面（RGBA）。Shell 把它合成到应用区。 */
  get surface(): Surface {
    return this.display.surface;
  }

  get interpreterInstance(): Interpreter | undefined {
    return this.interpreter;
  }

  /** 启动：建实例 → `startApp()`。失败会抛出，由调用方转成界面提示。 */
  start(): void {
    if (this.state === "running") return;
    this.interpreter = new Interpreter(this.runtime);
    this.display.interpreter = this.interpreter;
    this.midlet = this.interpreter.newInstance(this.app.className, "()V");
    this.display.midlet = this.midlet;
    this.interpreter.beginVirtual(this.midlet, "startApp", "()V");
    this.state = "running";
    diagnostics.info("symbian", "应用启动", {
      app: this.app.id,
      className: this.app.className,
    });
  }

  /** 最近一次 step() 是否产生了新的应用画面（没有 repaint 请求时为 false）。 */
  get paintedLastStep(): boolean {
    return this.paintedInLastStep;
  }

  /**
   * 推进一帧：执行字节码 → 分发输入 → 渲染。
   *
   * 返回应用是否仍然存活（自己 `notifyDestroyed` 之后就返回 false）。
   */
  step(): boolean {
    this.paintedInLastStep = false;
    if (this.state !== "running" || !this.interpreter) return false;
    const interpreter = this.interpreter;
    // 与 Web 直接运行模式一致：在单帧 CPU 预算内连续切片推进，
    // 线程睡着、忙等让出或超时就停，避免固定 10k 指令饿死动作游戏。
    const startedAt = elapsedNow();
    for (let slices = 0; slices < MAX_FRAME_SLICES; slices += 1) {
      const executed = interpreter.runSlice();
      if (executed === 0 || interpreter.lastSliceYielded) break;
      if (elapsedNow() - startedAt >= FRAME_RUN_BUDGET_MS) break;
    }
    this.display.dispatchEvents(interpreter);
    // 只有 MIDlet 请求过 repaint 才真正回调 paint，避免每拍空转重绘。
    if (this.display.repaintRequested) {
      this.display.render(interpreter);
      this.paintedInLastStep = true;
    }
    if (this.display.destroyed) {
      // 应用自己 notifyDestroyed 时 display 已标记销毁；这里补做宿主侧清场
      // （幂等：音频已停、事件队列已清空，不会再调 destroyApp）。
      this.display.shutdown(interpreter);
      this.state = "destroyed";
      this.interpreter = undefined;
      this.midlet = 0;
      return false;
    }
    return this.state === "running";
  }

  /** 按键交给应用。返回是否被消费（`Canvas` 有处理器就算消费）。 */
  keyPressed(code: number): boolean {
    if (this.state !== "running" || !this.interpreter) return false;
    this.display.keyPressed(this.interpreter, code);
    return true;
  }

  keyReleased(code: number): void {
    if (this.state !== "running" || !this.interpreter) return;
    this.display.keyReleased(this.interpreter, code);
  }

  /** 切到后台：调用 `pauseApp()`、挂起音频，之后 `step()` 不再推进。 */
  pause(): void {
    if (this.state !== "running" || !this.interpreter) return;
    // 主线程可能停在上一帧预算耗尽的半途中，不能假设调用栈为空。
    this.interpreter.invokeVirtualOnMainThread(this.midlet, "pauseApp", "()V");
    this.display.audio?.suspend?.();
    this.state = "paused";
    diagnostics.info("symbian", "应用切后台", { app: this.app.id });
  }

  /** 切回前台：MIDP 规范里恢复走 `startApp()`，音频从挂起处继续。 */
  resume(): void {
    if (this.state !== "paused" || !this.interpreter) return;
    if (this.interpreter.mainThreadBusy) {
      // 上次 startApp/主循环还挂在主线程栈上（预算切在半途）：直接继续原帧，
      // 不要再压入第二个 startApp，否则恢复一次就会重复初始化一次。
      diagnostics.info("symbian", "应用回到前台（继续挂起主线程）", { app: this.app.id });
    } else {
      // startApp 可能只是设置界面，也可能直接进入游戏主循环；交给逐帧调度。
      this.interpreter.beginVirtualOnMainThread(this.midlet, "startApp", "()V");
    }
    this.display.audio?.resume?.();
    this.state = "running";
    diagnostics.info("symbian", "应用回到前台", { app: this.app.id });
  }

  /**
   * 结束应用：`destroyApp(true)` → 释放解释器。
   *
   * 宿主主动关闭时用 `true`（无条件销毁），与应用自己 `notifyDestroyed` 区分开。
   */
  destroy(): void {
    if (this.state === "destroyed") {
      // 即使状态已被 notifyDestroyed 改成 destroyed，也确保宿主资源已停。
      this.display.shutdown(this.interpreter);
      return;
    }
    // 生命周期与静音统一交给 DisplayHost.shutdown：它会调用 destroyApp(true)
    // 并停止宿主音频，避免退出后 BGM/MIDI 定时器继续播放。
    this.display.shutdown(this.interpreter);
    this.state = "destroyed";
    this.interpreter = undefined;
    this.midlet = 0;
    diagnostics.info("symbian", "应用已销毁", { app: this.app.id });
  }
}

/**
 * 把平台的 AsyncStorage 包装成同步的 `RecordStorage`。
 *
 * MIDP 的 `RecordStore` 是同步 API，而 `OsStorage` 是异步的（IndexedDB）。
 * 因此这里维护一份内存缓存：首次访问时预取，写入时先改内存再异步落盘。
 * 卸载/重建会话时缓存随之丢弃，不会跨应用泄漏。
 */
export function cachedRecordStorage(
  load: () => Promise<Map<string, PersistedStore>>,
  flush: (store: string, value: PersistedStore) => void,
): RecordStorage {
  let cache: Map<string, PersistedStore> | undefined;
  const ensure = (): Map<string, PersistedStore> => {
    if (!cache) {
      cache = new Map();
      // 预取是异步的，第一次同步访问可能读不到旧数据。
      void load().then((loaded) => {
        if (cache && cache.size === 0) cache = loaded;
      });
    }
    return cache;
  };
  return {
    load: (name) => ensure().get(name),
    save: (name, store) => {
      ensure().set(name, store);
      flush(name, store);
    },
    remove: (name) => void ensure().delete(name),
    list: () => [...ensure().keys()],
  };
}

/** 供测试与宿主复用的字体注入点（中文需要宿主提供 TextPainter）。 */
export { Font };
