import { afterEach, describe, expect, it, vi } from "vitest";
import {
  createFramePresenter,
  presenterPreferenceForRendererMode,
  resolveRendererPreference,
  type PixelSurface,
} from "../src/emulator/presenter.ts";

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

function makeCanvas(gl: "none" | "throw" = "none") {
  const calls: string[] = [];
  const context = {
    lastImage: undefined as FakeImageData | undefined,
    putImageData(image: FakeImageData) {
      this.lastImage = image;
    },
  };
  const canvas = {
    width: 0,
    height: 0,
    getContext(kind: string) {
      calls.push(kind);
      if (kind === "2d") return context;
      if (gl === "throw") throw new Error("no gl");
      return null;
    },
  };
  return { canvas: canvas as unknown as HTMLCanvasElement, context, calls };
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("呈现器选择", () => {
  it("解析 ?renderer= 参数并回落到 Canvas2D 默认", () => {
    expect(resolveRendererPreference("2d")).toBe("2d");
    expect(resolveRendererPreference(" WebGL2 ")).toBe("webgl2");
    expect(resolveRendererPreference("webgl1")).toBe("webgl1");
    expect(resolveRendererPreference("webgl")).toBe("webgl");
    expect(resolveRendererPreference("auto")).toBe("auto");
    expect(resolveRendererPreference("unknown")).toBe("2d");
    expect(resolveRendererPreference(null)).toBe("2d");
    expect(presenterPreferenceForRendererMode("canvas2d")).toBe("2d");
    expect(presenterPreferenceForRendererMode("webgl1")).toBe("webgl1");
    expect(presenterPreferenceForRendererMode("webgl2")).toBe("webgl2");
  });

  it("默认使用 Canvas2D，不探测 WebGL", () => {
    const { canvas, calls } = makeCanvas();
    const presenter = createFramePresenter(canvas);
    expect(presenter.kind).toBe("2d");
    expect(calls).toEqual(["2d"]);
  });

  it("auto 下 WebGL 不可用时回落到 2D canvas", () => {
    const { canvas, calls } = makeCanvas();
    const presenter = createFramePresenter(canvas, "auto");
    expect(presenter.kind).toBe("2d");
    expect(presenter.canvas).toBe(canvas);
    expect(calls).toEqual(["webgl2", "webgl", "2d"]);
  });

  it("auto 下获取 WebGL context 抛错时回落到 2D", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const { canvas } = makeCanvas("throw");
    const presenter = createFramePresenter(canvas, "auto");
    expect(presenter.kind).toBe("2d");
    warn.mockRestore();
  });

  it("?renderer=2d 强制跳过 WebGL 探测", () => {
    const { canvas, calls } = makeCanvas();
    const presenter = createFramePresenter(canvas, "2d");
    expect(presenter.kind).toBe("2d");
    expect(calls).toEqual(["2d"]);
  });

  it("显式 webgl1 只探测 WebGL1，不可用时回落 2D", () => {
    const { canvas, calls } = makeCanvas();
    const presenter = createFramePresenter(canvas, "webgl1");
    expect(presenter.kind).toBe("2d");
    expect(calls).toEqual(["webgl", "2d"]);
  });

  it("显式 webgl2 只探测 WebGL2，不可用时回落 2D", () => {
    const { canvas, calls } = makeCanvas();
    const presenter = createFramePresenter(canvas, "webgl2");
    expect(presenter.kind).toBe("2d");
    expect(calls).toEqual(["webgl2", "2d"]);
  });

  it("旧版 webgl 偏好仍会探测 WebGL2 与 WebGL1 并回落 2D", () => {
    const { canvas, calls } = makeCanvas();
    const presenter = createFramePresenter(canvas, "webgl");
    expect(presenter.kind).toBe("2d");
    expect(presenter.canvas).toBe(canvas);
    expect(calls).toEqual(["webgl2", "webgl", "2d"]);
  });

  it("WebGL context 已占用但构造失败时换新 canvas 回落 2D", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const calls: string[] = [];
    const context = {
      lastImage: undefined as FakeImageData | undefined,
      putImageData(image: FakeImageData) {
        this.lastImage = image;
      },
    };
    const fresh = {
      width: 0,
      height: 0,
      getContext(kind: string) {
        return kind === "2d" ? context : null;
      },
    };
    const canvas = {
      width: 0,
      height: 0,
      ownerDocument: {
        createElement(tag: string) {
          expect(tag).toBe("canvas");
          return fresh;
        },
      },
      getContext(kind: string) {
        calls.push(kind);
        if (kind === "webgl2") return {};
        return null;
      },
    };
    const presenter = createFramePresenter(
      canvas as unknown as HTMLCanvasElement,
      "webgl2",
    );
    expect(presenter.kind).toBe("2d");
    expect(presenter.canvas).toBe(fresh as unknown as HTMLCanvasElement);
    expect(calls).toEqual(["webgl2", "2d"]);
    warn.mockRestore();
  });
});

describe("2D 回落呈现", () => {
  it("无滤镜直接使用源像素，LCD 只改副本且不改核心 Surface", () => {
    vi.stubGlobal("ImageData", FakeImageData);
    const { canvas, context } = makeCanvas();
    const presenter = createFramePresenter(canvas, "2d");
    const surface: PixelSurface = {
      width: 2,
      height: 1,
      pixels: new Uint8ClampedArray([100, 200, 40, 255, 100, 200, 40, 255]),
    };
    const before = surface.pixels.slice();

    presenter.present(surface, "none");
    expect(canvas.width).toBe(2);
    expect(canvas.height).toBe(1);
    expect(context.lastImage?.data).toBe(surface.pixels);

    presenter.present(surface, "lcd");
    expect([...surface.pixels]).toEqual([...before]);
    expect(context.lastImage?.data).not.toBe(surface.pixels);
    expect([...context.lastImage!.data]).toEqual([100, 200, 40, 255, 85, 170, 34, 255]);

    const last = context.lastImage;
    presenter.dispose();
    presenter.present(surface, "none");
    expect(context.lastImage).toBe(last);
  });
});
