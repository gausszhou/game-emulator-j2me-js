/**
 * 渲染目标：一块 RGBA 像素内存（ADR-0005）。
 *
 * 核心与 MIDP 层只在这里画；宿主负责把 `pixels` 缩放到页面 canvas。
 * 坐标原点在左上角，每像素 4 字节（R、G、B、A，取值 0–255）。
 */
export class Surface {
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8ClampedArray;

  constructor(width: number, height: number) {
    if (
      !Number.isInteger(width) ||
      !Number.isInteger(height) ||
      width <= 0 ||
      height <= 0
    ) {
      throw new RangeError(`surface 尺寸非法：${width}×${height}`);
    }
    this.width = width;
    this.height = height;
    this.pixels = new Uint8ClampedArray(width * height * 4);
  }

  /** 用同一颜色填满整块 surface。 */
  fill(red: number, green: number, blue: number, alpha = 255): void {
    const { pixels } = this;
    for (let i = 0; i < pixels.length; i += 4) {
      pixels[i] = red;
      pixels[i + 1] = green;
      pixels[i + 2] = blue;
      pixels[i + 3] = alpha;
    }
  }

  /** 清成全透明。 */
  clear(): void {
    this.fill(0, 0, 0, 0);
  }
}
