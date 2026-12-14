import type { Surface } from "@gausszhou/j2me-midp";

/** 在 surface 上画一个能在 240×320 下一眼看清的占位画面。 */
export function paintSkeleton(surface: Surface): void {
  const { width, height, pixels } = surface;

  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      const vignette = 1 - Math.hypot(x - width / 2, y - height / 2) / height;
      const border = x < 2 || y < 2 || x >= width - 2 || y >= height - 2;
      if (border) {
        pixels[i] = 0x3d;
        pixels[i + 1] = 0x5a;
        pixels[i + 2] = 0x5a;
        pixels[i + 3] = 0xff;
        continue;
      }
      const glow = Math.max(0.15, Math.min(1, vignette));
      pixels[i] = Math.round(0x18 + 0x20 * glow);
      pixels[i + 1] = Math.round(0x2b + 0x5a * glow);
      pixels[i + 2] = Math.round(0x24 + 0x3c * glow);
      pixels[i + 3] = 0xff;
    }
  }

  for (let y = height / 2 - 24; y < height / 2 + 24; y += 8) {
    for (let x = width / 2 - 24; x < width / 2 + 24; x += 8) {
      if (((x + y) / 8) % 2 === 0) continue;
      for (let dy = 0; dy < 8; dy += 1) {
        for (let dx = 0; dx < 8; dx += 1) {
          const i = ((y + dy) * width + (x + dx)) * 4;
          surface.pixels[i] = 0x9f;
          surface.pixels[i + 1] = 0xd8;
          surface.pixels[i + 2] = 0x7a;
          surface.pixels[i + 3] = 0xff;
        }
      }
    }
  }
}
