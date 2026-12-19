import { Font } from "./Font.ts";
import type { Graphics } from "./Graphics.ts";
import type { Image } from "./Image.ts";

/**
 * 宿主 Canvas2D 的最小结构接口（兼容浏览器 CanvasRenderingContext2D 与
 * Node 的 node-canvas）。核心只认识这份接口，不依赖 DOM。
 */
export interface Canvas2DContext {
  readonly canvas: unknown;
  fillStyle: unknown;
  strokeStyle: unknown;
  font: string;
  textAlign: string;
  textBaseline: string;
  globalAlpha: number;
  globalCompositeOperation: string;
  lineWidth: number;
  imageSmoothingEnabled: boolean;
  save(): void;
  restore(): void;
  beginPath(): void;
  closePath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  arc(
    x: number,
    y: number,
    radius: number,
    startAngle: number,
    endAngle: number,
    anticlockwise?: boolean,
  ): void;
  ellipse?(
    x: number,
    y: number,
    radiusX: number,
    radiusY: number,
    rotation: number,
    startAngle: number,
    endAngle: number,
    anticlockwise?: boolean,
  ): void;
  rect(x: number, y: number, width: number, height: number): void;
  clip(): void;
  fill(): void;
  stroke(): void;
  fillRect(x: number, y: number, width: number, height: number): void;
  clearRect(x: number, y: number, width: number, height: number): void;
  fillText(text: string, x: number, y: number): void;
  measureText(text: string): { readonly width: number };
  translate(x: number, y: number): void;
  rotate(angle: number): void;
  scale(x: number, y: number): void;
  transform(a: number, b: number, c: number, d: number, e: number, f: number): void;
  setLineDash?(segments: number[]): void;
  drawImage(image: unknown, dx: number, dy: number): void;
  drawImage(image: unknown, dx: number, dy: number, dw: number, dh: number): void;
  drawImage(
    image: unknown,
    sx: number,
    sy: number,
    sw: number,
    sh: number,
    dx: number,
    dy: number,
    dw: number,
    dh: number,
  ): void;
  putImageData(image: unknown, dx: number, dy: number): void;
  putImageData(image: unknown, dx: number, dy: number, dirtyX: number, dirtyY: number, dirtyWidth: number, dirtyHeight: number): void;
  getImageData(sx: number, sy: number, sw: number, sh: number): Canvas2DImageData;
  createImageData(sw: number, sh: number): Canvas2DImageData;
}

export interface Canvas2DImageData {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray;
}

export interface Canvas2DSurface {
  readonly canvas: unknown;
  readonly context: Canvas2DContext;
  /**
   * 可选：宿主用现有 RGBA 像素缓冲无拷贝包装成 ImageData（浏览器 `new ImageData(data, w, h)`）。
   * 不提供时回退 createImageData + data.set 复制。
   */
  imageDataFromPixels?(pixels: Uint8ClampedArray, width: number, height: number): Canvas2DImageData;
  /**
   * 可选：宿主实现的像素回读。主 canvas 关闭 `willReadFrequently` 走 GPU 路径时，
   * 宿主可先把区域 `drawImage` 到带 `willReadFrequently` 的软件暂存 canvas 再
   * `getImageData`，避免主 canvas 反复回读触发浏览器性能告警。
   * 不提供时回退 `context.getImageData`。
   */
  readImageData?(
    sx: number,
    sy: number,
    width: number,
    height: number,
  ): Canvas2DImageData;
}

/** 宿主提供的隐藏 canvas 工厂：浏览器用 document.createElement("canvas")，Node 可接 node-canvas。 */
export interface Canvas2DFactory {
  createSurface(width: number, height: number): Canvas2DSurface;
}

interface PixelBufferLike {
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8ClampedArray;
}

let canvasFactory: Canvas2DFactory | null = null;
let backends = new WeakMap<object, CanvasGraphicsBackend>();
/** 不可变 Image 的隐藏源 canvas：所有表面后端共享，避免多 Surface 重复上传。 */
let sharedSources = new WeakMap<object, Canvas2DSurface>();

/**
 * 安装/卸载 Canvas2D 光栅化工厂。
 *
 * 浏览器宿主在启动时安装；Node 测试默认不安装，继续走核心逐像素路径，
 * 保证 goldens 与 Node 语义基线不变。未来 Node 宿主可注入 node-canvas。
 */
export function setCanvas2DFactory(factory: Canvas2DFactory | null): void {
  canvasFactory = factory;
  backends = new WeakMap();
  sharedSources = new WeakMap();
}

/** 读取/创建某个像素缓冲对应的隐藏 Canvas2D 后端。 */
export function getOrCreateCanvasGraphics(buffer: PixelBufferLike): CanvasGraphicsBackend | null {
  if (!canvasFactory) return null;
  const key = buffer as object;
  let backend = backends.get(key);
  if (!backend) {
    const created = new CanvasGraphicsBackend(buffer, canvasFactory);
    backend = created;
    backends.set(key, created);
    const syncable = buffer as unknown as {
      setPixelSync?: (sync: (() => void) | null) => void;
    };
    syncable.setPixelSync?.(() => created.syncPixelsFromCanvas());
  }
  return backend;
}

/** 若存在隐藏 canvas 后端则返回它，并先把外部写入的像素同步上去。 */
export function canvas2dCanvasOf(buffer: PixelBufferLike): unknown | null {
  const backend = backends.get(buffer as object);
  if (!backend) return null;
  backend.prepareCanvas();
  return backend.canvas;
}

/**
 * 仅当隐藏 canvas 已是像素权威源（CPU 像素没有更新的外部写入）时返回 canvas。
 *
 * 与 `canvas2dCanvasOf` 不同，这里不会调用 `prepareCanvas()` 上传像素：呈现器
 * 在像素被外部直接写入（`pixelsDirty`）时应直接读取原始 RGBA 缓冲，避免先整帧
 * `putImageData` 到隐藏 canvas 再上传纹理的二次搬运。
 */
export function canvas2dCurrentCanvasOf(buffer: PixelBufferLike): unknown | null {
  const backend = backends.get(buffer as object);
  if (!backend || !backend.canvasIsCurrent()) return null;
  return backend.canvas;
}

/** 读取像素前按需从隐藏 canvas 回读；没有后端时是空操作。 */
export function syncPixelBuffer(buffer: PixelBufferLike): void {
  backends.get(buffer as object)?.syncPixelsFromCanvas();
}

/** 外部直接写入像素（M3G 软件光栅器、视频覆盖层等）后标记，下次绘制/呈现前重新上传。 */
export function markPixelBufferDirty(buffer: object): void {
  // 若它同时被当作不可变源图缓存过，外部改像素后需要重建源 canvas。
  sharedSources.delete(buffer);
  backends.get(buffer)?.markPixelsDirty();
}

/**
 * 把 source 的隐藏 canvas 整块复制到 target 的隐藏 canvas（例如 GameCanvas
 * 离屏缓冲 flush 到显示 Surface）。两端都已有 Canvas2D 后端且尺寸一致时返回
 * true，避免把离屏画面 getImageData 回读再 putImageData 上传。
 */
export function copyCanvas2D(source: PixelBufferLike, target: PixelBufferLike): boolean {
  const sourceBackend = backends.get(source as object);
  if (!sourceBackend) return false;
  let targetBackend = backends.get(target as object);
  if (!targetBackend) {
    targetBackend = getOrCreateCanvasGraphics(target) ?? undefined;
  }
  if (!targetBackend) return false;
  if (source.width !== target.width || source.height !== target.height) return false;
  targetBackend.copyFrom(sourceBackend);
  return true;
}

function roundRectPath(
  ctx: Canvas2DContext,
  x: number,
  y: number,
  width: number,
  height: number,
  arcWidth: number,
  arcHeight: number,
): void {
  const rw = Math.min(arcWidth, width) / 2;
  const rh = Math.min(arcHeight, height) / 2;
  const ellipseArc = (
    cx: number,
    cy: number,
    rx: number,
    ry: number,
    start: number,
    end: number,
  ): void => {
    ctx.save();
    ctx.translate(cx, cy);
    ctx.scale(1, ry / rx);
    ctx.arc(0, 0, rx, start, end, false);
    ctx.restore();
  };
  ctx.moveTo(x + rw, y);
  ctx.lineTo(x + width - rw, y);
  ellipseArc(x + width - rw, y + rh, rw, rh, 1.5 * Math.PI, 2 * Math.PI);
  ctx.lineTo(x + width, y + height - rh);
  ellipseArc(x + width - rw, y + height - rh, rw, rh, 0, 0.5 * Math.PI);
  ctx.lineTo(x + rw, y + height);
  ellipseArc(x + rw, y + height - rh, rw, rh, 0.5 * Math.PI, Math.PI);
  ctx.lineTo(x, y + rh);
  ellipseArc(x + rw, y + rh, rw, rh, Math.PI, 1.5 * Math.PI);
  ctx.closePath();
}

function imageDataForPixels(
  surface: Canvas2DSurface,
  pixels: Uint8ClampedArray,
  width: number,
  height: number,
): Canvas2DImageData {
  if (surface.imageDataFromPixels) return surface.imageDataFromPixels(pixels, width, height);
  const image = surface.context.createImageData(width, height);
  image.data.set(pixels);
  return image;
}

/**
 * 隐藏 Canvas2D 绘制后端。
 *
 * 2D 原语不再逐像素写 RGBA Surface，而是直接交给浏览器的 Canvas2D（Skia/GPU
 * 加速）；Surface.pixels 只在截图、M3G 软件后端等需要像素时按需回读。
 */
export class CanvasGraphicsBackend {
  readonly canvas: unknown;
  private readonly factory: Canvas2DFactory;
  private readonly surface: Canvas2DSurface;
  private readonly context: Canvas2DContext;
  private readonly width: number;
  private readonly height: number;
  private readonly rawPixels: Uint8ClampedArray;
  private pixelsDirty = false;
  /** 像素数组是否已包含隐藏 canvas 的最新内容（避免每次访问 pixels 都 getImageData）。 */
  private pixelsValid = true;
  private clipValid = false;
  private clipXValue = 0;
  private clipYValue = 0;
  private clipWidthValue = 0;
  private clipHeightValue = 0;
  private appliedColor = -1;
  private appliedAlpha = -1;
  private appliedComposite = "";
  private scratch: Canvas2DSurface | null = null;
  private scratchWidth = 0;
  private scratchHeight = 0;
  private scratchImageData: Canvas2DImageData | null = null;

  constructor(buffer: PixelBufferLike, factory: Canvas2DFactory) {
    this.factory = factory;
    this.width = buffer.width;
    this.height = buffer.height;
    // 传入的 buffer 此时尚未挂载像素回读回调，拿到的是原始 Uint8ClampedArray。
    this.rawPixels = buffer.pixels;
    this.surface = factory.createSurface(this.width, this.height);
    this.canvas = this.surface.canvas;
    this.context = this.surface.context;
    this.context.imageSmoothingEnabled = false;
    this.context.textAlign = "left";
    this.context.textBaseline = "top";
    this.context.lineWidth = 1;
    this.context.save();
    this.uploadPixels(this.rawPixels);
    this.pixelsDirty = false;
    this.pixelsValid = true;
  }

  markPixelsDirty(): void {
    this.pixelsDirty = true;
  }

  /** 隐藏 canvas 是否仍是最新权威内容（未被外部直接写像素覆盖）。 */
  canvasIsCurrent(): boolean {
    return !this.pixelsDirty;
  }

  private markCanvasDirty(): void {
    this.pixelsValid = false;
  }

  copyFrom(source: CanvasGraphicsBackend): void {
    source.prepareCanvas();
    this.resetCanvasState();
    this.context.imageSmoothingEnabled = false;
    this.context.globalAlpha = 1;
    this.context.globalCompositeOperation = "copy";
    this.context.drawImage(source.canvas, 0, 0, this.width, this.height);
    this.context.globalCompositeOperation = "source-over";
    this.appliedAlpha = 1;
    this.appliedComposite = "source-over";
    this.pixelsDirty = false;
    this.pixelsValid = false;
  }

  prepareCanvas(): void {
    if (!this.pixelsDirty) return;
    this.uploadPixels(this.rawPixels);
    this.pixelsDirty = false;
    this.pixelsValid = true;
  }

  syncPixelsFromCanvas(): void {
    if (this.pixelsDirty || this.pixelsValid) return;
    const image = this.readImageData(0, 0, this.width, this.height);
    this.rawPixels.set(image.data);
    this.pixelsValid = true;
  }

  private readImageData(
    sx: number,
    sy: number,
    width: number,
    height: number,
  ): Canvas2DImageData {
    if (this.surface.readImageData) {
      return this.surface.readImageData(sx, sy, width, height);
    }
    return this.context.getImageData(sx, sy, width, height);
  }

  private uploadPixels(pixels: Uint8ClampedArray): void {
    this.context.putImageData(
      imageDataForPixels(this.surface, pixels, this.width, this.height),
      0,
      0,
    );
  }

  private resetCanvasState(): void {
    this.context.restore();
    this.context.save();
    this.clipValid = false;
    this.appliedColor = -1;
    this.appliedAlpha = -1;
    this.appliedComposite = "";
  }

  private applyClip(g: Graphics): void {
    const tx = g.getTranslateX();
    const ty = g.getTranslateY();
    const x = g.getClipX() + tx;
    const y = g.getClipY() + ty;
    const width = g.getClipWidth();
    const height = g.getClipHeight();
    if (
      this.clipValid &&
      x === this.clipXValue &&
      y === this.clipYValue &&
      width === this.clipWidthValue &&
      height === this.clipHeightValue
    ) {
      return;
    }
    this.resetCanvasState();
    this.context.beginPath();
    this.context.rect(x, y, width, height);
    this.context.clip();
    this.clipValid = true;
    this.clipXValue = x;
    this.clipYValue = y;
    this.clipWidthValue = width;
    this.clipHeightValue = height;
  }

  private applyStyle(g: Graphics, composite = "source-over"): void {
    const color = g.getPaintColor();
    if (color !== this.appliedColor) {
      const css = `rgb(${(color >>> 16) & 0xff}, ${(color >>> 8) & 0xff}, ${color & 0xff})`;
      this.context.fillStyle = css;
      this.context.strokeStyle = css;
      this.appliedColor = color;
    }
    const alpha = g.getAlpha() / 255;
    if (alpha !== this.appliedAlpha) {
      this.context.globalAlpha = alpha;
      this.appliedAlpha = alpha;
    }
    if (composite !== this.appliedComposite) {
      this.context.globalCompositeOperation = composite;
      this.appliedComposite = composite;
    }
  }

  clear(rgb: number): void {
    this.resetCanvasState();
    this.context.fillStyle = `rgb(${(rgb >>> 16) & 0xff}, ${(rgb >>> 8) & 0xff}, ${rgb & 0xff})`;
    this.context.globalAlpha = 1;
    this.context.globalCompositeOperation = "source-over";
    this.context.fillRect(0, 0, this.width, this.height);
    this.appliedColor = rgb & 0xffffff;
    this.appliedAlpha = 1;
    this.appliedComposite = "source-over";
    this.pixelsDirty = false;
    this.pixelsValid = false;
  }

  fillRect(x: number, y: number, width: number, height: number, g: Graphics): void {
    if (width <= 0 || height <= 0 || g.getAlpha() <= 0) return;
    this.applyClip(g);
    this.applyStyle(g);
    this.context.fillRect(x, y, width, height);
    this.markCanvasDirty();
  }

  drawRect(x: number, y: number, width: number, height: number, g: Graphics): void {
    if (width < 0 || height < 0 || g.getAlpha() <= 0) return;
    const spanX = width + 1;
    const spanY = height + 1;
    this.applyClip(g);
    this.applyStyle(g);
    this.context.fillRect(x, y, spanX, 1);
    this.context.fillRect(x, y + spanY - 1, spanX, 1);
    this.context.fillRect(x, y, 1, spanY);
    this.context.fillRect(x + spanX - 1, y, 1, spanY);
    this.markCanvasDirty();
  }

  drawLine(x1: number, y1: number, x2: number, y2: number, g: Graphics): void {
    if (g.getAlpha() <= 0) return;
    this.applyClip(g);
    this.applyStyle(g);
    if (x1 === x2 && y1 === y2) {
      this.context.fillRect(x1, y1, 1, 1);
      this.markCanvasDirty();
      return;
    }
    if (g.getStrokeStyle() === 1) this.context.setLineDash?.([2, 2]);
    else this.context.setLineDash?.([]);
    if (x1 === x2) {
      x1 += 0.5;
      x2 += 0.5;
    } else if (y1 === y2) {
      y1 += 0.5;
      y2 += 0.5;
    }
    this.context.beginPath();
    this.context.moveTo(x1, y1);
    this.context.lineTo(x2, y2);
    this.context.stroke();
    if (g.getStrokeStyle() === 1) this.context.setLineDash?.([]);
    this.markCanvasDirty();
  }

  fillTriangle(
    x1: number,
    y1: number,
    x2: number,
    y2: number,
    x3: number,
    y3: number,
    g: Graphics,
  ): void {
    if (g.getAlpha() <= 0) return;
    if ((x2 - x1) * (y3 - y1) - (y2 - y1) * (x3 - x1) === 0) return;
    this.applyClip(g);
    this.applyStyle(g);
    this.context.beginPath();
    this.context.moveTo(x1, y1);
    this.context.lineTo(x2, y2);
    this.context.lineTo(x3, y3);
    this.context.closePath();
    this.context.fill();
    this.markCanvasDirty();
  }

  arc(
    x: number,
    y: number,
    width: number,
    height: number,
    startAngle: number,
    arcAngle: number,
    filled: boolean,
    g: Graphics,
  ): void {
    if (width <= 0 || height <= 0 || g.getAlpha() <= 0 || arcAngle === 0) return;
    this.applyClip(g);
    this.applyStyle(g);
    const tx = g.getTranslateX();
    const ty = g.getTranslateY();
    const cx = x + tx + width / 2;
    const cy = y + ty + height / 2;
    const rx = width / 2;
    const ry = height / 2;
    const clampSweep = Math.max(-360, Math.min(360, arcAngle));
    const start = -((startAngle * Math.PI) / 180);
    const end = -(((startAngle + clampSweep) * Math.PI) / 180);
    const anticlockwise = clampSweep > 0;
    this.context.beginPath();
    if (filled) this.context.moveTo(cx, cy);
    if (this.context.ellipse) {
      this.context.ellipse(cx, cy, rx, ry, 0, start, end, anticlockwise);
    } else {
      this.context.save();
      this.context.translate(cx, cy);
      this.context.scale(1, ry / rx);
      this.context.arc(0, 0, rx, start, end, anticlockwise);
      this.context.restore();
    }
    if (filled) {
      this.context.closePath();
      this.context.fill();
    } else {
      this.context.stroke();
    }
    this.markCanvasDirty();
  }

  roundRect(
    x: number,
    y: number,
    width: number,
    height: number,
    arcWidth: number,
    arcHeight: number,
    filled: boolean,
    g: Graphics,
  ): void {
    if (width <= 0 || height <= 0 || g.getAlpha() <= 0) return;
    const tx = g.getTranslateX();
    const ty = g.getTranslateY();
    const left = x + tx;
    const top = y + ty;
    const radiusX = Math.max(0, Math.min(arcWidth, width) / 2);
    const radiusY = Math.max(0, Math.min(arcHeight, height) / 2);
    this.applyClip(g);
    this.applyStyle(g);
    if (radiusX === 0 || radiusY === 0) {
      if (filled) {
        this.context.fillRect(left, top, width, height);
      } else {
        const spanX = width + 1;
        const spanY = height + 1;
        this.context.fillRect(left, top, spanX, 1);
        this.context.fillRect(left, top + spanY - 1, spanX, 1);
        this.context.fillRect(left, top, 1, spanY);
        this.context.fillRect(left + spanX - 1, top, 1, spanY);
      }
      this.markCanvasDirty();
      return;
    }
    this.context.beginPath();
    roundRectPath(this.context, left, top, width, height, arcWidth, arcHeight);
    if (filled) this.context.fill();
    else this.context.stroke();
    this.markCanvasDirty();
  }

  drawString(text: string, x: number, y: number, g: Graphics): void {
    if (text.length === 0 || g.getAlpha() <= 0) return;
    const painter = Font.getTextPainter();
    if (!painter?.paintCanvas) return;
    this.applyClip(g);
    this.applyStyle(g);
    painter.paintCanvas(
      this.context,
      text,
      x,
      y,
      g.getPaintColor(),
      g.getFont(),
    );
    this.markCanvasDirty();
  }

  drawImage(image: Image, x: number, y: number, g: Graphics): void {
    if (g.getAlpha() <= 0 || image.width <= 0 || image.height <= 0) return;
    const source = this.sourceFor(image);
    this.applyClip(g);
    this.applyStyle(g);
    this.context.imageSmoothingEnabled = false;
    this.context.drawImage(
      source,
      0,
      0,
      image.width,
      image.height,
      x,
      y,
      image.width,
      image.height,
    );
    this.markCanvasDirty();
  }

  drawRegion(
    image: Image,
    srcX: number,
    srcY: number,
    width: number,
    height: number,
    transform: number,
    destX: number,
    destY: number,
    g: Graphics,
  ): void {
    if (width <= 0 || height <= 0 || g.getAlpha() <= 0) return;
    const source = this.sourceFor(image);
    this.applyClip(g);
    this.applyStyle(g);
    this.context.imageSmoothingEnabled = false;
    // 最常见的 sprite 区域拷贝不改变变换，直接 drawImage，跳过 save/transform/restore。
    if (transform === 0) {
      this.context.drawImage(source, srcX, srcY, width, height, destX, destY, width, height);
      this.markCanvasDirty();
      return;
    }
    let a = 1;
    let b = 0;
    let c = 0;
    let d = 1;
    let e = 0;
    let f = 0;
    switch (transform) {
      case 2: // MIRROR
        a = -1; e = width;
        break;
      case 3: // ROT180
        a = -1; d = -1; e = width; f = height;
        break;
      case 1: // MIRROR_ROT180
        d = -1; f = height;
        break;
      case 5: // ROT90
        a = 0; b = 1; c = -1; d = 0; e = height; f = 0;
        break;
      case 6: // ROT270
        a = 0; b = -1; c = 1; d = 0; e = 0; f = width;
        break;
      case 4: // MIRROR_ROT270
        a = 0; b = 1; c = 1; d = 0; e = 0; f = 0;
        break;
      case 7: // MIRROR_ROT90
        a = 0; b = -1; c = -1; d = 0; e = height; f = width;
        break;
      default:
        break;
    }
    this.context.save();
    this.context.translate(destX, destY);
    this.context.transform(a, b, c, d, e, f);
    this.context.drawImage(source, srcX, srcY, width, height, 0, 0, width, height);
    this.context.restore();
    this.markCanvasDirty();
  }

  drawRGB(
    data: ArrayLike<number>,
    offset: number,
    scanlength: number,
    x: number,
    y: number,
    width: number,
    height: number,
    processAlpha: boolean,
    g: Graphics,
  ): void {
    if (width <= 0 || height <= 0 || g.getAlpha() <= 0) return;
    const scratch = this.ensureScratch(width, height);
    if (!this.scratchImageData || this.scratchImageData.width !== width || this.scratchImageData.height !== height) {
      this.scratchImageData = scratch.context.createImageData(width, height);
    }
    const out = this.scratchImageData.data;
    let p = 0;
    for (let row = 0; row < height; row += 1) {
      let source = offset + row * scanlength;
      for (let col = 0; col < width; col += 1) {
        const argb = data[source++] ?? 0;
        out[p++] = (argb >>> 16) & 0xff;
        out[p++] = (argb >>> 8) & 0xff;
        out[p++] = argb & 0xff;
        out[p++] = processAlpha ? (argb >>> 24) & 0xff : 255;
      }
    }
    scratch.context.putImageData(this.scratchImageData, 0, 0);
    this.applyClip(g);
    this.applyStyle(g);
    this.context.imageSmoothingEnabled = false;
    this.context.drawImage(
      scratch.canvas,
      0,
      0,
      width,
      height,
      x + g.getTranslateX(),
      y + g.getTranslateY(),
      width,
      height,
    );
    this.markCanvasDirty();
  }

  copyArea(
    srcX: number,
    srcY: number,
    width: number,
    height: number,
    dstX: number,
    dstY: number,
    g: Graphics,
  ): void {
    if (width <= 0 || height <= 0) return;
    const tx = g.getTranslateX();
    const ty = g.getTranslateY();
    const clipX = g.getClipX() + tx;
    const clipY = g.getClipY() + ty;
    const clipRight = clipX + g.getClipWidth();
    const clipBottom = clipY + g.getClipHeight();
    const left = Math.max(dstX, clipX);
    const top = Math.max(dstY, clipY);
    const right = Math.min(dstX + width, clipRight);
    const bottom = Math.min(dstY + height, clipBottom);
    if (right <= left || bottom <= top) return;
    const overlapWidth = right - left;
    const overlapHeight = bottom - top;
    const sourceX = srcX + (left - dstX);
    const sourceY = srcY + (top - dstY);
    const image = this.readImageData(sourceX, sourceY, overlapWidth, overlapHeight);
    this.context.putImageData(image, left, top);
    this.pixelsDirty = false;
    this.pixelsValid = false;
  }

  private sourceFor(image: Image): unknown {
    const own = backends.get(image as object);
    if (own) {
      own.prepareCanvas();
      return own.canvas;
    }
    const key = image as object;
    let cached = sharedSources.get(key);
    if (!cached) {
      cached = this.factory.createSurface(image.width, image.height);
      const pixels = image.pixels;
      cached.context.putImageData(
        imageDataForPixels(cached, pixels, image.width, image.height),
        0,
        0,
      );
      sharedSources.set(key, cached);
    }
    return cached.canvas;
  }

  private ensureScratch(width: number, height: number): Canvas2DSurface {
    if (!this.scratch || this.scratchWidth !== width || this.scratchHeight !== height) {
      this.scratch = this.factory.createSurface(width, height);
      this.scratchWidth = width;
      this.scratchHeight = height;
      this.scratchImageData = null;
    }
    return this.scratch;
  }
}
