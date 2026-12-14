import { Shell, RuntimeSession, decodeIcon, type SessionStorage } from "@gausszhou/j2me-symbian";
import { Screen } from "@gausszhou/j2me-symbian";
import type { OsStorage } from "@gausszhou/j2me-symbian";
import type { AppRecord, PackageRecord } from "@gausszhou/j2me-symbian";
import type { PersistedStore, RecordStorage } from "@gausszhou/j2me";
import { BrowserAudio, loadAudioStyle, type AudioStyle } from "../emulator/audio.ts";
import { Font } from "@gausszhou/j2me-midp";
import { createCanvasTextPainter } from "../emulator/textPainter.ts";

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
}

export class OsHost {
  readonly shell: Shell;
  private readonly canvas: HTMLCanvasElement;
  private readonly context: CanvasRenderingContext2D;
  private readonly storage: OsStorage;
  private readonly audio: BrowserAudio;
  private session: RuntimeSession | undefined;
  private apps: AppRecord[] = [];
  private frame: number | undefined;
  private lastPaint = 0;
  private lastTick = 0;
  private stepAccumulator = 0;
  private fpsWindowStart = performance.now();
  private fpsFrames = 0;
  private readonly onFps: ((fps: number) => void) | undefined;
  /** 应用运行中：每帧都要推进字节码。 */
  private running = false;

  constructor(options: OsHostOptions) {
    this.canvas = options.canvas;
    const context = options.canvas.getContext("2d");
    if (!context) throw new Error("canvas 2d 上下文不可用");
    this.context = context;
    this.storage = options.storage;
    this.onFps = options.onFps;
    this.audio = new BrowserAudio(undefined, loadAudioStyle());
    // 中文要靠宿主的字体绘制器；核心保持 DOM-free，所以在这里注入。
    Font.setTextPainter(createCanvasTextPainter());

    this.shell = new Shell({
      clock: () => new Date(),
      onSelect: (index) => void this.launch(index),
      onUninstall: (index) => void this.uninstall(index),
      onAppExit: () => {
        this.session = undefined;
        this.running = false;
      },
    });
  }

  get currentSession(): RuntimeSession | undefined {
    return this.session;
  }

  /** 工具栏切换音频风格时同步到 OS 模式共用的音频输出。 */
  setAudioStyle(style: AudioStyle): void {
    this.audio.setStyle(style);
  }

  /** 从系统存储载入已安装应用，填进菜单。 */
  async load(): Promise<void> {
    const apps = await this.storage.listApps();
    this.apps = apps;
    this.shell.setApps(
      apps.map((app) => ({
        label: app.midletName,
        // 菜单要的是解好的图标；原始 PNG/GIF 字节在这里解码一次。
        icon: app.icon ? decodeIcon(app.icon) : undefined,
      })),
    );
  }

  /** 选项页「卸载应用」：卸载整个套件并刷新菜单。 */
  private async uninstall(index: number): Promise<void> {
    const app = this.apps[index];
    if (!app) return;
    try {
      const { uninstall } = await import("@gausszhou/j2me-symbian");
      await uninstall(this.storage, app.uid);
      await this.load();
      this.shell.show("menu");
    } catch (error) {
      console.error("[symbian] 卸载应用失败：", error);
    }
  }

  /** 安装一个 JAR（S4 会补确认与进度 UI，这里先直通）。 */
  async install(bytes: Uint8Array): Promise<void> {
    const { install } = await import("@gausszhou/j2me-symbian");
    await install(this.storage, bytes);
    await this.load();
  }

  /** 启动菜单里的第 index 个应用。 */
  async launch(index: number): Promise<void> {
    const app = this.apps[index];
    if (!app) return;
    const record = await this.storage.getPackage(app.uid);
    const jar = await this.storage.getJar(app.uid);
    if (!record || !jar) return;

    const session = new RuntimeSession({
      record,
      app,
      jar,
      storage: this.sessionStorage(),
      audio: this.audio,
    });
    session.start();
    this.session = session;
    this.running = true;
    this.shell.launch(session);
  }

  /** 把 OS 存储包装成会话需要的「按应用隔离的 RecordStorage」。 */
  private sessionStorage(): SessionStorage {
    const storage = this.storage;
    // 闭包捕获外层 this：对象字面量里的 `this` 指向返回的 SessionStorage 本身。
    const prefetch = (uid: string, cache: Map<string, PersistedStore>) =>
      void this.prefetch(uid, cache);
    const caches = new Map<string, Map<string, PersistedStore>>();
    return {
      forApp(uid: string): RecordStorage {
        let cache = caches.get(uid);
        if (!cache) {
          cache = new Map<string, PersistedStore>();
          caches.set(uid, cache);
          // 首次访问时异步预取（RecordStore 是同步 API，所以要先落到内存）。
          prefetch(uid, cache);
        }
        return {
          load: (name) => cache.get(name),
          save: (name, value) => {
            cache.set(name, value);
            void storage.saveRms(uid, name, value);
          },
          remove: (name) => {
            cache.delete(name);
            void storage.saveRms(uid, name, null);
          },
          list: () => [...cache.keys()],
        };
      },
    };
  }

  /** 预取某应用的全部存档到内存缓存（RecordStore 是同步 API）。 */
  private async prefetch(uid: string, cache: Map<string, PersistedStore>): Promise<void> {
    // OsStorage 只提供按名读取，这里借助 listRmsKeys（若实现提供）。
    const keys = await (this.storage as OsStorage & {
      listRmsKeys?: (uid: string) => Promise<string[]>;
    }).listRmsKeys?.(uid);
    if (!keys) return;
    for (const key of keys) {
      const value = await this.storage.loadRms(uid, key);
      if (value) cache.set(key, value as PersistedStore);
    }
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
          const alive = this.session.step();
          if (!alive) {
            this.running = false;
            this.session = undefined;
            this.shell.closeApp();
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
    const image = new ImageData(new Uint8ClampedArray(pixels), width, height);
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
