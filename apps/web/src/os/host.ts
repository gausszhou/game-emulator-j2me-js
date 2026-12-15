import { Shell, RuntimeSession, decodeIcon, type SessionStorage } from "@gausszhou/j2me-symbian";
import { Screen } from "@gausszhou/j2me-symbian";
import type { OsStorage } from "@gausszhou/j2me-symbian";
import type { AppRecord, PackageRecord } from "@gausszhou/j2me-symbian";
import { diagnostics, type PersistedStore } from "@gausszhou/j2me";
import { BrowserAudio, loadAudioStyle, type AudioStyle } from "../emulator/audio.ts";
import { applyRenderFilter, loadRenderFilter, type RenderFilter } from "../emulator/renderFilter.ts";
import { loadFontRenderMode, type FontRenderMode } from "../emulator/fontRender.ts";
import { Font } from "@gausszhou/j2me-midp";
import { createCanvasTextPainter, preloadPixelFonts } from "../emulator/textPainter.ts";

/**
 * Symbian 外壳在浏览器里的驱动器（S3）。
 *
 * 分工（ADR-0015）：
 * - `@gausszhou/j2me-symbian` 负责 OS 逻辑与合成，完全 DOM-free；
 * - 这里只做三件事：把 `Screen.pixels` 画上 canvas、把 DOM 按键喂给 Shell、
 *   用 requestAnimationFrame 驱动「OS 一帧 + 应用一帧」。
 *
 * 因此这个文件是**唯一**允许出现 `requestAnimationFrame` / `canvas` 的地方。
 */
export interface OsHostOptions {
  readonly canvas: HTMLCanvasElement;
  readonly storage: OsStorage;
  readonly width?: number;
  readonly height?: number;
  /** 每秒回报一次实际帧率，供界面状态行显示。 */
  readonly onFps?: (fps: number) => void;
  /** 应用运行期未捕获异常（例如 M3G 暂不支持）：关闭应用并交给宿主提示。 */
  readonly onError?: (error: unknown) => void;
  readonly renderFilter?: RenderFilter;
  readonly fontRenderMode?: FontRenderMode;
}

export class OsHost {
  readonly shell: Shell;
  private readonly canvas: HTMLCanvasElement;
  private readonly context: CanvasRenderingContext2D;
  private readonly storage: OsStorage;
  private readonly audio: BrowserAudio;
  private session: RuntimeSession | undefined;
  private apps: AppRecord[] = [];
  private tasks: Array<{ app: AppRecord; session: RuntimeSession; lastUsed: number }> = [];
  private activeTaskId: string | undefined;
  private tasksReturnView: "menu" | "standby" | "app" = "menu";
  private tasksPausedActive = false;
  private pendingInstallConfirm: ((confirmed: boolean) => void) | undefined;
  private pendingInstallDismiss: (() => void) | undefined;
  private settingsLayout: "list" | "grid" = "list";
  private settingsLoaded = false;
  private frame: number | undefined;
  private lastPaint = 0;
  private lastTick = 0;
  private stepAccumulator = 0;
  private fpsWindowStart = performance.now();
  private fpsFrames = 0;
  private readonly onFps: ((fps: number) => void) | undefined;
  private readonly onError: ((error: unknown) => void) | undefined;
  private renderFilter: RenderFilter;
  private fontRenderMode: FontRenderMode;
  /** 字体模式切换序号：丢弃过期的异步点阵字体重绘。 */
  private fontGeneration = 0;
  /** 应用运行中：每帧都要推进字节码。 */
  private running = false;

  constructor(options: OsHostOptions) {
    this.canvas = options.canvas;
    const context = options.canvas.getContext("2d");
    if (!context) throw new Error("canvas 2d 上下文不可用");
    this.context = context;
    this.storage = options.storage;
    this.onFps = options.onFps;
    this.onError = options.onError;
    this.renderFilter = options.renderFilter ?? loadRenderFilter();
    this.fontRenderMode = options.fontRenderMode ?? loadFontRenderMode();
    this.audio = new BrowserAudio(undefined, loadAudioStyle());
    // 中文要靠宿主的字体绘制器；核心保持 DOM-free，所以在这里注入。
    Font.setTextPainter(createCanvasTextPainter(this.fontRenderMode));

    this.shell = new Shell({
      clock: () => new Date(),
      onSelect: (index) => void this.launch(index),
      onUninstall: (index, keepRms) => void this.uninstall(index, keepRms),
      onInstallConfirm: () => this.resolveInstallConfirm(true),
      onInstallCancel: () => this.resolveInstallConfirm(false),
      onInstallDismiss: () => this.resolveInstallDismiss(),
      onTaskSelect: (index) => void this.switchTask(index),
      onTaskCancel: () => this.cancelTaskList(),
      onOpenSettings: () => void this.openSettings(),
      onSettingSelect: (key) => void this.selectSetting(key),
      onAppExit: () => this.handleAppExit(),
    });
  }

  get currentSession(): RuntimeSession | undefined {
    return this.session;
  }

  /** 工具栏切换音频风格时同步到 OS 模式共用的音频输出。 */
  setAudioStyle(style: AudioStyle): void {
    this.audio.setStyle(style);
  }

  /** 切换屏幕滤镜并立即重绘当前 OS 画面。 */
  setRenderFilter(filter: RenderFilter): void {
    this.renderFilter = filter;
    this.present();
  }

  /** 切换字体渲染并立即重绘当前 OS 画面（含前台应用）。 */
  setFontRenderMode(mode: FontRenderMode): void {
    this.fontRenderMode = mode;
    const generation = ++this.fontGeneration;
    Font.setTextPainter(createCanvasTextPainter(mode));
    this.redrawForFontChange();
    if (mode !== "pixel") return;
    // 点阵字体可能尚未加载：就绪后重建绘制器并重画，避免静态画面留下回落字形。
    void preloadPixelFonts()
      .then(() => {
        if (generation !== this.fontGeneration || this.fontRenderMode !== "pixel") return;
        Font.setTextPainter(createCanvasTextPainter("pixel"));
        this.redrawForFontChange();
      })
      .catch(() => undefined);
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
    const apps = await this.storage.listApps();
    this.apps = apps;
    if (!this.settingsLoaded) {
      this.settingsLoaded = true;
      const saved = await this.storage.getSetting<"list" | "grid">("custom:menuLayout");
      this.settingsLayout = saved === "grid" ? "grid" : "list";
      this.shell.setMenuLayout(this.settingsLayout);
    }
    this.shell.setApps(
      apps.map((app) => ({
        label: app.midletName,
        // 菜单要的是解好的图标；原始 PNG/GIF 字节在这里解码一次。
        icon: app.icon ? decodeIcon(app.icon) : undefined,
      })),
    );
  }

  /** 选项页「卸载应用」：卸载整个套件并刷新菜单；可选保留 RMS。 */
  private async uninstall(index: number, keepRms = false): Promise<void> {
    const app = this.apps[index];
    if (!app) return;
    try {
      const { uninstall } = await import("@gausszhou/j2me-symbian");
      await uninstall(this.storage, app.uid, { keepRms });
      await this.load();
      this.shell.show("menu");
    } catch (error) {
      console.error("[symbian] 卸载应用失败：", error);
    }
  }

  /**
   * 安装一个 JAR：预览 → S60 确认框（可跳过）→ 进度 → 成功/失败结果。
   * 失败会停在结果页并可读提示，不破坏已有安装。
   */
  async install(
    bytes: Uint8Array,
    options: { readonly confirm?: boolean } = {},
  ): Promise<"installed" | "upgraded" | "unchanged" | "cancelled" | "failed"> {
    const { inspectJar, install, InstallError } = await import("@gausszhou/j2me-symbian");
    let preview;
    try {
      preview = inspectJar(bytes);
    } catch (error) {
      await this.showInstallResult(false, "安装失败", this.errorText(error, "文件无法解析"));
      this.shell.show(this.apps.length > 0 ? "menu" : "standby");
      return "failed";
    }
    const detail = [preview.vendor, preview.version].filter(Boolean).join(" ");
    if (options.confirm !== false) {
      this.shell.beginInstall(preview.name, detail || undefined);
      const confirmed = await new Promise<boolean>((resolve) => {
        this.pendingInstallConfirm = resolve;
      });
      if (!confirmed) {
        this.shell.show(this.apps.length > 0 ? "menu" : "standby");
        return "cancelled";
      }
    }

    this.shell.installProgress(preview.name, "正在安装…", 0.35);
    try {
      const result = await install(this.storage, bytes);
      await this.load();
      const text = result.status === "unchanged" ? "已安装（版本未变）" : "已安装";
      await this.showInstallResult(true, preview.name, text);
      this.shell.show(this.apps.length > 0 ? "menu" : "standby");
      return result.status;
    } catch (error) {
      const message = error instanceof InstallError ? error.message : this.errorText(error, "安装失败");
      await this.showInstallResult(false, preview.name, message);
      this.shell.show(this.apps.length > 0 ? "menu" : "standby");
      return "failed";
    }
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
    await new Promise<void>((resolve) => {
      this.pendingInstallDismiss = resolve;
    });
  }

  /** 启动菜单里的第 index 个应用；已有任务则切回，最多保留 2 个 Runtime。 */
  async launch(index: number): Promise<void> {
    const app = this.apps[index];
    if (!app) return;
    const existing = this.tasks.find((task) => task.app.id === app.id);
    if (existing) {
      this.activateTask(existing);
      return;
    }
    const record = await this.storage.getPackage(app.uid);
    const jar = await this.storage.getJar(app.uid);
    if (!record || !jar) return;

    const storage = await this.sessionStorage(app.uid);
    const session = new RuntimeSession({
      record,
      app,
      jar,
      storage,
      audio: this.audio,
    });
    session.start();
    const now = Date.now();
    const task = { app: { ...app, lastLaunched: now }, session, lastUsed: now };
    this.tasks.push(task);
    // 更新最近使用时间，菜单的最近启动排序会跟着变化。
    void this.storage.putApp(task.app).catch(() => undefined);
    void this.storage.putPackage({ ...record, lastLaunched: now }).catch(() => undefined);
    this.enforceTaskLimit(task.app.id);
    this.activateTask(task, true);
  }

  private activateTask(
    task: { app: AppRecord; session: RuntimeSession; lastUsed: number },
    fresh = false,
  ): void {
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
  }

  /** 最多保留前台 + 一个后台 Runtime，超出按 LRU 销毁最久未使用的后台任务。 */
  private enforceTaskLimit(keepId: string): void {
    while (this.tasks.length > 2) {
      const candidates = this.tasks
        .filter((task) => task.app.id !== this.activeTaskId && task.app.id !== keepId)
        .sort((a, b) => a.lastUsed - b.lastUsed);
      const victim = candidates[0];
      if (!victim) break;
      victim.session.destroy();
      this.tasks = this.tasks.filter((task) => task !== victim);
    }
  }

  private handleAppExit(): void {
    if (this.activeTaskId) {
      this.tasks = this.tasks.filter((task) => task.app.id !== this.activeTaskId);
    }
    this.session = undefined;
    this.activeTaskId = undefined;
    this.running = false;
    this.tasksPausedActive = false;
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
  }

  private switchTask(index: number): void {
    const task = this.tasks[index];
    if (!task) return;
    this.activateTask(task);
  }

  private cancelTaskList(): void {
    const active = this.tasks.find((task) => task.app.id === this.activeTaskId);
    if (this.tasksPausedActive && active && active.session.status === "paused") {
      active.session.resume();
      this.session = active.session;
      this.running = true;
      this.shell.launch(active.session);
    } else {
      this.shell.show(this.tasksReturnView);
    }
    this.tasksPausedActive = false;
  }

  private settingsItems() {
    return [
      {
        key: "menuLayout",
        label: "应用列表布局",
        value: this.settingsLayout === "grid" ? "宫格" : "列表",
      },
      {
        key: "appCount",
        label: "已安装应用",
        value: `${this.apps.length}`,
      },
    ];
  }

  private async openSettings(): Promise<void> {
    const saved = await this.storage.getSetting<"list" | "grid">("custom:menuLayout");
    this.settingsLayout = saved === "grid" ? "grid" : "list";
    this.shell.setMenuLayout(this.settingsLayout);
    this.shell.setSettings(this.settingsItems());
    this.shell.openSettings();
  }

  private async selectSetting(key: string): Promise<void> {
    if (key !== "menuLayout") return;
    this.settingsLayout = this.settingsLayout === "grid" ? "list" : "grid";
    this.shell.setMenuLayout(this.settingsLayout);
    await this.storage.setSetting("custom:menuLayout", this.settingsLayout);
    this.shell.setSettings(this.settingsItems());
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
    return this.shell.handleKey(code);
  }

  handleKeyUp(code: number): void {
    this.shell.handleKeyUp(code);
  }

  /** 启动帧循环。 */
  start(): void {
    if (this.frame !== undefined) return;
    const FRAME_MS = 1000 / 60;
    const tick = (now: number): void => {
      this.frame = requestAnimationFrame(tick);

      this.fpsFrames += 1;
      if (now - this.fpsWindowStart >= 1000) {
        const fps = Math.round((this.fpsFrames * 1000) / (now - this.fpsWindowStart));
        this.fpsFrames = 0;
        this.fpsWindowStart = now;
        this.onFps?.(fps);
      }

      // 用时间累加把应用推进限制在 60Hz：高刷新率屏幕/无节制 rAF 不会让
      // 游戏逻辑跟着跑到 120/144Hz，从而避免「游戏速度过快」。
      const delta = this.lastTick === 0 ? FRAME_MS : Math.min(100, now - this.lastTick);
      this.lastTick = now;
      if (!this.running || !this.session) {
        this.stepAccumulator = 0;
      } else {
        this.stepAccumulator = Math.min(FRAME_MS * 2, this.stepAccumulator + delta);
        let steps = 0;
        while (this.stepAccumulator >= FRAME_MS && steps < 2) {
          this.stepAccumulator -= FRAME_MS;
          steps += 1;
          let alive: boolean;
          try {
            alive = this.session.step();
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
      }

      // 限到 ~60fps 上屏，避免同一帧重复拷贝。
      if (now - this.lastPaint >= 15) {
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

  /** 把 OS 屏幕缓冲整帧上屏。 */
  present(): void {
    const screen: Screen = this.shell.render();
    const { width, height, pixels } = screen.surface;
    const output = new Uint8ClampedArray(pixels);
    applyRenderFilter(output, width, height, this.renderFilter);
    const image = new ImageData(output, width, height);
    if (this.canvas.width !== width || this.canvas.height !== height) {
      this.canvas.width = width;
      this.canvas.height = height;
    }
    this.context.putImageData(image, 0, 0);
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
