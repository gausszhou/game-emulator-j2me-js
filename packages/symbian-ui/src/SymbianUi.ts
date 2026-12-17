// zrender 的根入口是纯导出；单独引入 canvas 入口以注册 CanvasPainter。
// 不这样做时生产构建会把注册副作用摇掉，`init` 会拿不到 painter。
import "zrender/lib/canvas/canvas";
import { init, type Group, type ZRenderType } from "zrender";
import type { ShellSnapshot, ShellSurface, ShellView } from "@gausszhou/j2me-symbian";
import { Chrome } from "./components/chrome.ts";
import type { FontRenderMode } from "./style.ts";
import type { SceneContext, SymbianUiIntent, ViewScene } from "./types.ts";
import { createAppScene } from "./views/app.ts";
import { createInstallScene } from "./views/install.ts";
import { createMenuScene } from "./views/menu.ts";
import { createOptionsScene } from "./views/options.ts";
import { createSettingsScene } from "./views/settings.ts";
import { createStandbyScene } from "./views/standby.ts";
import { createStoreScene } from "./views/store.ts";
import { createTasksScene } from "./views/tasks.ts";

export interface SymbianUiOptions {
  /** 沿用宿主「点阵 / 浏览器字体」设置；默认点阵。 */
  readonly fontMode?: FontRenderMode;
  /** 点击出口；渲染器只发意图，不改 Shell。 */
  readonly onIntent?: (intent: SymbianUiIntent) => void;
  /**
   * 宿主接管应用帧呈现（WebGL / 2D 离屏 canvas），返回作为 zrender Image 源的 canvas。
   * 返回 null 时回落到内建 2D 离屏 canvas 路径。
   */
  readonly presentAppFrame?: (surface: ShellSurface) => HTMLCanvasElement | null;
  /** 内建 2D 回落路径使用的像素滤镜（源分辨率 240×320 等）。 */
  readonly filterPixels?: (
    pixels: Uint8ClampedArray,
    width: number,
    height: number,
  ) => void;
}

function createScene(view: ShellView, context: SceneContext): ViewScene {
  switch (view) {
    case "standby":
      return createStandbyScene(context);
    case "menu":
      return createMenuScene(context);
    case "options":
      return createOptionsScene(context);
    case "install":
      return createInstallScene(context);
    case "tasks":
      return createTasksScene(context);
    case "settings":
      return createSettingsScene(context);
    case "store":
      return createStoreScene(context);
    case "app":
      return createAppScene(context);
  }
}

/**
 * Symbian 浏览器渲染器。
 *
 * - zrender 使用 Canvas 渲染器，逻辑尺寸恒为快照的屏幕尺寸（不启用 DPR）；
 * - 每个视图的场景常驻，切换视图只换根节点；文字/形状按快照增量更新；
 * - 系统栏由 Chrome 统一叠加，点击出口只发出语义意图。
 */
export class SymbianUi {
  private readonly canvas: HTMLCanvasElement;
  private readonly context: SceneContext;
  private zr: ZRenderType | undefined;
  private chrome: Chrome | undefined;
  private readonly scenes = new Map<ShellView, ViewScene>();
  private currentRoot: Group | undefined;
  private currentView: ShellView | undefined;
  private chromeAttached = false;
  private width = 0;
  private height = 0;

  constructor(canvas: HTMLCanvasElement, options: SymbianUiOptions = {}) {
    this.canvas = canvas;
    this.context = {
      fontMode: options.fontMode ?? "pixel",
      emit: (intent) => options.onIntent?.(intent),
      presentAppFrame: options.presentAppFrame,
      filterPixels: options.filterPixels,
    };
  }

  /** 切换字体模式；下一次 render 会按新字体重建场景。 */
  setFontMode(mode: FontRenderMode): void {
    if (this.context.fontMode === mode) return;
    this.context.fontMode = mode;
    this.invalidateTypography();
  }

  /**
   * 字体异步加载完成后调用：丢弃已缓存的文字布局对象，下一次 render 重建。
   */
  refreshTypography(): void {
    this.invalidateTypography();
  }

  render(snapshot: ShellSnapshot): void {
    if (!this.zr) {
      this.zr = init(this.canvas, {
        renderer: "canvas",
        devicePixelRatio: 1,
        width: snapshot.screen.width,
        height: snapshot.screen.height,
      });
      this.width = snapshot.screen.width;
      this.height = snapshot.screen.height;
    } else if (
      snapshot.screen.width !== this.width ||
      snapshot.screen.height !== this.height
    ) {
      this.width = snapshot.screen.width;
      this.height = snapshot.screen.height;
      this.zr.resize({ width: this.width, height: this.height });
      // zrender 会把逻辑尺寸写成 canvas 的内联 CSS 宽高；这里交还给样式表，
      // 让宿主继续用 `width: 100%` 缩放整个复古像素画面。
      this.canvas.style.removeProperty("width");
      this.canvas.style.removeProperty("height");
    }

    if (!this.chrome) {
      this.chrome = new Chrome(this.context);
    }
    let scene = this.scenes.get(snapshot.view);
    if (!scene) {
      scene = createScene(snapshot.view, this.context);
      this.scenes.set(snapshot.view, scene);
    }
    if (this.currentView !== snapshot.view || this.currentRoot !== scene.root) {
      this.attach(scene, snapshot.view);
    }
    scene.update(snapshot);
    this.chrome.update(snapshot);
    this.zr.refreshImmediately();
    // 我们自己的宿主帧循环负责推进画面；停止 zrender 的自动 rAF，避免两套循环。
    this.zr.animation.stop();
  }

  private attach(scene: ViewScene, view: ShellView): void {
    const zr = this.zr;
    const chrome = this.chrome;
    if (!zr || !chrome) return;
    if (this.currentRoot) zr.remove(this.currentRoot);
    if (this.chromeAttached) zr.remove(chrome.group);
    zr.add(scene.root);
    zr.add(chrome.group);
    this.currentRoot = scene.root;
    this.currentView = view;
    this.chromeAttached = true;
  }

  private invalidateTypography(): void {
    if (this.zr) {
      if (this.currentRoot) this.zr.remove(this.currentRoot);
      if (this.chrome && this.chromeAttached) this.zr.remove(this.chrome.group);
    }
    this.scenes.clear();
    this.currentRoot = undefined;
    this.currentView = undefined;
    this.chromeAttached = false;
    this.chrome = undefined;
  }
}
