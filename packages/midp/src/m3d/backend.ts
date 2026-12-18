/** Micro3D 可选 GPU 渲染后端（浏览器 WebGL2 / GLES2）。 */
export interface M3dBackendTexture {
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8ClampedArray;
}

/** 可供 GPU 直接合成的目标 Surface 标记（pal.Surface 实现）。 */
export interface M3dBackendSurface {
  /** 透明叠加层模式：pixels 只保留 CPU 2D 叠加内容，3D 底图留在 GPU 纹理。 */
  overlay: boolean;
  /** CPU 2D 是否在上一帧后改写过叠加层像素。 */
  overlayDirty?: boolean;
  /** 叠加层像素单调修订号（ADR-0044）。 */
  overlayRevision?: number;
  /** 叠加层像素是否确定全透明（ADR-0044）。 */
  overlayEmpty?: boolean;
}

export interface M3dBackendTarget {
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8ClampedArray;
  /** 普通 Surface 目标允许共享呈现器上下文的后端直接合成，不再回写 pixels。 */
  readonly surface?: M3dBackendSurface;
  /**
   * 按需把权威 CPU 像素同步进 pixels（例如隐藏 Canvas2D 回读）。
   * 直接合成首帧或合入 CPU 叠加层时才调用，避免热路径每帧同步。
   */
  syncPixels?: () => void;
}

export interface M3dBackendClip {
  readonly x1: number;
  readonly y1: number;
  readonly x2: number;
  readonly y2: number;
}

export interface M3dBackendVertex {
  readonly x: number;
  readonly y: number;
  readonly z: number;
  readonly u: number;
  readonly v: number;
  readonly shade: number;
  readonly nx: number;
  readonly ny: number;
  readonly nz: number;
  readonly tint: number;
}

export interface M3dBackendPrimitiveBase {
  readonly texture: M3dBackendTexture | null;
  readonly sphere: M3dBackendTexture | null;
  /** M3D PATTR_* 位：blend 模式在 0x60，colorkey 在 0x10。 */
  readonly material: number;
  readonly clip: M3dBackendClip | null;
}

export interface M3dBackendTriangle extends M3dBackendPrimitiveBase {
  readonly kind: "triangle";
  readonly a: M3dBackendVertex;
  readonly b: M3dBackendVertex;
  readonly c: M3dBackendVertex;
  readonly skipThirdEdge: boolean;
}

export interface M3dBackendLine extends M3dBackendPrimitiveBase {
  readonly kind: "line";
  readonly a: M3dBackendVertex;
  readonly b: M3dBackendVertex;
}

export interface M3dBackendPoint extends M3dBackendPrimitiveBase {
  readonly kind: "point";
  readonly a: M3dBackendVertex;
}

export type M3dBackendPrimitive = M3dBackendTriangle | M3dBackendLine | M3dBackendPoint;

/** 一次 drawFigure / drawCommandList / renderPrimitives 提交的完整图元列表。 */
export interface M3dRenderFrame {
  readonly target: M3dBackendTarget;
  readonly primitives: readonly M3dBackendPrimitive[];
}

/**
 * Micro3D GPU 后端接口（ADR-0017 / ADR-0037）。
 *
 * 顶点变换、裁剪投影、骨骼动画与光照仍由核心 CPU 完成；后端只接管三角形/
 * 线段/点的光栅化、深度测试、纹理采样与 M3D 混合模式，并把最终像素写回
 * `target.pixels`。返回 false 表示后端不支持，核心回退软件光栅器。
 */
export interface M3dRenderBackend {
  readonly kind: string;
  renderFrame(frame: M3dRenderFrame): boolean;
  /**
   * 把指定像素缓冲已有的 GPU 帧回读/合成到 CPU pixels 并清除叠加层标记。
   * 软件光栅器接管前、直接合成后端释放时调用；无 GPU 帧时为空操作。
   */
  releaseGpuFrame?(pixels: Uint8ClampedArray): void;
  /** GameCanvas.flushGraphics 把离屏 Surface 复制到显示 Surface 时迁移 GPU 帧关联。 */
  transferGpuFrame?(
    sourcePixels: Uint8ClampedArray,
    targetPixels: Uint8ClampedArray,
    targetSurface?: M3dBackendSurface,
  ): void;
  /** 软件光栅器写入/接管目标前丢弃旧的 GPU 帧关联并清除叠加层标记。 */
  invalidateGpuFrame?(pixels: Uint8ClampedArray): void;
  dispose(): void;
}
