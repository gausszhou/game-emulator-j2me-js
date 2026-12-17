import type { Surface } from "@gausszhou/j2me-pal";
import type { DrawCall, RenderTarget, RenderView, SpriteDrawCall } from "./rasterizer.ts";

/** 一次背景/深度清除的参数；与软件 clearViewport 的语义保持一致。 */
export interface M3gClearSpec {
  readonly colorClear: boolean;
  readonly depthClear: boolean;
  /** 打包 ARGB 清屏色（0xAARRGGBB）；alpha 已按渲染目标格式决定。 */
  readonly argb: number;
  readonly hasBackgroundImage: boolean;
}

/** 一帧 M3G 渲染提交（可选 GPU 后端消费）。 */
export interface M3gRenderFrame {
  readonly target: RenderTarget;
  readonly view: RenderView;
  readonly draws: readonly DrawCall[];
  readonly sprites: readonly SpriteDrawCall[];
  /** null 表示不清屏（render(Node, Transform) / immediate render）。 */
  readonly clear: M3gClearSpec | null;
}

/**
 * 可选 GPU 渲染后端（ADR-0017 / ADR-0031）。
 *
 * `renderFrame` 返回 true 表示整帧已由后端完成并写回 `target.pixels`；
 * 返回 false 表示该帧包含后端不支持的组合，核心必须走软件光栅器兜底。
 * 后端实现位于浏览器宿主（如 WebGL2），核心包保持 DOM-free。
 */
export interface M3gRenderBackend {
  readonly kind: string;
  renderFrame(frame: M3gRenderFrame): boolean;
  /**
   * GameCanvas.flushGraphics 把离屏 Surface 复制到显示 Surface 时迁移 GPU 帧关联；
   * 后端没有 GPU 帧时删除目标关联，避免呈现器采样过期纹理。
   */
  transferGpuFrame?(
    sourcePixels: Uint8ClampedArray,
    targetPixels: Uint8ClampedArray,
    targetSurface?: Surface,
  ): void;
  /** 软件光栅器接管该 Surface 前丢弃旧的 GPU 纹理关联。 */
  invalidateGpuFrame?(pixels: Uint8ClampedArray): void;
  dispose(): void;
}
