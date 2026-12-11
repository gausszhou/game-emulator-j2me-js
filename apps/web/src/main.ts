import { Runtime } from "@gausszhou/j2me";
import { Surface } from "@gausszhou/midp";
import "./style.css";

/** 默认设备档案：SonyEricsson S700（240×320），首批目标的运行平台。 */
const SCREEN_WIDTH = 240;
const SCREEN_HEIGHT = 320;

function requireElement<T extends Element>(selector: string): T {
  const element = document.querySelector<T>(selector);
  if (!element) throw new Error(`缺少元素：${selector}`);
  return element;
}

/** 在 surface 上画一个能在 240×320 下一眼看清的占位画面。 */
function paintSkeleton(surface: Surface): void {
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

  // 用棋盘格标出屏幕中心，方便确认缩放没有插值。
  for (let y = height / 2 - 24; y < height / 2 + 24; y += 8) {
    for (let x = width / 2 - 24; x < width / 2 + 24; x += 8) {
      if (((x + y) / 8) % 2 === 0) {
        continue;
      }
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

/** 把 surface 的像素贴到页面 canvas（最近邻，由 CSS 放大）。 */
function present(canvas: HTMLCanvasElement, surface: Surface): void {
  const context = canvas.getContext("2d");
  if (!context) throw new Error("无法获取 canvas 2d 上下文");

  const image = new ImageData(
    new Uint8ClampedArray(surface.pixels),
    surface.width,
    surface.height,
  );
  context.putImageData(image, 0, 0);
}

const runtime = new Runtime();
const surface = new Surface(SCREEN_WIDTH, SCREEN_HEIGHT);

paintSkeleton(surface);

const screen = requireElement<HTMLCanvasElement>("[data-screen]");
present(screen, surface);

const status = requireElement<HTMLElement>("[data-status]");
status.textContent = `M0 · 工程骨架 · ${surface.width}×${surface.height} · ${runtime.classCount} 个类 · 等待 JAR`;
