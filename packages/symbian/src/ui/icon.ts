import { decodeGif, decodePng, type Graphics } from "@gausszhou/j2me";

/** 解码后的图标：0xAARRGGBB，便于交给 `Graphics.drawRGB`。 */
export interface DecodedIcon {
  readonly width: number;
  readonly height: number;
  readonly argb: Uint32Array;
}

/**
 * 解出应用图标。失败返回 `undefined`——图标坏掉不应该让整个菜单画不出来。
 */
export function decodeIcon(bytes: Uint8Array): DecodedIcon | undefined {
  try {
    const image =
      bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46
        ? decodeGif(bytes)
        : decodePng(bytes);
    const argb = new Uint32Array(image.width * image.height);
    for (let index = 0; index < argb.length; index += 1) {
      const at = index * 4;
      argb[index] =
        ((image.pixels[at + 3]! << 24) |
          (image.pixels[at]! << 16) |
          (image.pixels[at + 1]! << 8) |
          image.pixels[at + 2]!) >>>
        0;
    }
    return { width: image.width, height: image.height, argb };
  } catch {
    return undefined;
  }
}

/**
 * 把图标按「等比缩放 + 居中留白」画进 `size × size` 的方框。
 *
 * 用最近邻：J2ME 时代的图标本来就是低分辨率像素图，双线性反而糊。
 */
export function drawIcon(
  graphics: Graphics,
  icon: DecodedIcon,
  x: number,
  y: number,
  size: number,
): void {
  const scale = Math.min(size / icon.width, size / icon.height);
  const drawWidth = Math.max(1, Math.round(icon.width * scale));
  const drawHeight = Math.max(1, Math.round(icon.height * scale));

  const buffer = new Uint32Array(drawWidth * drawHeight);
  for (let row = 0; row < drawHeight; row += 1) {
    const sourceRow = Math.min(icon.height - 1, Math.floor(row / scale));
    for (let column = 0; column < drawWidth; column += 1) {
      const sourceColumn = Math.min(icon.width - 1, Math.floor(column / scale));
      buffer[row * drawWidth + column] = icon.argb[sourceRow * icon.width + sourceColumn]!;
    }
  }

  const offsetX = x + Math.floor((size - drawWidth) / 2);
  const offsetY = y + Math.floor((size - drawHeight) / 2);
  graphics.drawRGB(buffer, 0, drawWidth, offsetX, offsetY, drawWidth, drawHeight, true);
}
