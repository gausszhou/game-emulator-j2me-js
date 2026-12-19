import { afterEach, describe, expect, it, vi } from "vitest";
import { Graphics, Surface, setCanvas2DFactory } from "@gausszhou/j2me";
import { installBrowserCanvas2D } from "../src/emulator/canvas2dGraphics.ts";

class FakeContext {
  readonly canvas: unknown;
  readonly options: CanvasRenderingContext2DSettings | undefined;
  readonly calls: Array<{ name: string; args: unknown[] }> = [];
  fillStyle: unknown = "";
  strokeStyle: unknown = "";
  font = "";
  textAlign = "left";
  textBaseline = "top";
  globalAlpha = 1;
  globalCompositeOperation = "source-over";
  lineWidth = 1;
  imageSmoothingEnabled = false;

  constructor(canvas: unknown, options?: CanvasRenderingContext2DSettings) {
    this.canvas = canvas;
    this.options = options;
  }

  private record(name: string, ...args: unknown[]): void {
    this.calls.push({ name, args });
  }

  save(): void {}
  restore(): void {}
  beginPath(): void {}
  rect(...args: unknown[]): void { this.record("rect", ...args); }
  clip(): void {}
  fill(): void {}
  stroke(): void {}
  fillRect(...args: unknown[]): void { this.record("fillRect", ...args); }
  clearRect(...args: unknown[]): void { this.record("clearRect", ...args); }
  fillText(): void {}
  measureText(text: string): { width: number } { return { width: text.length * 6 }; }
  translate(): void {}
  rotate(): void {}
  scale(): void {}
  transform(): void {}
  drawImage(...args: unknown[]): void { this.record("drawImage", ...args); }
  putImageData(...args: unknown[]): void { this.record("putImageData", ...args); }
  getImageData(_x: number, _y: number, width: number, height: number) {
    this.record("getImageData", width, height);
    return { width, height, data: new Uint8ClampedArray(width * height * 4) };
  }
  createImageData(width: number, height: number) {
    return { width, height, data: new Uint8ClampedArray(width * height * 4) };
  }
}

describe("浏览器隐藏 Canvas2D 工厂", () => {
  afterEach(() => {
    setCanvas2DFactory(null);
    vi.unstubAllGlobals();
  });

  it("主画布走 GPU 路径，像素回读经 willReadFrequently 暂存 canvas", () => {
    class FakeImageData {
      readonly data: Uint8ClampedArray;
      readonly width: number;
      readonly height: number;

      constructor(data: Uint8ClampedArray, width: number, height: number) {
        this.data = data;
        this.width = width;
        this.height = height;
      }
    }
    vi.stubGlobal("ImageData", FakeImageData);
    const contexts: FakeContext[] = [];
    vi.stubGlobal("document", {
      createElement() {
        const canvas = {
          width: 0,
          height: 0,
          getContext(_type: string, options?: CanvasRenderingContext2DSettings) {
            const context = new FakeContext(canvas, options);
            contexts.push(context);
            return context;
          },
        };
        return canvas;
      },
    });
    installBrowserCanvas2D();

    const surface = new Surface(2, 2);
    const graphics = new Graphics(surface);
    graphics.fillRect(0, 0, 2, 2);
    expect(contexts).toHaveLength(1);
    const main = contexts[0]!;
    expect(main.options?.willReadFrequently).not.toBe(true);

    void surface.pixels;
    expect(contexts).toHaveLength(2);
    const readback = contexts[1]!;
    expect(readback.options?.willReadFrequently).toBe(true);
    const draw = readback.calls.find((call) => call.name === "drawImage");
    expect(draw?.args.slice(0, 1)).toEqual([main.canvas]);
    expect(readback.calls.some((call) => call.name === "getImageData")).toBe(true);
    expect(main.calls.some((call) => call.name === "getImageData")).toBe(false);
  });
});
