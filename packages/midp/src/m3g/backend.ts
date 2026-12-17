import type { DrawCall, RenderTarget, RenderView, SpriteDrawCall } from "./rasterizer.ts";

/** 一次背景/深度清除的参数；与软件 clearViewport 的语义保持一致。 */
export interface M3gClearSpec {
  readonly colorClear: boolean;
  readonly depthClear: boolean;
  readonly red: number;
  readonly green: number;
  readonly blue: number;
  readonly alpha: number;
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
  dispose(): void;
}
