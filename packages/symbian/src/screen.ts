import { Font, Graphics, Surface } from "@gausszhou/j2me";
import { SCREEN, type ScreenSize } from "./types.ts";

/** 可被 `blit` 的像素源：`Surface`、`Image` 都满足这个形状。 */
export interface PixelSource {
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8ClampedArray;
}

/**
 * OS 屏幕：一块可切换尺寸的 RGBA 缓冲（ADR-0015 / ADR-0019）。
 *
 * 宿主只做两件事：把 `surface.pixels` 放上 canvas，把按键喂给 `Shell`。
 * 所有界面绘制都在这里完成，因此可以整帧截图做 golden 比对。
 */
export class Screen {
  surface: Surface;
  private graphics: Graphics;

  constructor(size: ScreenSize = SCREEN) {
    this.surface = new Surface(size.width, size.height);
    this.graphics = new Graphics(this.surface);
  }

  /** 当前屏幕宽度。 */
  get width(): number {
    return this.surface.width;
  }

  /** 当前屏幕高度。 */
  get height(): number {
    return this.surface.height;
  }

  /**
   * 复用同一个 `Graphics` 画笔。
   *
   * 视图自己会 `begin()` 清屏，之后还要在同一帧上叠加状态栏之类的元素，
   * 因此需要一个稳定的画笔句柄，而不是每帧新建。
   */
  get pen(): Graphics {
    return this.graphics;
  }

  /** 切换屏幕尺寸；尺寸未变化时返回 false。绘制缓冲与画笔一起重建。 */
  resize(size: ScreenSize): boolean {
    if (size.width === this.surface.width && size.height === this.surface.height) return false;
    this.surface = new Surface(size.width, size.height);
    this.graphics = new Graphics(this.surface);
    return true;
  }

  /** 每帧开始：清底、复位裁剪与画笔，避免上一帧的状态泄漏。 */
  begin(background = 0x000000): Graphics {
    this.surface.fill(
      (background >> 16) & 0xff,
      (background >> 8) & 0xff,
      background & 0xff,
    );
    this.graphics.setClip(0, 0, this.surface.width, this.surface.height);
    this.graphics.setFont(Font.getDefaultFont());
    return this.graphics;
  }

  /** 把另一个像素源按行拷到 (x, y)。用于把应用帧合成进应用区。 */
  blit(source: PixelSource, x: number, y: number): void {
    const target = this.surface.pixels;
    const width = this.surface.width;
    const copyWidth = Math.min(source.width, width - x);
    if (copyWidth <= 0) return;
    for (let row = 0; row < source.height; row += 1) {
      const targetY = y + row;
      if (targetY < 0 || targetY >= this.surface.height) continue;
      const from = row * source.width * 4;
      const to = (targetY * width + x) * 4;
      target.set(source.pixels.subarray(from, from + copyWidth * 4), to);
    }
  }

  /** 竖直渐变填充，用横条近似（S60 默认主题就是渐变背景）。 */
  gradient(top: number, bottom: number, x: number, y: number, width: number, height: number): void {
    if (height <= 0) return;
    for (let row = 0; row < height; row += 1) {
      const ratio = height === 1 ? 0 : row / (height - 1);
      const color = mix(top, bottom, ratio);
      this.graphics.setColor(color);
      this.graphics.fillRect(x, y + row, width, 1);
    }
  }
}

/** 按比例混合两个 0xRRGGBB 颜色。 */
export function mix(from: number, to: number, ratio: number): number {
  const clamp = Math.max(0, Math.min(1, ratio));
  const blend = (shift: number): number => {
    const a = (from >> shift) & 0xff;
    const b = (to >> shift) & 0xff;
    return Math.round(a + (b - a) * clamp) & 0xff;
  };
  return (blend(16) << 16) | (blend(8) << 8) | blend(0);
}
