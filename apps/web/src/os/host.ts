import {
  KEY,
  Shell,
  RuntimeSession,
  decodeIcon,
  resolveScreenSize,
  sortApps,
  type AppSort,
  type DecodedIcon,
  type ScreenSize,
  type SessionStorage,
} from "@gausszhou/j2me-symbian";
import { SymbianUi, type SymbianUiIntent } from "@gausszhou/j2me-symbian-ui";
import type { OsStorage } from "@gausszhou/j2me-symbian";
import type { AppRecord, PackageRecord } from "@gausszhou/j2me-symbian";
import { diagnostics, type FileStorage, type HostServices, type PersistedStore, type PimStorage } from "@gausszhou/j2me";
import { isSampleInstalled, type SampleGame } from "../samples.ts";
import { BrowserAudio, loadAudioStyle, loadVolume, type AudioStyle } from "../emulator/audio.ts";
import { applyRenderFilter, loadRenderFilter, type RenderFilter } from "../emulator/renderFilter.ts";
import {
  createOffscreenPresenter,
  presenterPreferenceForRendererMode,
  type FramePresenter,
} from "../emulator/presenter.ts";
import {
  createM3gBackendSlot,
  syncM3gBackend,
  type WebM3gBackendSlot,
} from "../emulator/m3gBackend.ts";
import { createM3dBackendSlot, syncM3dBackend, type WebM3dBackendSlot } from "../emulator/m3dBackend.ts";
import { loadRendererMode, type RendererMode } from "../emulator/rendererMode.ts";
import { loadFontRenderMode, type FontRenderMode } from "../emulator/fontRender.ts";
import { loadFontSize, type FontSize } from "../emulator/fontSize.ts";
import type { GameSpeed } from "../emulator/gameSpeed.ts";
import {
  DEFAULT_LOGIC_FRAME_RATE,
  type LogicFrameRate,
} from "../emulator/logicFrameRate.ts";
import { VirtualClock } from "../emulator/virtualClock.ts";
import { localStorageFileStorage } from "../emulator/fileStorage.ts";
import { localStoragePimStorage } from "../emulator/pimStorage.ts";
import {
  getBrowserHostServices,
  requestBrowserSensorPermission,
  type BrowserBluetoothBackend,
} from "../emulator/browserServices.ts";
import {
  createBrowserNetworkRuntime,
  type BrowserNetworkBackend,
  type BrowserNetworkRuntime,
} from "../emulator/network/index.ts";
import type { BluetoothDeviceInfo } from "@gausszhou/j2me";
import {
  Font,
  planLogicSteps,
  canvas2dCurrentCanvasOf,
  type TextPainter,
} from "@gausszhou/j2me";
import { createCanvasTextPainter, preloadPixelFonts } from "../emulator/textPainter.ts";
import { publicUrl } from "../publicUrl.ts";
import { downloadJarFile, formatBytes, readResponseBytes } from "./download.ts";
import {
  deviceProfileSizeId,
  normalizeDeviceProfileId,
  resolveDeviceProfile,
} from "../emulator/deviceProfile.ts";

/**
 * Symbian 外壳在浏览器里的驱动器（S3）。
 *
 * 分工（ADR-0015 / ADR-0028）：
 * - `@gausszhou/j2me-symbian` 负责 OS 状态与纯布局，完全 DOM-free；
 * - `@gausszhou/j2me-symbian-ui` 用 zrender 消费快照并处理 OS 界面点击；
 * - 这里只做 I/O：驱动 rAF、把 DOM 按键喂给 Shell、转发点击意图。
 *
 * 因此这个文件是**唯一**允许出现 `requestAnimationFrame` / `canvas` 的地方。
 */
/** 同时保留在内存中的任务上限（前台 + 后台暂停会话）；超出按 LRU 关闭后台任务。 */
export const DEFAULT_MAX_TASKS = 4;

interface TaskEntry {
  app: AppRecord;
  session: RuntimeSession;
  audio: BrowserAudio;
  lastUsed: number;
}

export interface OsHostOptions {
  readonly canvas: HTMLCanvasElement;
  readonly storage: OsStorage;
  readonly width?: number;
  readonly height?: number;
  /** 每秒回报一次宿主 rAF 刷新率，供界面状态行显示。 */
  readonly onFps?: (fps: number) => void;
  /** 每秒回报一次游戏真实绘制帧率（IFPS），只统计实际发生应用重绘的帧。 */
  readonly onIfps?: (ifps: number) => void;
  /** 应用运行期未捕获异常（例如 M3G 暂不支持）：关闭应用并交给宿主提示。 */
  readonly onError?: (error: unknown) => void;
  readonly renderFilter?: RenderFilter;
  readonly fontRenderMode?: FontRenderMode;
  readonly fontSize?: FontSize;
  /** 任务上限，默认 4（至少 2：前台 + 一个后台）。 */
  readonly maxTasks?: number;
  /** 后台任务数超限、按 LRU 销毁旧会话时通知名称（用于 toast 提示）。 */
  readonly onTaskEvicted?: (name: string) => void;
  /** 设备档案 id（platform 字符串来源），缺省 Sony Ericsson S700。 */
  readonly deviceProfile?: string;
  /** 应用帧呈现器：Canvas2D / WebGL1 / WebGL2；缺省读取持久化设置。 */
  readonly rendererMode?: RendererMode;
  /** 游戏速度倍率：1× / 2×；缺省 1×。 */
  readonly gameSpeed?: GameSpeed;
  /** 逻辑帧率档位（Hz）；缺省 60 Hz。 */
  readonly logicFrameRate?: LogicFrameRate;
  /** JSR-75 虚拟盘存储适配器；缺省使用浏览器 localStorage 适配器。 */
  readonly fileStorage?: FileStorage;
  /** JSR-75 PIM 联系人存储适配器；缺省使用浏览器 localStorage 适配器。 */
  readonly pimStorage?: PimStorage;
  /** 可选硬件/服务注入（蓝牙/传感器/消息网关/媒体后端）。 */
  readonly services?: HostServices;
  /** 共享的浏览器网络运行时；`false` 关闭默认网络注入。 */
  readonly network?: BrowserNetworkRuntime | false;
}

export class OsHost {
  readonly shell: Shell;
  private readonly canvas: HTMLCanvasElement;
  private readonly ui: SymbianUi;
  private appFramePresenter: FramePresenter;
  private readonly m3gSlot: WebM3gBackendSlot = createM3gBackendSlot();
  private readonly m3dSlot: WebM3dBackendSlot = createM3dBackendSlot();
  private rendererMode: RendererMode;
  private readonly storage: OsStorage;
  private readonly maxTasks: number;
  private readonly onTaskEvicted: ((name: string) => void) | undefined;
  private audioStyle: AudioStyle;
  private audioVolume: number;
  private session: RuntimeSession | undefined;
  private apps: AppRecord[] = [];
  private tasks: TaskEntry[] = [];
  private activeTaskId: string | undefined;
  private tasksReturnView: "menu" | "standby" | "app" = "menu";
  private tasksPausedActive = false;
  private pendingInstallConfirm: ((confirmed: boolean) => void) | undefined;
  private pendingInstallDismiss: (() => void) | undefined;
  private settingsLayout: "list" | "grid" = "list";
  private settingsSort: AppSort = "time";
  private settingsLoaded = false;
  private gameSpeedValue: GameSpeed;
  private logicFrameRateValue: LogicFrameRate;
  /** OS 模式所有任务共用同一虚拟时钟；切换倍速立即生效。 */
  private readonly gameClock: VirtualClock;
  private screenSizeValue: ScreenSize;
  private deviceProfileValue: string;
  private readonly fileStorage: FileStorage;
  private readonly pimStorage: PimStorage;
  private readonly services: HostServices | undefined;
  private readonly networkRuntime: BrowserNetworkRuntime | undefined;
  private frame: number | undefined;
  private lastPaint = 0;
  private lastTick = 0;
  private stepAccumulator = 0;
  /** 是否需要把 Shell 快照重新交给 zrender（应用重绘、壳状态变化或分钟变化）。 */
  private needsPresent = true;
  private lastClockMinute = -1;
  private fpsWindowStart = performance.now();
  private fpsFrames = 0;
  private ifpsFrames = 0;
  private readonly onFps: ((fps: number) => void) | undefined;
  private readonly onIfps: ((ifps: number) => void) | undefined;
  private readonly onError: ((error: unknown) => void) | undefined;
  private renderFilter: RenderFilter;
  private fontRenderMode: FontRenderMode;
  private fontSize: FontSize;
  private appPainter!: TextPainter;
  private storeCatalog: SampleGame[] = [];
  private storeCatalogLoaded = false;
  private storeUnavailable = false;
  private storeBusyUrl: string | undefined;
  private storeMessage: string | undefined;
  /** 商店清单图标缓存：key 为清单里的 icon 地址；null 表示加载失败。 */
  private storeIcons = new Map<string, DecodedIcon | null>();
  /** 已安装应用图标缓存（按 uid），用于商店已安装条目回退显示。 */
  private appIcons = new Map<string, DecodedIcon>();
  /** 目录更新代数：过期图标加载结果不覆盖新目录。 */
  private storeCatalogGeneration = 0;
  /** 字体模式切换序号：丢弃过期的异步点阵字体重绘。 */
  private fontGeneration = 0;
  /** 应用运行中：每帧都要推进字节码。 */
  private running = false;

  constructor(options: OsHostOptions) {
    this.canvas = options.canvas;
    this.storage = options.storage;
    this.onFps = options.onFps;
    this.onIfps = options.onIfps;
    this.onError = options.onError;
    this.onTaskEvicted = options.onTaskEvicted;
    this.maxTasks = Math.max(2, Math.floor(options.maxTasks ?? DEFAULT_MAX_TASKS));
    this.deviceProfileValue = normalizeDeviceProfileId(options.deviceProfile);
    this.screenSizeValue = resolveScreenSize(
      deviceProfileSizeId(resolveDeviceProfile(this.deviceProfileValue)),
    );
    this.fileStorage = options.fileStorage ?? localStorageFileStorage;
    this.pimStorage = options.pimStorage ?? localStoragePimStorage;
    this.services = options.services ?? getBrowserHostServices();
    this.networkRuntime =
      options.network === false ? undefined : (options.network ?? createBrowserNetworkRuntime());
    this.audioStyle = loadAudioStyle();
    this.audioVolume = loadVolume();
    this.renderFilter = options.renderFilter ?? loadRenderFilter();
    this.fontRenderMode = options.fontRenderMode ?? loadFontRenderMode();
    this.fontSize = options.fontSize ?? loadFontSize();
    this.gameSpeedValue = options.gameSpeed ?? 1;
    this.logicFrameRateValue = options.logicFrameRate ?? DEFAULT_LOGIC_FRAME_RATE;
    this.gameClock = new VirtualClock();
    // 中文要靠宿主的字体绘制器；核心保持 DOM-free，所以在这里注入。
    // 应用文本走设置页选择的统一字号，Symbian 系统页面用紧凑档避免超出固定栏高。
    this.rebuildPainters();

    this.shell = new Shell({
      clock: () => new Date(),
      onSelect: (index) => void this.launch(index),
      onExport: (index) => void this.exportApp(index),
      onUninstall: (index, keepRms) => void this.uninstall(index, keepRms),
      onInstallConfirm: () => this.resolveInstallConfirm(true),
      onInstallCancel: () => this.resolveInstallConfirm(false),
      onInstallDismiss: () => this.resolveInstallDismiss(),
      onTaskSelect: (index) => void this.switchTask(index),
      onTaskClose: (index) => this.closeTask(index),
      onTaskCancel: () => this.cancelTaskList(),
      onOpenSettings: () => void this.openSettings(),
      onSettingSelect: (key) => void this.selectSetting(key),
      onAppExit: () => this.handleAppExit(),
      onAppBackground: () => {
        // 挂断键切后台：会话已由 Shell.hangup() 调用 pauseApp + 音频挂起，
        // 这里只停止宿主帧循环；activeTaskId/session 保留供任务列表切回。
        this.running = false;
        this.tasksPausedActive = false;
      },
      storeEnabled: true,
      screenSize: this.screenSizeValue,
      onOpenStore: () => this.openStore(),
      onStoreSelect: (index) => void this.openStoreEntry(index),
      onStoreUninstall: (index, keepRms) => void this.uninstallStoreEntry(index, keepRms),
    });
    this.rendererMode = options.rendererMode ?? loadRendererMode();
    this.appFramePresenter = createOffscreenPresenter(
      presenterPreferenceForRendererMode(this.rendererMode),
    );
    syncM3gBackend(this.m3gSlot, this.rendererMode, this.appFramePresenter);
    syncM3dBackend(this.m3dSlot, this.appFramePresenter, this.rendererMode);
    this.ui = new SymbianUi(this.canvas, {
      fontMode: this.fontRenderMode,
      presentAppFrame: (surface) => {
        const rawPixels = (surface as { peekPixels?: () => Uint8ClampedArray }).peekPixels?.();
        const pixels = rawPixels ?? surface.pixels;
        const gpuFrame =
          (this.m3gSlot.active ? this.m3gSlot.getCompositedFrame(pixels) : null) ??
          (this.m3dSlot.active ? this.m3dSlot.getCompositedFrame(pixels) : null);
        // 无滤镜且没有 GPU 叠加帧时，隐藏 Canvas2D 仍是最新权威源就直接作为
        // zrender Image 源；外部写像素（pixelsDirty）时改走呈现器直接上传原始
        // 像素，避免先 putImageData 到隐藏 canvas 再整帧拷贝。
        if (!gpuFrame && this.renderFilter === "none") {
          const hidden = canvas2dCurrentCanvasOf(surface);
          if (hidden) return hidden as HTMLCanvasElement;
        }
        this.appFramePresenter.present(surface, this.renderFilter, gpuFrame);
        return this.appFramePresenter.canvas;
      },
      filterPixels: (pixels, width, height) => {
        applyRenderFilter(pixels, width, height, this.renderFilter);
      },
      onIntent: (intent) => this.handleUiIntent(intent),
    });
    // 点阵字体异步就绪后重建 OS 文字布局，避免首帧固化回落字形。
    if (this.fontRenderMode === "pixel") {
      this.reloadPixelPainters(this.fontGeneration);
    }
  }

  get currentSession(): RuntimeSession | undefined {
    return this.session;
  }

  /**
   * 请求用户选择一台 Web Bluetooth 设备；必须在用户手势（点击/按键）中调用。
   * 非浏览器蓝牙后端或未注入蓝牙时返回 undefined。
   */
  async requestBluetoothDevice(): Promise<BluetoothDeviceInfo | undefined> {
    const backend = this.services?.bluetooth as BrowserBluetoothBackend | undefined;
    if (typeof backend?.requestDevice !== "function") return undefined;
    return backend.requestDevice();
  }

  /** iOS 等平台在用户手势中请求传感器权限；无权限 API 时直接返回 granted。 */
  async requestSensorPermission(): Promise<"granted" | "denied"> {
    return requestBrowserSensorPermission();
  }

  /** 前台会话当前读到的 `microedition.platform`（无会话时为 undefined）。 */
  get currentPlatform(): string | undefined {
    return this.session?.platform;
  }

  /** 当前 OS 整屏尺寸。 */
  get screenSize(): ScreenSize {
    return { ...this.screenSizeValue };
  }

  /** 当前设备档案 id。 */
  get deviceProfile(): string {
    return this.deviceProfileValue;
  }

  /**
   * 切换设备档案：更新平台串（含已存在任务的运行时系统属性），
   * 并把整屏切到该档案的原生分辨率。
   */
  setDeviceProfile(id: string): boolean {
    const profile = resolveDeviceProfile(id);
    const profileChanged = profile.id !== this.deviceProfileValue;
    this.deviceProfileValue = profile.id;
    const sizeChanged = this.applyScreenSize(deviceProfileSizeId(profile));
    for (const task of this.tasks) task.session.setDeviceProfile(profile);
    if (sizeChanged) {
      this.present();
    }
    return profileChanged || sizeChanged;
  }

  private applyScreenSize(size: ScreenSize | string): boolean {
    const next = resolveScreenSize(size);
    if (
      next.width === this.screenSizeValue.width &&
      next.height === this.screenSizeValue.height
    ) {
      return false;
    }
    this.screenSizeValue = next;
    this.shell.setScreenSize(next);
    for (const task of this.tasks) task.session.setScreenSize(next);
    return true;
  }

  /** 当前内存中保留的任务数（前台 + 后台暂停会话），供验收与设置显示。 */
  get taskCount(): number {
    return this.tasks.length;
  }

  /** 当前游戏速度倍率（1× / 2×）。 */
  get gameSpeed(): GameSpeed {
    return this.gameSpeedValue;
  }

  /** 当前逻辑帧率档位（Hz）。 */
  get logicFrameRate(): LogicFrameRate {
    return this.logicFrameRateValue;
  }

  /** 当前游戏虚拟时间（毫秒），供验收与调试读取（不触发推进）。 */
  virtualNow(): number {
    return this.gameClock.now();
  }

  /** 当前正在前台或最近被用户激活的任务 id；回主菜单后仍指向挂起任务。 */
  get foregroundTaskId(): string | undefined {
    return this.activeTaskId;
  }

  /** 工具栏切换音频风格时同步到所有任务会话的音频输出。 */
  setAudioStyle(style: AudioStyle): void {
    this.audioStyle = style;
    for (const task of this.tasks) task.audio.setStyle(style);
  }

  /** 调整主音量（0 = 静音），同时作用于所有任务会话的音乐与音效。 */
  setVolume(volume: number): void {
    this.audioVolume = Math.max(0, Math.min(100, Math.round(volume)));
    for (const task of this.tasks) task.audio.setVolume(this.audioVolume);
  }

  /** 切换屏幕滤镜并立即重绘当前 OS 画面。 */
  setRenderFilter(filter: RenderFilter): void {
    this.renderFilter = filter;
    this.present();
  }

  /** 切换应用帧渲染器（Canvas2D / WebGL1 / WebGL2）并立即重绘当前 OS 画面。 */
  setRendererMode(mode: RendererMode): void {
    if (mode === this.rendererMode) return;
    this.rendererMode = mode;
    this.m3gSlot.set(null);
    this.m3dSlot.set(null);
    this.appFramePresenter.dispose();
    this.appFramePresenter = createOffscreenPresenter(
      presenterPreferenceForRendererMode(mode),
    );
    syncM3gBackend(this.m3gSlot, mode, this.appFramePresenter);
    syncM3dBackend(this.m3dSlot, this.appFramePresenter, mode);
    this.present();
  }

  private rebuildPainters(): void {
    this.appPainter = createCanvasTextPainter(this.fontRenderMode, "j2mejs", this.fontSize);
    Font.setTextPainter(this.appPainter);
  }

  private reloadPixelPainters(generation: number): void {
    if (this.fontRenderMode !== "pixel") return;
    // 点阵字体可能尚未加载：就绪后重建绘制器并重画，避免静态画面留下回落字形。
    void preloadPixelFonts()
      .then(() => {
        if (generation !== this.fontGeneration || this.fontRenderMode !== "pixel") return;
        this.rebuildPainters();
        this.ui.refreshTypography();
        this.redrawForFontChange();
      })
      .catch(() => undefined);
  }

  /** 切换字体渲染并立即重绘当前 OS 画面（含前台应用）。 */
  setFontRenderMode(mode: FontRenderMode): void {
    this.fontRenderMode = mode;
    const generation = ++this.fontGeneration;
    this.rebuildPainters();
    this.ui.setFontMode(mode);
    this.redrawForFontChange();
    this.reloadPixelPainters(generation);
  }

  /** 切换应用字号（12/14/16px）并立即重绘；系统外壳紧凑档保持固定字号。 */
  setFontSize(size: FontSize): void {
    this.fontSize = size;
    const generation = ++this.fontGeneration;
    this.rebuildPainters();
    this.redrawForFontChange();
    this.reloadPixelPainters(generation);
  }

  /** 切换游戏速度倍率：所有任务共用同一逻辑帧步进节奏，立即按新倍率运行。 */
  setGameSpeed(speed: GameSpeed): void {
    this.gameSpeedValue = speed;
    this.needsPresent = true;
  }

  /** 切换逻辑帧率：重置累计并按当前时间重新起算节拍，避免突发补帧。 */
  setLogicFrameRate(rate: LogicFrameRate): void {
    if (this.logicFrameRateValue === rate) return;
    this.logicFrameRateValue = rate;
    this.lastTick = this.frame !== undefined ? performance.now() : 0;
    this.stepAccumulator = 0;
    this.needsPresent = true;
  }

  private redrawForFontChange(): void {
    const session = this.session;
    const interpreter = session?.interpreterInstance;
    if (session && interpreter && session.status !== "destroyed") {
      session.display.repaintRequested = true;
      try {
        session.display.render(interpreter);
      } catch (error) {
        console.error("[symbian] 字体切换重绘失败：", error);
      }
    }
    this.present();
  }

  /** 从系统存储载入已安装应用，填进菜单。 */
  async load(): Promise<void> {
    if (!this.settingsLoaded) {
      this.settingsLoaded = true;
      await this.loadDisplaySettings();
    }
    const apps = sortApps(await this.storage.listApps(), this.settingsSort);
    this.apps = apps;
    this.appIcons.clear();
    const cells = apps.map((app) => {
      // 菜单要的是解好的图标；原始 PNG/GIF 字节在这里解码一次。
      const icon = app.icon ? decodeIcon(app.icon) : undefined;
      if (icon) this.appIcons.set(app.uid, icon);
      return { label: app.midletName, icon };
    });
    this.shell.setApps(cells);
    this.refreshStoreState();
    this.needsPresent = true;
  }

  /** 主菜单选项页「导出应用」：把该应用所属套件的 JAR 下载到本地。 */
  private async exportApp(index: number): Promise<void> {
    const app = this.apps[index];
    if (!app) return;
    try {
      const jar = await this.storage.getJar(app.uid);
      if (!jar) throw new Error("缺少 JAR 数据");
      downloadJarFile(app.midletName, jar);
    } catch (error) {
      const message = this.errorText(error, "导出应用失败");
      diagnostics.error("symbian", "导出应用失败", { app: app.midletName, message });
      console.error("[symbian] 导出应用失败：", error);
    }
  }

  /** 选项页「卸载应用」：卸载整个套件并刷新菜单；可选保留 RMS。 */
  private async uninstall(index: number, keepRms = false): Promise<void> {
    const app = this.apps[index];
    if (!app) return;
    try {
      await this.uninstallApp(app, keepRms);
      this.shell.show("menu");
      this.needsPresent = true;
    } catch (error) {
      console.error("[symbian] 卸载应用失败：", error);
    }
  }

  /** 卸载套件并刷新菜单/商店；不改变当前视图，调用方自行决定去向。 */
  private async uninstallApp(app: AppRecord, keepRms: boolean): Promise<void> {
    // 卸载/升级前先销毁该套件的所有会话（含后台挂起任务），避免旧会话继续写回存档。
    for (const task of [...this.tasks]) {
      if (task.app.uid === app.uid) this.destroyTask(task);
    }
    const { uninstall } = await import("@gausszhou/j2me-symbian");
    await uninstall(this.storage, app.uid, { keepRms });
    this.networkRuntime?.removeSuite(app.uid);
    if (!keepRms) {
      this.fileStorage.remove(app.uid);
      this.pimStorage.remove(app.uid);
    }
    await this.load();
  }

  /**
   * 安装一个 JAR：预览 → S60 确认框（可跳过）→ 进度 → 成功/失败结果。
   * 失败会停在结果页并可读提示，不破坏已有安装。
   */
  async install(
    bytes: Uint8Array,
    options: {
      readonly confirm?: boolean;
      readonly returnTo?: "menu" | "store";
      /** 商店流程已经展示过「开始/下载」阶段，不再重复回退到开始页。 */
      readonly preDownloaded?: boolean;
    } = {},
  ): Promise<"installed" | "upgraded" | "unchanged" | "cancelled" | "failed"> {
    const { inspectJar, install, InstallError } = await import("@gausszhou/j2me-symbian");
    const leaveInstall = (message?: string): void => {
      if (options.returnTo === "store") {
        if (message) this.storeMessage = message;
        this.refreshStoreState();
        this.shell.show("store");
      } else {
        this.shell.show(this.apps.length > 0 ? "menu" : "standby");
      }
      this.needsPresent = true;
    };
    let preview;
    try {
      preview = inspectJar(bytes);
    } catch (error) {
      const message = this.errorText(error, "文件无法解析");
      await this.showInstallResult(false, "安装失败", message);
      leaveInstall(`安装失败：${message}`);
      return "failed";
    }
    const detail = [preview.vendor, preview.version].filter(Boolean).join(" ");
    if (options.confirm !== false) {
      this.shell.beginInstall(preview.name, detail || undefined);
      this.needsPresent = true;
      const confirmed = await new Promise<boolean>((resolve) => {
        this.pendingInstallConfirm = resolve;
      });
      if (!confirmed) {
        leaveInstall();
        return "cancelled";
      }
    }

    if (!options.preDownloaded) {
      this.shell.startInstall(preview.name, "正在准备安装…");
      await this.nextPaint();
      await new Promise<void>((resolve) => setTimeout(resolve, 20));
    }
    this.shell.installProgress(preview.name, "正在安装…", 0.8);
    // 让「正在安装」阶段真实上屏可辨，避免写入很快时只剩完成页。
    await this.nextPaint();
    await new Promise<void>((resolve) => setTimeout(resolve, 40));
    try {
      const result = await install(this.storage, bytes);
      await this.load();
      const text = result.status === "unchanged" ? "已安装（版本未变）" : "已安装";
      await this.showInstallResult(true, preview.name, text);
      leaveInstall();
      return result.status;
    } catch (error) {
      const message = error instanceof InstallError ? error.message : this.errorText(error, "安装失败");
      await this.showInstallResult(false, preview.name, message);
      leaveInstall(`安装失败：${message}`);
      return "failed";
    }
  }

  /** 让浏览器把刚更新的安装对话框画上一帧；无 rAF/后台标签页最多等一个超时。 */
  private nextPaint(): Promise<void> {
    this.needsPresent = true;
    return new Promise((resolve) => {
      let settled = false;
      const done = (): void => {
        if (settled) return;
        settled = true;
        resolve();
      };
      if (typeof requestAnimationFrame === "function") requestAnimationFrame(done);
      setTimeout(done, 60);
    });
  }

  private errorText(error: unknown, fallback: string): string {
    return error instanceof Error && error.message ? error.message : fallback;
  }

  private resolveInstallConfirm(confirmed: boolean): void {
    const resolve = this.pendingInstallConfirm;
    this.pendingInstallConfirm = undefined;
    resolve?.(confirmed);
  }

  private resolveInstallDismiss(): void {
    const resolve = this.pendingInstallDismiss;
    this.pendingInstallDismiss = undefined;
    resolve?.();
  }

  private async showInstallResult(ok: boolean, name: string, message: string): Promise<void> {
    if (this.shell.currentInstall) this.shell.finishInstall(ok, message);
    else this.shell.showInstallError(name, message);
    this.needsPresent = true;
    await new Promise<void>((resolve) => {
      this.pendingInstallDismiss = resolve;
    });
  }

  /**
   * 启动菜单里的第 index 个应用；已有任务则恢复，最多保留 maxTasks 个 Runtime。
   *
   * 每个任务拥有独立的 Runtime/Interpreter/DisplayHost/BrowserAudio：
   * 切到后台只调用 pauseApp 并停止推进（内存中的堆、线程栈、画面缓冲保留），
   * 切回前台调用 startApp 并继续逐帧执行；超出上限时只淘汰最久未用的后台任务。
   */
  async launch(index: number): Promise<void> {
    const app = this.apps[index];
    if (!app) return;
    await this.launchApp(app);
  }

  /** 启动指定应用记录（菜单项或商店条目已解析成 AppRecord）。 */
  private async launchApp(app: AppRecord): Promise<void> {
    let session: RuntimeSession | undefined;
    let taskAudio: BrowserAudio | undefined;
    let networkBackend: BrowserNetworkBackend | undefined;
    try {
      const existing = this.tasks.find((task) => task.app.id === app.id);
      if (existing) {
        if (existing.session.status !== "destroyed") {
          this.activateTask(existing);
          return;
        }
        this.tasks = this.tasks.filter((task) => task !== existing);
      }
      const record = await this.storage.getPackage(app.uid);
      const jar = await this.storage.getJar(app.uid);
      if (!record || !jar) return;
      networkBackend =
        this.networkRuntime && !this.services?.network
          ? this.networkRuntime.createBackend({
              id: app.uid,
              name: record.name || app.midletName,
              ...(app.vendor ? { vendor: app.vendor } : {}),
            })
          : undefined;
      const services = networkBackend
        ? { ...(this.services ?? {}), network: networkBackend }
        : this.services;

      // 空闲后启动首个任务时把虚拟时间对齐到真实当前时间；
      // 已有任务时继续共用同一虚拟时钟，保持任务间时间连续。
      if (this.tasks.length === 0) this.gameClock.reset();
      const storage = await this.sessionStorage(app.uid);
      taskAudio = new BrowserAudio(undefined, this.audioStyle, this.audioVolume);
      session = new RuntimeSession({
        record,
        app,
        jar,
        storage,
        audio: taskAudio,
        clock: () => this.gameClock.now(),
        screenSize: this.screenSizeValue,
        deviceProfile: resolveDeviceProfile(this.deviceProfileValue),
        fileStorage: this.fileStorage,
        pimStorage: this.pimStorage,
        services,
        m3gBackend: this.m3gSlot,
        m3dBackend: this.m3dSlot,
      });
      session.start();
      const now = Date.now();
      const task: TaskEntry = {
        app: { ...app, lastLaunched: now },
        session,
        audio: taskAudio,
        lastUsed: now,
      };
      this.tasks.push(task);
      // 更新最近使用时间，菜单的最近启动排序会跟着变化。
      void this.storage.putApp(task.app).catch(() => undefined);
      void this.storage.putPackage({ ...record, lastLaunched: now }).catch(() => undefined);
      this.enforceTaskLimit(task.app.id);
      this.activateTask(task, true);
    } catch (error) {
      // 缺类（例如尚未支持的 M3D/Mascot Capsule）等启动期异常必须被宿主接住，
      // 否则会变成未处理的 Promise 拒绝并反复刷屏。
      const message = error instanceof Error ? error.message : String(error);
      diagnostics.error("symbian", "应用启动失败", { app: app.midletName, message });
      console.error("[symbian] 应用启动失败：", error);
      networkBackend?.close();
      if (session) {
        try {
          session.destroy();
        } catch {
          // 启动失败时会话可能尚未完整初始化
        }
        this.tasks = this.tasks.filter((task) => task.session !== session);
      }
      try {
        taskAudio?.stop();
      } catch {
        // 尚未创建 AudioContext 时无需处理
      }
      if (this.session === session) {
        this.session = undefined;
        this.activeTaskId = undefined;
        this.running = false;
        try {
          this.shell.closeApp();
        } catch {
          // 还没进入应用视图
        }
      }
      this.onError?.(error);
    }
  }

  private activateTask(task: TaskEntry, fresh = false): void {
    if (task.session.status === "destroyed") {
      this.tasks = this.tasks.filter((candidate) => candidate !== task);
      return;
    }
    if (this.activeTaskId && this.activeTaskId !== task.app.id) {
      const previous = this.tasks.find((candidate) => candidate.app.id === this.activeTaskId);
      if (previous && previous.session.status === "running") previous.session.pause();
    }
    if (!fresh && task.session.status === "paused") task.session.resume();
    task.lastUsed = Date.now();
    this.activeTaskId = task.app.id;
    this.session = task.session;
    this.running = true;
    this.tasksPausedActive = false;
    this.shell.launch(task.session);
    this.needsPresent = true;
  }

  /** 销毁单个任务：调用 destroyApp(true)、停止音频并从内存任务表移除。 */
  private destroyTask(task: TaskEntry): void {
    const wasActive = this.activeTaskId === task.app.id;
    this.tasks = this.tasks.filter((candidate) => candidate !== task);
    try {
      task.session.destroy();
    } catch (error) {
      diagnostics.warn("symbian", "销毁后台任务失败", {
        app: task.app.midletName,
        message: error instanceof Error ? error.message : String(error),
      });
    }
    try {
      task.audio.stop();
    } catch {
      // 无 AudioContext 时忽略
    }
    if (wasActive) {
      this.session = undefined;
      this.activeTaskId = undefined;
      this.running = false;
      this.tasksPausedActive = false;
      this.needsPresent = true;
    }
  }

  /** 超出 maxTasks 时按 LRU 销毁最久未使用的后台任务；前台与刚启动的任务不淘汰。 */
  private enforceTaskLimit(keepId: string): void {
    while (this.tasks.length > this.maxTasks) {
      const candidates = this.tasks
        .filter((task) => task.app.id !== this.activeTaskId && task.app.id !== keepId)
        .sort((a, b) => a.lastUsed - b.lastUsed);
      const victim = candidates[0];
      if (!victim) break;
      diagnostics.info("symbian", "后台任务超出上限，按 LRU 关闭", {
        app: victim.app.midletName,
        maxTasks: this.maxTasks,
      });
      this.destroyTask(victim);
      this.onTaskEvicted?.(victim.app.midletName);
    }
  }

  private handleAppExit(): void {
    if (this.activeTaskId) {
      const active = this.tasks.find((task) => task.app.id === this.activeTaskId);
      if (active) {
        this.tasks = this.tasks.filter((task) => task !== active);
        try {
          active.audio.stop();
        } catch {
          // 会话已停止音频时忽略
        }
      }
    }
    this.session = undefined;
    this.activeTaskId = undefined;
    this.running = false;
    this.tasksPausedActive = false;
    this.needsPresent = true;
  }

  private taskCells() {
    return this.tasks.map((task) => ({
      label: task.app.midletName,
    }));
  }

  /** 打开任务列表（前台应用会暂停，后台不再执行 runSlice）。 */
  openTasks(): void {
    this.tasksReturnView = this.shell.currentView === "app" ? "app" : this.shell.currentView === "standby" ? "standby" : "menu";
    if (this.session && this.running) {
      this.session.pause();
      this.running = false;
      this.tasksPausedActive = true;
    }
    const active = this.tasks.find((task) => task.app.id === this.activeTaskId);
    this.shell.openTasks(this.taskCells(), active?.app.midletName);
    this.needsPresent = true;
  }

  private switchTask(index: number): void {
    const task = this.tasks[index];
    if (!task) return;
    this.activateTask(task);
  }

  /** 任务列表左软键「关闭」：结束并移除当前选中的任务，留在任务列表。 */
  private closeTask(index: number): void {
    const task = this.tasks[index];
    if (!task) return;
    const wasActive = this.activeTaskId === task.app.id;
    this.destroyTask(task);
    if (wasActive) {
      // 前台任务已销毁：丢掉外壳里的旧引用，返回时不能回到不存在的应用视图。
      if (this.tasksReturnView === "app") this.tasksReturnView = "menu";
      this.shell.clearTasks();
    }
    const active = this.tasks.find((candidate) => candidate.app.id === this.activeTaskId);
    this.shell.setTasks(this.taskCells(), active?.app.midletName);
    this.needsPresent = true;
  }

  /** 任务列表页主页键「清空」：结束并移除全部前台/后台任务，留在空列表。 */
  clearTasks(): void {
    for (const task of [...this.tasks]) this.destroyTask(task);
    this.tasks = [];
    this.tasksPausedActive = false;
    this.shell.clearTasks();
    this.needsPresent = true;
    if (this.tasksReturnView === "app") this.tasksReturnView = "menu";
  }

  private cancelTaskList(): void {
    const active = this.tasks.find((task) => task.app.id === this.activeTaskId);
    if (this.tasksPausedActive && active && active.session.status === "paused") {
      active.session.resume();
      this.session = active.session;
      this.running = true;
      this.shell.launch(active.session);
    } else {
      // 前台任务已被清空/销毁时不能回到已经不存在的应用视图。
      const view = this.tasksReturnView === "app" && this.tasks.length === 0 ? "menu" : this.tasksReturnView;
      this.shell.show(view);
    }
    this.tasksPausedActive = false;
    this.needsPresent = true;
  }

  /**
   * 把前台应用挂到后台并回到主菜单，保留任务与内存状态。
   * 之后可从菜单重新进入同一应用，或启动别的应用后通过任务列表切回。
   * 返回是否真的执行了挂起（非应用视图返回 false）。
   */
  goHome(): boolean {
    if (this.shell.currentView !== "app") return false;
    const active = this.tasks.find((task) => task.app.id === this.activeTaskId);
    if (!active) return false;
    if (active.session.status === "running") active.session.pause();
    this.running = false;
    this.tasksPausedActive = false;
    this.shell.show("menu");
    this.needsPresent = true;
    return true;
  }

  private settingsItems() {
    return [
      {
        key: "menuLayout",
        label: "应用列表布局",
        value: this.settingsLayout === "grid" ? "宫格" : "列表",
      },
      {
        key: "menuSort",
        label: "应用排序",
        value: this.settingsSort === "name" ? "按名称" : "按时间",
      },
      {
        key: "appCount",
        label: "已安装应用",
        value: `${this.apps.length}`,
      },
    ];
  }

  private async openSettings(): Promise<void> {
    await this.loadDisplaySettings();
    this.shell.setSettings(this.settingsItems());
    this.shell.openSettings();
    this.needsPresent = true;
  }

  private async selectSetting(key: string): Promise<void> {
    if (key === "menuLayout") {
      this.settingsLayout = this.settingsLayout === "grid" ? "list" : "grid";
      this.shell.setMenuLayout(this.settingsLayout);
      await this.storage.setSetting("custom:menuLayout", this.settingsLayout);
    } else if (key === "menuSort") {
      this.settingsSort = this.settingsSort === "time" ? "name" : "time";
      await this.storage.setSetting("custom:menuSort", this.settingsSort);
      // 重新载入应用并按新顺序刷新主菜单条目，`this.apps` 与 cells 的下标保持一致。
      await this.load();
    } else {
      return;
    }
    this.shell.setSettings(this.settingsItems());
    this.needsPresent = true;
  }

  /** 读取主菜单布局与排序设置（每次打开设置页也重读，避免多标签页过期）。 */
  private async loadDisplaySettings(): Promise<void> {
    const [layout, sort] = await Promise.all([
      this.storage.getSetting<"list" | "grid">("custom:menuLayout"),
      this.storage.getSetting<AppSort>("custom:menuSort"),
    ]);
    this.settingsLayout = layout === "grid" ? "grid" : "list";
    this.settingsSort = sort === "name" ? "name" : "time";
    this.shell.setMenuLayout(this.settingsLayout);
  }

  /**
   * 启动会话前把该应用的 RMS 全部预取到同步缓存，避免 MIDlet 启动时读不到旧存档。
   */
  private async sessionStorage(uid: string): Promise<SessionStorage> {
    const cache = new Map<string, PersistedStore>();
    try {
      for (const entry of await this.storage.listRms(uid)) {
        if (entry.data !== null && entry.data !== undefined) {
          cache.set(entry.store, entry.data as PersistedStore);
        }
      }
    } catch (error) {
      console.warn("[symbian] 预取应用存档失败：", error);
    }
    return {
      forApp: (requested) => ({
        load: (name) => (requested === uid ? cache.get(name) : undefined),
        save: (name, value) => {
          if (requested !== uid) return;
          cache.set(name, value);
          void this.storage.saveRms(uid, name, value).catch((error) => {
            console.error("[symbian] 写入应用存档失败：", error);
          });
        },
        remove: (name) => {
          if (requested !== uid) return;
          cache.delete(name);
          void this.storage.saveRms(uid, name, null).catch((error) => {
            console.error("[symbian] 删除应用存档失败：", error);
          });
        },
        list: () => (requested === uid ? [...cache.keys()] : []),
      }),
    };
  }

  /** 处理一个按键（宿主在 keydown 里调用）。返回是否被 OS 消费。 */
  handleKey(code: number): boolean {
    const handled = this.shell.handleKey(code);
    if (handled) this.needsPresent = true;
    return handled;
  }

  handleKeyUp(code: number): void {
    this.shell.handleKeyUp(code);
    if (this.shell.currentView !== "app") this.needsPresent = true;
  }

  /**
   * 挂断/结束键：独立于右软键，应用视图下把应用切到后台并回菜单。
   *
   * 不销毁会话：调用 pauseApp、挂起音频、停止帧循环，任务保留在内存任务表中，
   * 可从菜单重新进入或通过任务列表切回。返回是否执行了切后台。
   */
  hangup(): boolean {
    if (this.shell.currentView !== "app") return false;
    this.shell.hangup();
    this.needsPresent = true;
    return true;
  }

  /** 启动帧循环。 */
  start(): void {
    if (this.frame !== undefined) return;
    const tick = (now: number): void => {
      this.frame = requestAnimationFrame(tick);

      this.fpsFrames += 1;
      if (now - this.fpsWindowStart >= 1000) {
        const elapsed = now - this.fpsWindowStart;
        const fps = Math.round((this.fpsFrames * 1000) / elapsed);
        const ifps = Math.round((this.ifpsFrames * 1000) / elapsed);
        this.fpsFrames = 0;
        this.ifpsFrames = 0;
        this.fpsWindowStart = now;
        this.onFps?.(fps);
        this.onIfps?.(ifps);
      }

      // 用时间累加把应用推进限制在 60Hz：高刷新率屏幕/无节制 rAF 不会让
      // 游戏逻辑跟着跑到 120/144Hz；逻辑帧率档位决定单步虚拟时间，倍速再放大每秒逻辑帧数。
      const frameRate = this.logicFrameRateValue;
      // lastTick 为 0 只表示首拍/恢复后的第一拍，按 0 真实时间累计，
      // 不发放合成步长；切档时由 setter 对齐到当前时间。
      const delta = this.lastTick === 0 ? 0 : now - this.lastTick;
      this.lastTick = now;
      if (!this.running || !this.session) {
        this.stepAccumulator = 0;
      } else {
        const plan = planLogicSteps(
          this.stepAccumulator,
          delta,
          frameRate,
          this.gameSpeedValue,
        );
        this.stepAccumulator = plan.accumulatorMs;
        let steps = 0;
        let appPainted = false;
        while (steps < plan.steps) {
          steps += 1;
          this.gameClock.advance(plan.stepMs);
          let alive: boolean;
          const currentSession = this.session;
          try {
            alive = currentSession.step();
            if (currentSession.paintedLastStep) appPainted = true;
          } catch (error) {
            // 未捕获的 Java 异常不能打断 rAF：关闭出错应用回到菜单，并把
            // 可读原因交给宿主状态行（M3G-1 等「优雅失败」路径依赖这里）。
            const message = error instanceof Error ? error.message : String(error);
            diagnostics.error("symbian", "应用运行异常", { message });
            console.error("[symbian] 应用运行异常：", error);
            this.running = false;
            this.session = undefined;
            this.shell.closeApp();
            this.handleAppExit();
            this.onError?.(error);
            break;
          }
          if (!alive) {
            this.running = false;
            this.session = undefined;
            this.shell.closeApp();
            this.handleAppExit();
            break;
          }
        }
        if (appPainted) {
          this.needsPresent = true;
          this.ifpsFrames += 1;
        }
      }

      const clockMinute = Math.floor(Date.now() / 60000);
      if (clockMinute !== this.lastClockMinute) this.needsPresent = true;
      // 只有需要更新画面（应用重绘 / 壳状态变化 / 分钟变化）时才上屏，
      // 避免静态菜单、待机或暂停应用在 60fps 下反复全量重绘 zrender。
      if (this.needsPresent && now - this.lastPaint >= 15) {
        this.lastPaint = now;
        this.present();
      }
    };
    this.frame = requestAnimationFrame(tick);
  }

  stop(): void {
    if (this.frame !== undefined) cancelAnimationFrame(this.frame);
    this.frame = undefined;
  }

  /** 释放浏览器侧呈现资源（WebGL 上下文等）。 */
  dispose(): void {
    this.stop();
    this.m3gSlot.dispose();
    this.m3dSlot.dispose();
    this.appFramePresenter.dispose();
  }

  /** 应用商店清单由浏览器宿主读取 samples.json 后注入。 */
  setStoreCatalog(samples: readonly SampleGame[], unavailable = false): void {
    const generation = ++this.storeCatalogGeneration;
    this.storeCatalog = [...samples];
    this.storeCatalogLoaded = true;
    this.storeUnavailable = unavailable;
    this.storeIcons.clear();
    this.refreshStoreState();
    if (!unavailable) void this.loadStoreIcons(generation);
  }

  /** 传入图标的相对/绝对地址，统一解成 DecodedIcon；失败返回 undefined。 */
  private async fetchStoreIcon(location: string): Promise<DecodedIcon | undefined> {
    try {
      const url = /^(?:data:|blob:|https?:)/i.test(location)
        ? location
        : publicUrl(location);
      const response = await fetch(url);
      if (!response.ok) return undefined;
      const bytes = new Uint8Array(await response.arrayBuffer());
      return bytes.length > 0 ? decodeIcon(bytes) : undefined;
    } catch {
      return undefined;
    }
  }

  private async loadStoreIcons(generation: number): Promise<void> {
    const locations = new Set<string>();
    for (const sample of this.storeCatalog) {
      if (sample.icon) locations.add(sample.icon);
    }
    if (locations.size === 0) return;
    await Promise.all(
      [...locations].map(async (location) => {
        if (this.storeIcons.has(location)) return;
        const icon = await this.fetchStoreIcon(location);
        if (generation !== this.storeCatalogGeneration) return;
        this.storeIcons.set(location, icon ?? null);
      }),
    );
    if (generation !== this.storeCatalogGeneration) return;
    this.refreshStoreState();
    this.present();
  }

  private resolveStoreIcon(sample: SampleGame): DecodedIcon | undefined {
    if (sample.icon) {
      const cached = this.storeIcons.get(sample.icon);
      if (cached) return cached;
    }
    if (sample.uid) {
      const installedIcon = this.appIcons.get(sample.uid);
      if (installedIcon) return installedIcon;
    }
    const installedApp = this.apps.find((app) =>
      isSampleInstalled(sample, [{ id: app.uid, name: app.midletName }]),
    );
    return installedApp ? this.appIcons.get(installedApp.uid) : undefined;
  }

  /** 进入 Symbian 内建应用商店视图。 */
  openStore(): void {
    this.refreshStoreState();
    this.shell.openStore();
  }

  private refreshStoreState(): void {
    const installed = this.apps.map((app) => ({ id: app.uid, name: app.midletName }));
    const items = this.storeCatalog.map((sample) => ({
      name: sample.name,
      installed: isSampleInstalled(sample, installed),
      busy: sample.url === this.storeBusyUrl,
      icon: this.resolveStoreIcon(sample),
    }));
    const message =
      this.storeMessage ??
      (!this.storeCatalogLoaded
        ? "正在载入应用商店…"
        : this.storeUnavailable
          ? "应用商店不可用"
          : items.length === 0
            ? "应用商店暂无可安装应用"
            : undefined);
    this.shell.setStoreItems(items, message);
    this.needsPresent = true;
  }

  /** 商店条目对应的已安装应用记录（按 uid 或完整同名匹配）。 */
  private installedAppForSample(sample: SampleGame): AppRecord | undefined {
    const installed = this.apps.map((app) => ({ id: app.uid, name: app.midletName }));
    if (!isSampleInstalled(sample, installed)) return undefined;
    return this.apps.find((app) =>
      isSampleInstalled(sample, [{ id: app.uid, name: app.midletName }]),
    );
  }

  /** 商店确认键/单击：已安装就启动，未安装才走安装流程。 */
  private async openStoreEntry(index: number): Promise<void> {
    const sample = this.storeCatalog[index];
    if (!sample) return;
    const app = this.installedAppForSample(sample);
    if (app) {
      await this.launchApp(app);
      return;
    }
    await this.installStoreSample(index);
  }

  /** 商店选项页的卸载：作用对象是商店当前条目，完成后留在商店。 */
  private async uninstallStoreEntry(index: number, keepRms = false): Promise<void> {
    const sample = this.storeCatalog[index];
    if (!sample) return;
    const app = this.installedAppForSample(sample);
    if (!app) return;
    try {
      await this.uninstallApp(app, keepRms);
      this.storeMessage = keepRms
        ? `已卸载「${sample.name}」，存档已保留`
        : `已卸载「${sample.name}」`;
      this.refreshStoreState();
      if (this.shell.currentView !== "store") this.shell.show("store");
    } catch (error) {
      console.error("[symbian] 商店卸载应用失败：", error);
    }
  }

  private async installStoreSample(index: number): Promise<void> {
    if (this.storeBusyUrl) return;
    const sample = this.storeCatalog[index];
    if (!sample) return;
    const installed = this.apps.map((app) => ({ id: app.uid, name: app.midletName }));
    if (isSampleInstalled(sample, installed)) return;
    this.storeBusyUrl = sample.url;
    this.storeMessage = undefined;
    this.refreshStoreState();
    // 先展示「开始安装」；随后流式下载实时更新下载进度。
    this.shell.startInstall(sample.name, "正在连接下载…");
    this.needsPresent = true;
    await this.nextPaint();
    try {
      const response = await fetch(encodeURI(sample.url));
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      this.shell.downloadInstall(sample.name, 0, "正在下载…");
      await this.nextPaint();
      const bytes = await readResponseBytes(response, ({ loaded, total }) => {
        const ratio = total && total > 0 ? Math.min(1, loaded / total) : undefined;
        const message =
          total && total > 0
            ? `${formatBytes(loaded)} / ${formatBytes(total)}`
            : `已下载 ${formatBytes(loaded)}`;
        this.shell.downloadInstall(sample.name, ratio, message);
        this.needsPresent = true;
      });
      if (bytes.length === 0) throw new Error("下载到的是空文件");
      this.storeBusyUrl = undefined;
      await this.install(bytes, { confirm: false, returnTo: "store", preDownloaded: true });
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.storeMessage = `「${sample.name}」载入失败：${reason}`;
      this.storeBusyUrl = undefined;
      this.refreshStoreState();
      if (this.shell.currentView !== "store") this.shell.show("store");
    } finally {
      this.storeBusyUrl = undefined;
      this.refreshStoreState();
    }
  }

  /** 把 Shell 快照交给 zrender 渲染器。 */
  present(): void {
    this.lastClockMinute = Math.floor(Date.now() / 60000);
    this.needsPresent = false;
    this.ui.render(this.shell.snapshot());
  }

  /**
   * 接收 zrender 的语义意图（条目激活 / 软键）。
   *
   * 渲染器不直接改状态：这里调 Shell 的方法，下一次 present 再刷新画面。
   */
  private handleUiIntent(intent: SymbianUiIntent): void {
    if (intent.kind === "activate") {
      this.shell.activate(intent.view, intent.index);
    } else {
      if (intent.view !== this.shell.currentView) return;
      if (intent.view === "app") {
        const code = intent.side === "left" ? KEY.softLeft : KEY.softRight;
        this.shell.handleKey(code);
        this.shell.handleKeyUp(code);
      } else {
        this.shell.perform(intent.side === "left" ? "soft-left" : "soft-right");
      }
    }
    this.present();
  }
}

/** 供宿主查询：这个应用记录是否可启动（缺 JAR 时给出明确提示）。 */
export async function describeApp(
  storage: OsStorage,
  app: AppRecord,
): Promise<{ record: PackageRecord | undefined; hasJar: boolean }> {
  const record = await storage.getPackage(app.uid);
  const jar = await storage.getJar(app.uid);
  return { record, hasJar: jar !== undefined };
}
