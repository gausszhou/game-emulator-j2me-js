import type { DecodedIcon } from "@gausszhou/j2me-symbian";

const cache = new WeakMap<DecodedIcon, Map<string, HTMLCanvasElement>>();

/**
 * 把解码后的图标做成「目标方框大小」的透明 canvas。
 *
 * 和旧像素绘制一样按最近邻缩放、等比居中；zrender 只负责把整张方图贴到
 * 图标矩形里，不参与缩放，避免浏览器双线性插值把低分辨率图标变糊。
 */
export function iconCanvas(icon: DecodedIcon, width: number, height: number): HTMLCanvasElement {
  const key = `${width}x${height}`;
  const bySize = cache.get(icon) ?? new Map<string, HTMLCanvasElement>();
  const existing = bySize.get(key);
  if (existing) return existing;

  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, width);
  canvas.height = Math.max(1, height);
  const context = canvas.getContext("2d");
  if (!context) return canvas;
  const image = context.createImageData(canvas.width, canvas.height);
  const scale = Math.min(canvas.width / icon.width, canvas.height / icon.height);
  const drawWidth = Math.max(1, Math.round(icon.width * scale));
  const drawHeight = Math.max(1, Math.round(icon.height * scale));
  const offsetX = Math.floor((canvas.width - drawWidth) / 2);
  const offsetY = Math.floor((canvas.height - drawHeight) / 2);
  const data = image.data;

  for (let row = 0; row < drawHeight; row += 1) {
    const sourceRow = Math.min(icon.height - 1, Math.floor(row / scale));
    for (let column = 0; column < drawWidth; column += 1) {
      const sourceColumn = Math.min(icon.width - 1, Math.floor(column / scale));
      const argb = icon.argb[sourceRow * icon.width + sourceColumn] ?? 0;
      const target = ((offsetY + row) * canvas.width + offsetX + column) * 4;
      data[target] = (argb >> 16) & 0xff;
      data[target + 1] = (argb >> 8) & 0xff;
      data[target + 2] = argb & 0xff;
      data[target + 3] = (argb >>> 24) & 0xff;
    }
  }
  context.putImageData(image, 0, 0);
  bySize.set(key, canvas);
  cache.set(icon, bySize);
  return canvas;
}
