import { decodeGif, decodePng } from "@gausszhou/j2me";

/** 解码后的图标：0xAARRGGBB，供渲染器转成像素图。 */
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
