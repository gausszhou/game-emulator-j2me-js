import { afterEach, describe, expect, it, vi } from "vitest";
import {
  Graphics,
  Surface,
  markPixelBufferDirty,
  setCanvas2DFactory,
} from "@gausszhou/j2me";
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
  setCanvas2DFactory(null);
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

describe("WebGL 呈现器：隐藏 Canvas2D 直传", () => {
  function makeFakeGl() {
    const calls: Array<{ name: string; args: unknown[] }> = [];
    const constants: Record<string, number> = {
      TEXTURE_2D: 3553,
      TEXTURE0: 33984,
      RGBA: 6408,
      UNSIGNED_BYTE: 5121,
      RGBA8: 32856,
      COMPILE_STATUS: 35713,
      LINK_STATUS: 35714,
      ARRAY_BUFFER: 34962,
      FLOAT: 5126,
      TRIANGLE_STRIP: 5,
      FRAMEBUFFER: 36160,
      DEPTH_TEST: 2929,
      CULL_FACE: 2884,
      SCISSOR_TEST: 3089,
      BLEND: 3042,
    };
    const gl = new Proxy(
      {},
      {
        get(_target, prop: string | symbol) {
          if (typeof prop !== "string") return undefined;
          if (prop in constants) return constants[prop];
          return (...args: unknown[]) => {
            calls.push({ name: prop, args });
            if (prop.startsWith("create")) return { id: calls.length };
            if (prop === "getShaderParameter" || prop === "getProgramParameter") return true;
            if (prop === "getShaderInfoLog" || prop === "getProgramInfoLog") return "";
            if (prop === "getAttribLocation") return 0;
            if (prop === "getUniformLocation") return { name: String(args[1]) };
            return undefined;
          };
        },
      },
    );
    return { gl: gl as unknown as WebGL2RenderingContext, calls };
  }

  function installFake2dFactory(getPixels: () => Uint8ClampedArray): {
    readonly canvas: { width: number; height: number };
    readonly putImageDataCalls: () => number;
  } {
    let canvasRef: { width: number; height: number } = { width: 0, height: 0 };
    let putCount = 0;
    const context = {
      get canvas() {
        return canvasRef;
      },
      fillStyle: "",
      strokeStyle: "",
      font: "",
      textAlign: "left",
      textBaseline: "top",
      globalAlpha: 1,
      globalCompositeOperation: "source-over",
      lineWidth: 1,
      imageSmoothingEnabled: false,
      save() {},
      restore() {},
      createImageData(width: number, height: number) {
        return { width, height, data: new Uint8ClampedArray(width * height * 4) };
      },
      putImageData() {
        putCount += 1;
      },
      fillRect() {},
      getImageData(_x: number, _y: number, width: number, height: number) {
        return { width, height, data: getPixels() };
      },
    };
    setCanvas2DFactory({
      createSurface(width, height) {
        canvasRef = { width, height };
        return {
          canvas: canvasRef,
          context: context as never,
        };
      },
    });
    return {
      get canvas() {
        return canvasRef;
      },
      putImageDataCalls: () => putCount,
    };
  }

  it("存在隐藏 canvas 时直接上传 canvas，不触发 getImageData / surface.pixels", () => {
    let readback = false;
    const factory = installFake2dFactory(() => {
      readback = true;
      return new Uint8ClampedArray(8);
    });
    const surface = new Surface(2, 1);
    new Graphics(surface).clear(0x112233);
    const hidden = factory.canvas;
    const { gl, calls } = makeFakeGl();
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => gl,
      addEventListener() {},
      removeEventListener() {},
    } as unknown as HTMLCanvasElement;
    const presenter = createFramePresenter(canvas, "webgl2");
    expect(presenter.kind).toBe("webgl2");

    presenter.present(surface, "none");

    expect(readback).toBe(false);
    expect(calls.some((call) => call.name === "texStorage2D")).toBe(true);
    const upload = calls.find((call) => call.name === "texSubImage2D");
    expect(upload?.args).toHaveLength(9);
    expect(upload?.args[8]).toBe(hidden);
    presenter.dispose();
  });

  it("overlay 透明叠加层仍从像素缓冲上传，不复用隐藏 canvas", () => {
    let readback = false;
    installFake2dFactory(() => {
      readback = true;
      return new Uint8ClampedArray([1, 2, 3, 4, 5, 6, 7, 8]);
    });
    const surface = new Surface(2, 1);
    new Graphics(surface).clear(0x112233);
    surface.overlay = true;
    const { gl, calls } = makeFakeGl();
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => gl,
      addEventListener() {},
      removeEventListener() {},
    } as unknown as HTMLCanvasElement;
    const presenter = createFramePresenter(canvas, "webgl2");
    vi.stubGlobal("ImageData", FakeImageData);

    presenter.present(surface, "none");

    expect(readback).toBe(false);
    const upload = calls.find((call) => call.name === "texSubImage2D");
    expect(upload?.args).toHaveLength(9);
    expect(upload?.args[8]).toBeInstanceOf(Uint8Array);
    presenter.dispose();
  });

  it("外部直接写像素后 WebGL1/WebGL2 都直接上传原始缓冲，不整帧 putImageData 到隐藏 canvas", () => {
    for (const preference of ["webgl2", "webgl1"] as const) {
      let readback = false;
      const factory = installFake2dFactory(() => {
        readback = true;
        return new Uint8ClampedArray(8);
      });
      const surface = new Surface(2, 1);
      new Graphics(surface).clear(0x112233);
      const raw = surface.peekPixels();
      raw.set([1, 2, 3, 255, 4, 5, 6, 255]);
      markPixelBufferDirty(surface);
      const putsBefore = factory.putImageDataCalls();
      const { gl, calls } = makeFakeGl();
      const canvas = {
        width: 0,
        height: 0,
        getContext: (kind: string) =>
          preference === "webgl1" && kind !== "webgl" ? null : gl,
        addEventListener() {},
        removeEventListener() {},
      } as unknown as HTMLCanvasElement;
      const presenter = createFramePresenter(canvas, preference);

      presenter.present(surface, "none");

      expect(presenter.kind).toBe(preference === "webgl1" ? "webgl" : "webgl2");
      expect(readback).toBe(false);
      expect(factory.putImageDataCalls()).toBe(putsBefore);
      const upload =
        calls.find((call) => call.name === "texImage2D") ??
        calls.find((call) => call.name === "texSubImage2D");
      const uploaded = upload?.args[8] as Uint8Array;
      expect(uploaded).toBeInstanceOf(Uint8Array);
      expect([...uploaded.subarray(0, 8)]).toEqual([1, 2, 3, 255, 4, 5, 6, 255]);
      presenter.dispose();
    }
  });

  it("Canvas2D 呈现在 pixelsDirty 时直接 putImageData 原始像素而不经隐藏 canvas", () => {
    vi.stubGlobal("ImageData", FakeImageData);
    let readback = false;
    const factory = installFake2dFactory(() => {
      readback = true;
      return new Uint8ClampedArray(8);
    });
    const surface = new Surface(2, 1);
    new Graphics(surface).clear(0x112233);
    const raw = surface.peekPixels();
    raw.set([1, 2, 3, 255, 4, 5, 6, 255]);
    markPixelBufferDirty(surface);
    const putsBefore = factory.putImageDataCalls();
    const { canvas, context } = makeCanvas();
    const presenter = createFramePresenter(canvas, "2d");

    presenter.present(surface, "none");

    expect(readback).toBe(false);
    expect(factory.putImageDataCalls()).toBe(putsBefore);
    expect(context.lastImage?.data).toBe(raw);
    presenter.dispose();
  });

  it("GPU 帧 flipY 会打开合成 shader 的 uFlipBaseY", () => {
    const { gl, calls } = makeFakeGl();
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => gl,
      addEventListener() {},
      removeEventListener() {},
    } as unknown as HTMLCanvasElement;
    const presenter = createFramePresenter(canvas, "webgl2");
    const surface: PixelSurface = {
      width: 2,
      height: 1,
      pixels: new Uint8ClampedArray([0, 0, 0, 0, 0, 0, 0, 0]),
      overlay: true,
    };
    presenter.present(surface, "none", {
      gl: gl as unknown as WebGL2RenderingContext,
      texture: {} as WebGLTexture,
      width: 2,
      height: 1,
      flipY: true,
    });
    const flip = calls.find((call) => call.name === "uniform1i" && call.args[1] === 1);
    expect(flip).toBeDefined();
    presenter.dispose();
  });

  it("WebGL1 呈现器使用 GLSL ES 1.00 并支持共享 GPU 纹理合成", () => {
    const { gl, calls } = makeFakeGl();
    const canvas = {
      width: 0,
      height: 0,
      getContext: (kind: string) => (kind === "webgl" ? gl : null),
      addEventListener() {},
      removeEventListener() {},
    } as unknown as HTMLCanvasElement;
    const presenter = createFramePresenter(canvas, "webgl1");
    expect(presenter.kind).toBe("webgl");
    expect(presenter.gl).toBe(gl);
    expect(presenter.webgl2).toBe(false);

    const sources = calls
      .filter((call) => call.name === "shaderSource")
      .map((call) => String(call.args[1]));
    expect(sources.length).toBeGreaterThan(0);
    for (const source of sources) {
      expect(source).not.toContain("#version 300 es");
      expect(source).not.toContain("layout(location");
    }
    expect(sources.some((source) => source.includes("attribute vec2 aPosition"))).toBe(true);
    expect(sources.some((source) => source.includes("gl_FragColor"))).toBe(true);
    expect(sources.some((source) => source.includes("texture2D"))).toBe(true);
    expect(calls.some((call) => call.name === "bindAttribLocation")).toBe(true);

    const surface: PixelSurface = {
      width: 2,
      height: 1,
      pixels: new Uint8ClampedArray([1, 2, 3, 255, 4, 5, 6, 255]),
      overlay: true,
    };
    presenter.present(surface, "none", {
      gl,
      texture: {} as WebGLTexture,
      width: 2,
      height: 1,
      flipY: true,
    });
    const upload = calls
      .filter((call) => call.name === "texImage2D")
      .at(-1);
    expect(upload?.args[2]).toBe(6408); // 0x1908 = RGBA，WebGL1 内部格式必须等于 format
    expect(calls.some((call) => call.name === "uniform1i" && call.args[1] === 1)).toBe(true);
    expect(presenter.getStats?.()?.textureUploads).toBe(1);
    expect(presenter.getStats?.()?.textureUploadBytes).toBe(8);
    presenter.dispose();
  });

  it("纯 GPU 合成且 overlay 为空时不上传 overlay 纹理并设置 uHasOverlay=0", () => {
    const { gl, calls } = makeFakeGl();
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => gl,
      addEventListener() {},
      removeEventListener() {},
    } as unknown as HTMLCanvasElement;
    const presenter = createFramePresenter(canvas, "webgl2");
    const surface = new Surface(2, 1);
    surface.overlay = true;
    surface.overlayEmpty = true;
    surface.overlayRevision = 1;

    presenter.present(surface, "none", {
      gl: gl as unknown as WebGL2RenderingContext,
      texture: {} as WebGLTexture,
      width: 2,
      height: 1,
    });

    expect(presenter.getStats?.()?.textureUploads).toBe(0);
    expect(presenter.getStats?.()?.textureUploadBytes).toBe(0);
    const hasOverlay = calls.find(
      (call) =>
        call.name === "uniform1i" &&
        (call.args[0] as { name?: string } | null)?.name === "uHasOverlay",
    );
    expect(hasOverlay?.args[1]).toBe(0);
    presenter.dispose();
  });

  it("overlay 修订号未变时跳过重复上传，变化或为空时按需上传", () => {
    const { gl, calls } = makeFakeGl();
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => gl,
      addEventListener() {},
      removeEventListener() {},
    } as unknown as HTMLCanvasElement;
    const presenter = createFramePresenter(canvas, "webgl2");
    const surface = new Surface(2, 1);
    surface.overlay = true;
    surface.overlayEmpty = false;
    surface.overlayRevision = 2;
    const gpuFrame = {
      gl: gl as unknown as WebGL2RenderingContext,
      texture: {} as WebGLTexture,
      width: 2,
      height: 1,
    };
    const uploads = () =>
      calls.filter((call) => call.name === "texSubImage2D" && call.args[3] === 0).length;

    presenter.present(surface, "none", gpuFrame);
    expect(presenter.getStats?.()?.textureUploads).toBe(1);
    expect(uploads()).toBeGreaterThan(0);
    const uploadsAfterFirst = presenter.getStats?.()?.textureUploads;

    presenter.present(surface, "none", gpuFrame);
    expect(presenter.getStats?.()?.textureUploads).toBe(uploadsAfterFirst);

    surface.overlayRevision += 1;
    presenter.present(surface, "none", gpuFrame);
    expect(presenter.getStats?.()?.textureUploads).toBe((uploadsAfterFirst ?? 0) + 1);
    const hasOverlay = calls
      .filter(
        (call) =>
          call.name === "uniform1i" &&
          (call.args[0] as { name?: string } | null)?.name === "uHasOverlay",
      )
      .at(-1);
    expect(hasOverlay?.args[1]).toBe(1);

    surface.overlayEmpty = true;
    surface.overlayRevision += 1;
    const beforeEmpty = presenter.getStats?.()?.textureUploads;
    presenter.present(surface, "none", gpuFrame);
    expect(presenter.getStats?.()?.textureUploads).toBe(beforeEmpty);
    const hasOverlayEmpty = calls
      .filter(
        (call) =>
          call.name === "uniform1i" &&
          (call.args[0] as { name?: string })?.name === "uHasOverlay",
      )
      .at(-1);
    expect(hasOverlayEmpty?.args[1]).toBe(0);
    presenter.dispose();
  });

  it("普通 2D 帧覆盖共享纹理后下次合成会重新上传 overlay", () => {
    const { gl } = makeFakeGl();
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => gl,
      addEventListener() {},
      removeEventListener() {},
    } as unknown as HTMLCanvasElement;
    const presenter = createFramePresenter(canvas, "webgl2");
    const surface = new Surface(2, 1);
    surface.overlay = true;
    surface.overlayEmpty = false;
    surface.overlayRevision = 3;
    const gpuFrame = {
      gl: gl as unknown as WebGL2RenderingContext,
      texture: {} as WebGLTexture,
      width: 2,
      height: 1,
    };

    presenter.present(surface, "none", gpuFrame);
    expect(presenter.getStats?.()?.textureUploads).toBe(1);
    presenter.present(
      { width: 2, height: 1, pixels: new Uint8ClampedArray(8) },
      "none",
    );
    expect(presenter.getStats?.()?.textureUploads).toBe(2);
    presenter.present(surface, "none", gpuFrame);
    expect(presenter.getStats?.()?.textureUploads).toBe(3);
    presenter.dispose();
  });
});
