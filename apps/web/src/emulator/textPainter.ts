import { type Font, type TextPainter } from "@gausszhou/midp";

/**
 * Web 端字形渲染：把系统字体画到离屏 2D canvas，再按 alpha 合入 RGBA surface。
 * 核心层保持 DOM-free，只有浏览器宿主安装这个 painter。
 */
export function createCanvasTextPainter(): TextPainter {
  const canvas = document.createElement("canvas");
  const context = canvas.getContext("2d", { willReadFrequently: true });
  const cache = new Map<string, ImageData>();
  let currentSize = 0;

  const fontSpec = (size: number): string =>
    `${size}px "Noto Sans CJK SC", "Noto Sans SC", "PingFang SC", "Microsoft YaHei", sans-serif`;

  function measure(text: string, font: Font): number {
    const size = font.baseHeight;
    if (!context) return text.length * 6;
    context.font = fontSpec(size);
    return context.measureText(text).width;
  }

  function height(font: Font): number {
    return Math.max(9, Math.round(font.baseHeight * 1.15));
  }

  function paint(
    buffer: { readonly width: number; readonly height: number; readonly pixels: Uint8ClampedArray },
    text: string,
    x: number,
    y: number,
    rgb: number,
    font: Font,
  ): void {
    if (!context) return;
    const size = font.baseHeight;
    if (size !== currentSize) {
      currentSize = size;
      cache.clear();
    }
    const key = `${rgb}:${text}`;
    let glyphs = cache.get(key);
    if (!glyphs) {
      context.font = fontSpec(size);
      const width = Math.max(1, Math.ceil(context.measureText(text).width));
      const lineHeight = Math.max(1, Math.ceil(size * 1.25));
      canvas.width = width;
      canvas.height = lineHeight;
      context.clearRect(0, 0, width, lineHeight);
      context.font = fontSpec(size);
      context.textBaseline = "top";
      context.fillStyle = "#fff";
      context.fillText(text, 0, 0);
      glyphs = context.getImageData(0, 0, width, lineHeight);
      cache.set(key, glyphs);
    }
    const red = (rgb >> 16) & 0xff;
    const green = (rgb >> 8) & 0xff;
    const blue = rgb & 0xff;
    for (let row = 0; row < glyphs.height; row += 1) {
      const ty = y + row;
      if (ty < 0 || ty >= buffer.height) continue;
      for (let column = 0; column < glyphs.width; column += 1) {
        const tx = x + column;
        if (tx < 0 || tx >= buffer.width) continue;
        const alpha = glyphs.data[(row * glyphs.width + column) * 4 + 3] ?? 0;
        if (alpha === 0) continue;
        const index = (ty * buffer.width + tx) * 4;
        buffer.pixels[index] = red;
        buffer.pixels[index + 1] = green;
        buffer.pixels[index + 2] = blue;
        buffer.pixels[index + 3] = Math.max(buffer.pixels[index + 3] ?? 0, alpha);
      }
    }
  }

  return { measure, height, paint };
}
