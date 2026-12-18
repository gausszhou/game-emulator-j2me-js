import { ArgumentError, Graphics, JavaError } from "./Graphics.ts";
import { syncPixelBuffer } from "./Canvas2DGraphics.ts";
import { isGif, decodeGif } from "./gif.ts";
import { isJpeg, decodeJpeg } from "./jpeg.ts";
import { decodePng } from "./png.ts";

/**
 * LCDUI 的 `Image`。
 *
 * 内存表示与 Surface 一致（RGBA 每像素 4 字节）。可变图像由
 * `createImage(width, height)` 创建；不可变图像从 PNG 字节解码。
 * `<code>Image.createImage(String)</code>` 读取套件资源要等宿主/类库接通后再做。
 */
/** 单张图像允许的最大像素数；超出时按内存不足处理（OutOfMemoryError）。 */
export const MAX_IMAGE_PIXELS = 16_777_216;

/** 校验可变图像尺寸：非法尺寸是 IllegalArgumentException，合法但过大是 OutOfMemoryError。 */
export function checkImageDimensions(width: number, height: number): void {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) {
    throw new ArgumentError(`Image 尺寸非法：${width}×${height}`);
  }
  if (width > MAX_IMAGE_PIXELS || height > MAX_IMAGE_PIXELS || width * height > MAX_IMAGE_PIXELS) {
    throw new JavaError(
      "java/lang/OutOfMemoryError",
      `Image 需要的内存过大：${width}×${height}`,
    );
  }
}

export class Image {
  readonly width: number;
  readonly height: number;
  private readonly pixelData: Uint8ClampedArray;
  private readonly mutable: boolean;
  private graphics: Graphics | null = null;
  /** 运行时侧缓存的 Graphics 句柄，避免每帧分配。 */
  graphicsHandle = 0;

  private constructor(
    width: number,
    height: number,
    pixels: Uint8ClampedArray,
    mutable: boolean,
  ) {
    this.width = width;
    this.height = height;
    this.pixelData = pixels;
    this.mutable = mutable;
  }

  /** 像素缓冲；挂接隐藏 Canvas2D 后端时，读取前按需从 canvas 回读。 */
  get pixels(): Uint8ClampedArray {
    syncPixelBuffer(this);
    return this.pixelData;
  }

  /** 不触发隐藏 Canvas2D 回读的原始像素缓冲（同步逻辑由调用方负责）。 */
  peekPixels(): Uint8ClampedArray {
    return this.pixelData;
  }

  static createImage(width: number, height: number): Image;
  static createImage(data: Uint8Array, offset?: number, length?: number): Image;
  static createImage(
    first: number | Uint8Array,
    second?: number,
    third?: number,
  ): Image {
    if (typeof first === "number") {
      if (second === undefined) {
        throw new RangeError("Image.createImage 需要宽高");
      }
      checkImageDimensions(first, second);
      return new Image(
        first,
        second,
        new Uint8ClampedArray(first * second * 4),
        true,
      );
    }

    const offset = second ?? 0;
    const length = third ?? first.length - offset;
    const slice = first.subarray(offset, offset + length);
    // 规范只要求 PNG，但不少 J2ME 游戏的资源是 GIF / JPEG，这里作为超集支持。
    const decoded = isGif(slice)
      ? decodeGif(slice)
      : isJpeg(slice)
        ? decodeJpeg(slice)
        : decodePng(slice);
    return new Image(decoded.width, decoded.height, decoded.pixels, false);
  }

  getWidth(): number {
    return this.width;
  }

  getHeight(): number {
    return this.height;
  }

  isMutable(): boolean {
    return this.mutable;
  }

  /** 可变图像的离屏画布；同一个 Image 复用同一个 Graphics。 */
  /** 规范：不可变图像上调用抛 `IllegalStateException`。 */
  getGraphics(): Graphics {
    if (!this.mutable) {
      throw new JavaError(
        "java/lang/IllegalStateException",
        "Image.getGraphics：不可变图像不能取 Graphics",
      );
    }
    if (this.graphics === null) {
      this.graphics = new Graphics(this);
    }
    return this.graphics;
  }

  /** 直接把一段 RGBA 数据包成图像（测试与资源加载用）。 */
  static fromRgba(width: number, height: number, pixels: Uint8ClampedArray): Image {
    if (pixels.length !== width * height * 4) {
      throw new RangeError("RGBA 数据长度与尺寸不符");
    }
    return new Image(width, height, pixels, false);
  }
}
