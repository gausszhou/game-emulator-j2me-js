import { afterEach, describe, expect, it, vi } from "vitest";
import { Surface, type M3dRenderFrame } from "@gausszhou/j2me";
import type { FramePresenter } from "../src/emulator/presenter.ts";
import type { AnyGl } from "../src/emulator/glShaders.ts";
import {
  createM3dBackendSlot,
  createM3dWebGlBackend,
  readM3dBackendPreference,
  resolveM3dBackendPreference,
  syncM3dBackend,
  type M3dBackendPreference,
  type WebM3dRenderBackend,
} from "../src/emulator/m3dBackend.ts";

describe("Micro3D 后端选择", () => {
  it("解析 ?m3d= 参数并回落 auto", () => {
    expect(resolveM3dBackendPreference("software")).toBe("software");
    expect(resolveM3dBackendPreference("off")).toBe("software");
    expect(resolveM3dBackendPreference("webgl")).toBe("webgl");
    expect(resolveM3dBackendPreference("webgl2")).toBe("webgl");
    expect(resolveM3dBackendPreference("gles2")).toBe("webgl");
    expect(resolveM3dBackendPreference("gpu")).toBe("webgl");
    expect(resolveM3dBackendPreference("unknown")).toBe("auto");
    expect(resolveM3dBackendPreference(null)).toBe("auto");
    expect(readM3dBackendPreference()).toBe("auto");
  });

  it("显式关闭或无 DOM 时返回 null", () => {
    expect(createM3dWebGlBackend("software")).toBeNull();
    expect(createM3dWebGlBackend("auto")).toBeNull();
  });
});

interface FakeGlCall {
  readonly name: string;
  readonly args: readonly unknown[];
}

function makeFakeSharedGl(readPixelColor: readonly number[] = [10, 20, 30, 255]) {
  const calls: FakeGlCall[] = [];
  const constants: Record<string, number> = {
    TEXTURE_2D: 3553,
    TEXTURE0: 33984,
    TEXTURE1: 33985,
    RGBA: 6408,
    RGBA8: 32856,
    UNSIGNED_BYTE: 5121,
    FLOAT: 5126,
    ARRAY_BUFFER: 34962,
    STATIC_DRAW: 35044,
    DYNAMIC_DRAW: 35048,
    TRIANGLES: 4,
    LINES: 1,
    POINTS: 0,
    TRIANGLE_STRIP: 5,
    FRAMEBUFFER: 36160,
    COLOR_ATTACHMENT0: 36064,
    DEPTH_ATTACHMENT: 36096,
    RENDERBUFFER: 36161,
    DEPTH_COMPONENT24: 33190,
    DEPTH_COMPONENT16: 33189,
    FRAMEBUFFER_COMPLETE: 36053,
    DEPTH_TEST: 2929,
    LEQUAL: 515,
    BLEND: 3042,
    FUNC_ADD: 32774,
    FUNC_REVERSE_SUBTRACT: 32778,
    CONSTANT_ALPHA: 32771,
    ONE: 1,
    ZERO: 0,
    SRC_ALPHA: 770,
    ONE_MINUS_SRC_ALPHA: 771,
    CLAMP_TO_EDGE: 33071,
    NEAREST: 9728,
    TEXTURE_MIN_FILTER: 10241,
    TEXTURE_MAG_FILTER: 10240,
    TEXTURE_WRAP_S: 10242,
    TEXTURE_WRAP_T: 10243,
    UNPACK_ALIGNMENT: 3317,
    UNPACK_FLIP_Y_WEBGL: 37440,
    UNPACK_PREMULTIPLY_ALPHA_WEBGL: 37441,
    UNPACK_COLORSPACE_CONVERSION_WEBGL: 37443,
    NONE: 0,
    PACK_ALIGNMENT: 3333,
    COMPILE_STATUS: 35713,
    LINK_STATUS: 35714,
    VERTEX_SHADER: 35633,
    FRAGMENT_SHADER: 35632,
    COLOR_BUFFER_BIT: 16384,
    DEPTH_BUFFER_BIT: 256,
    SCISSOR_TEST: 3089,
  };
  const canvas = {
    width: 2,
    height: 2,
    addEventListener() {},
    removeEventListener() {},
  };
  const gl = new Proxy(
    { canvas },
    {
      get(_target, prop: string | symbol) {
        if (typeof prop !== "string") return undefined;
        if (prop === "canvas") return canvas;
        if (prop in constants) return constants[prop];
        if (prop === "getExtension") return () => null;
        if (prop === "getParameter") return () => "WebGL 2.0";
        if (prop === "getShaderParameter" || prop === "getProgramParameter") return () => true;
        if (prop === "getShaderInfoLog" || prop === "getProgramInfoLog") return () => "";
        if (prop === "getUniformLocation") return () => ({ location: prop });
        if (prop === "getAttribLocation") return () => 0;
        if (prop === "checkFramebufferStatus") return () => constants.FRAMEBUFFER_COMPLETE!;
        if (prop === "readPixels") {
          return (...args: unknown[]) => {
            calls.push({ name: prop, args });
            const output = args[6];
            if (output instanceof Uint8Array) {
              for (let i = 0; i < output.length; i += 4) {
                output[i] = readPixelColor[0] ?? 0;
                output[i + 1] = readPixelColor[1] ?? 0;
                output[i + 2] = readPixelColor[2] ?? 0;
                output[i + 3] = readPixelColor[3] ?? 255;
              }
            }
          };
        }
        if (prop.startsWith("create")) {
          return (...args: unknown[]) => {
            calls.push({ name: prop, args });
            return { id: calls.length, name: prop };
          };
        }
        return (...args: unknown[]) => {
          calls.push({ name: prop, args });
          if (prop === "getUniformLocation") return null;
          return undefined;
        };
      },
    },
  );
  return { gl: gl as unknown as WebGL2RenderingContext, calls, canvas };
}

describe("Micro3D WebGL2 直接合成", () => {
  function setup(preference: M3dBackendPreference = "webgl") {
    const fake = makeFakeSharedGl();
    const backend = createM3dWebGlBackend(preference, { gl: fake.gl });
    if (!backend) throw new Error("共享 WebGL2 后端未创建");
    const surface = new Surface(2, 2);
    return { backend, surface, calls: fake.calls };
  }

  it("共享上下文首帧渲染到 FBO 纹理，不回读且把 pixels 留给 CPU 叠加层", () => {
    const { backend, surface, calls } = setup();
    const frame = {
      target: { width: 2, height: 2, pixels: surface.pixels, surface },
      primitives: [],
    };
    expect(backend.renderFrame(frame)).toBe(true);
    expect(calls.filter((call) => call.name === "readPixels")).toHaveLength(0);
    expect(surface.overlay).toBe(true);
    expect(surface.overlayEmpty).toBe(true);
    expect(surface.overlayRevision).toBe(1);
    expect([...surface.pixels]).toEqual(new Array(16).fill(0));
    const gpu = backend.getCompositedFrame(surface.pixels);
    expect(gpu?.gl).toBeDefined();
    expect(gpu?.width).toBe(2);
    expect(gpu?.height).toBe(2);
    expect(gpu?.flipY).toBe(true);
    expect(backend.getStats().frames).toBe(1);
  });

  it("CPU 2D 叠加层先合成进 GPU 底图，后续继续直接绘制", () => {
    const { backend, surface, calls } = setup();
    const frame = {
      target: { width: 2, height: 2, pixels: surface.pixels, surface },
      primitives: [],
    };
    backend.renderFrame(frame);
    surface.pixels.set([255, 0, 0, 128, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
    surface.overlayDirty = true;
    const drawsBefore = calls.filter((call) => call.name === "drawArrays").length;
    backend.renderFrame(frame);
    expect(calls.filter((call) => call.name === "readPixels")).toHaveLength(0);
    // 只有叠加层合成的一次全屏绘制（本帧无图元）。
    expect(calls.filter((call) => call.name === "drawArrays").length).toBe(drawsBefore + 1);
    expect(surface.overlayDirty).toBe(false);
    expect([...surface.pixels]).toEqual(new Array(16).fill(0));
  });

  it("释放直接合成帧时回写底图与叠加层并清除 overlay 标记", () => {
    const { backend, surface, calls } = setup();
    const frame = {
      target: { width: 2, height: 2, pixels: surface.pixels, surface },
      primitives: [],
    };
    backend.renderFrame(frame);
    surface.pixels.set([255, 0, 0, 128]);
    surface.overlayDirty = true;
    backend.releaseGpuFrame(surface.pixels);
    expect(calls.filter((call) => call.name === "readPixels")).toHaveLength(1);
    expect(surface.overlay).toBe(false);
    expect(backend.getCompositedFrame(surface.pixels)).toBeNull();
    // 叠加层 (255,0,0,128/255) 盖在底图 (10,20,30) 上。
    expect(surface.pixels[3]).toBe(255);
    expect(surface.pixels[0]).toBeGreaterThan(130);
    expect(surface.pixels[0]).toBeLessThan(135);
    expect(surface.pixels[1]).toBe(10);
    expect(surface.pixels[2]).toBe(15);
    expect(surface.pixels[4]).toBe(10);
  });

  it("GameCanvas flush 迁移 GPU 帧关联并清理目标旧帧", () => {
    const { backend, surface } = setup();
    const frame = {
      target: { width: 2, height: 2, pixels: surface.pixels, surface },
      primitives: [],
    };
    backend.renderFrame(frame);
    const target = new Surface(2, 2);
    backend.transferGpuFrame(surface.pixels, target.pixels, target);
    expect(surface.overlay).toBe(false);
    expect(surface.overlayEmpty).toBe(true);
    expect(backend.getCompositedFrame(surface.pixels)).toBeNull();
    expect(target.overlay).toBe(true);
    expect(target.overlayEmpty).toBe(true);
    expect(target.overlayRevision).toBe(1);
    expect(backend.getCompositedFrame(target.pixels)).not.toBeNull();
    backend.invalidateGpuFrame(target.pixels);
    expect(target.overlay).toBe(false);
    expect(backend.getCompositedFrame(target.pixels)).toBeNull();
  });

  it("后端槽转发并可在切换呈现器时替换实现", () => {
    const slot = createM3dBackendSlot();
    const calls: string[] = [];
    const fake: WebM3dRenderBackend = {
      kind: "fake",
      renderFrame() {
        calls.push("render");
        return true;
      },
      getCompositedFrame() {
        calls.push("frame");
        return null;
      },
      getStats: () => null,
      dispose() {
        calls.push("dispose");
      },
    };
    slot.set(fake);
    expect(slot.kind).toBe("fake");
    expect(slot.renderFrame({ target: { width: 1, height: 1, pixels: new Uint8ClampedArray(4) }, primitives: [] })).toBe(true);
    expect(slot.getCompositedFrame(new Uint8ClampedArray(4))).toBeNull();
    syncM3dBackend(slot, null);
    expect(slot.kind).toBe("none");
    expect(calls).toContain("dispose");
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("Micro3D WebGL1 共享上下文", () => {
  it("GLSL ES 1.00 变体、RGBA/DEPTH_COMPONENT16 FBO 且直接合成不回读", () => {
    const fake = makeFakeSharedGl();
    const backend = createM3dWebGlBackend("webgl", {
      gl: fake.gl as unknown as AnyGl,
      webgl2: false,
    });
    if (!backend) throw new Error("共享 WebGL1 后端未创建");
    expect(backend.kind).toBe("webgl");
    const surface = new Surface(2, 2);
    const frame = {
      target: { width: 2, height: 2, pixels: surface.pixels, surface },
      primitives: [],
    };
    expect(backend.renderFrame(frame)).toBe(true);
    expect(fake.calls.filter((call) => call.name === "readPixels")).toHaveLength(0);
    expect(backend.getCompositedFrame(surface.pixels)?.gl).toBe(fake.gl);
    expect(surface.overlay).toBe(true);
    expect(backend.getStats()).toMatchObject({
      frames: 1,
      readPixelsCalls: 0,
      readPixelsBytes: 0,
    });
    expect(backend.getStats().textureUploads).toBeGreaterThan(0);

    const sources = fake.calls
      .filter((call) => call.name === "shaderSource")
      .map((call) => String(call.args[1]));
    expect(sources).toHaveLength(4);
    for (const source of sources) {
      expect(source).not.toContain("#version 300 es");
      expect(source).not.toContain("texelFetch");
      expect(source).not.toContain("ivec2");
    }
    expect(sources.some((source) => source.includes("attribute vec3 aPos"))).toBe(true);
    expect(sources.filter((source) => source.includes("gl_FragColor"))).toHaveLength(2);
    expect(sources.filter((source) => source.includes("texture2D"))).toHaveLength(2);
    const bindings = fake.calls
      .filter((call) => call.name === "bindAttribLocation")
      .map((call) => call.args.slice(1));
    expect(bindings).toContainEqual([0, "aPos"]);
    expect(bindings).toContainEqual([5, "aBary"]);

    const renderbuffer = fake.calls.find((call) => call.name === "renderbufferStorage");
    expect(renderbuffer?.args[1]).toBe(33189);
    const uploads = fake.calls.filter((call) => call.name === "texImage2D");
    expect(uploads.length).toBeGreaterThan(0);
    for (const upload of uploads) {
      expect(upload.args[2]).toBe(6408);
    }
  });

  it("无 VAO 回退时仍配置顶点属性并绘制图元", () => {
    const fake = makeFakeSharedGl();
    const backend = createM3dWebGlBackend("webgl", {
      gl: fake.gl as unknown as AnyGl,
      webgl2: false,
    });
    if (!backend) throw new Error("共享 WebGL1 后端未创建");
    const surface = new Surface(2, 2);
    const vertex = {
      x: 1,
      y: 1,
      z: 0,
      u: 0,
      v: 0,
      shade: 1,
      nx: 0,
      ny: 0,
      nz: 1,
      tint: 0xffffff,
    };
    const frame: M3dRenderFrame = {
      target: { width: 2, height: 2, pixels: surface.pixels, surface },
      primitives: [
        {
          kind: "triangle",
          a: vertex,
          b: vertex,
          c: vertex,
          skipThirdEdge: false,
          texture: null,
          sphere: null,
          material: 0,
          clip: null,
        },
      ],
    };
    expect(backend.renderFrame(frame)).toBe(true);
    expect(backend.getStats()).toMatchObject({ frames: 1, drawCalls: 1, primitives: 1 });
    expect(fake.calls.some((call) => call.name === "drawArrays")).toBe(true);
    expect(
      fake.calls.some((call) => call.name === "enableVertexAttribArray" && call.args[0] === 5),
    ).toBe(true);
    expect(fake.calls.filter((call) => call.name === "bindVertexArray")).toHaveLength(0);
    expect(backend.getCompositedFrame(surface.pixels)?.gl).toBe(fake.gl);
    backend.dispose();
  });

  it("WebGL1 呈现器共享上下文，缺少共享 GL 时不创建隐藏 WebGL2", () => {
    const fake = makeFakeSharedGl();
    const slot = createM3dBackendSlot();
    const presenter: FramePresenter = {
      kind: "webgl",
      canvas: {} as HTMLCanvasElement,
      gl: fake.gl as unknown as AnyGl,
      webgl2: false,
      present() {},
      dispose() {},
    };
    syncM3dBackend(slot, presenter, "webgl1");
    expect(slot.kind).toBe("webgl");
    slot.set(null);

    const createElement = vi.fn(() => {
      throw new Error("不应创建隐藏 WebGL2 canvas");
    });
    vi.stubGlobal("document", { createElement });
    const brokenPresenter: FramePresenter = {
      kind: "2d",
      canvas: {} as HTMLCanvasElement,
      present() {},
      dispose() {},
    };
    syncM3dBackend(slot, brokenPresenter, "webgl1");
    expect(slot.kind).toBe("none");
    expect(createElement).not.toHaveBeenCalled();
  });
});

describe("Micro3D WebGL2 单 VBO 与 shader 变体", () => {
  function triangle(x: number, material: number) {
    const vertex = (px: number) => ({
      x: px,
      y: 1,
      z: 0,
      u: 0,
      v: 0,
      shade: 1,
      nx: 0,
      ny: 0,
      nz: 1,
      tint: 0xffffff,
    });
    return {
      kind: "triangle" as const,
      a: vertex(x),
      b: vertex(x + 1),
      c: vertex(x + 2),
      skipThirdEdge: false,
      texture: null,
      sphere: null,
      material,
      clip: null,
    };
  }

  it("同帧多批次只上传一次 VBO，并按批次区间 drawArrays", () => {
    const fake = makeFakeSharedGl();
    const backend = createM3dWebGlBackend("webgl", {
      gl: fake.gl as unknown as AnyGl,
      webgl2: true,
    });
    if (!backend) throw new Error("共享 WebGL2 后端未创建");
    const surface = new Surface(2, 2);
    const frame: M3dRenderFrame = {
      target: { width: 2, height: 2, pixels: surface.pixels, surface },
      primitives: [triangle(0, 0), triangle(1, 0x20)],
    };
    expect(backend.renderFrame(frame)).toBe(true);

    const vertexUploads = fake.calls.filter(
      (call) =>
        (call.name === "bufferData" || call.name === "bufferSubData") &&
        call.args.some(
          (arg) =>
            (arg instanceof Float32Array && arg.length === 30 * 15) ||
            (arg instanceof Float32Array && arg.length === 2 * 3 * 15),
        ),
    );
    // 首次上传走 bufferData 完整 6 顶点一次；第二个批次不单独上传。
    expect(
      fake.calls.filter(
        (call) =>
          call.name === "bufferData" &&
          call.args[1] instanceof Float32Array &&
          call.args[1].length === 6 * 15,
      ),
    ).toHaveLength(1);
    expect(vertexUploads.length).toBeGreaterThanOrEqual(1);
    const draws = fake.calls.filter((call) => call.name === "drawArrays" && call.args[0] === 4);
    expect(draws.map((call) => [call.args[1], call.args[2]])).toEqual([
      [0, 3],
      [3, 3],
    ]);
    expect(backend.getStats()).toMatchObject({ frames: 1, drawCalls: 2, primitives: 2 });

    // 第二帧顶点数未增长时只做一次 bufferSubData 上传。
    const subBefore = fake.calls.filter((call) => call.name === "bufferSubData").length;
    expect(backend.renderFrame(frame)).toBe(true);
    expect(fake.calls.filter((call) => call.name === "bufferSubData").length).toBe(subBefore + 1);

    // 状态相同的 shader 变体只编译一次，第二帧复用。
    const shaderSources = () =>
      fake.calls.filter((call) => call.name === "shaderSource").length;
    const compiled = shaderSources();
    expect(compiled).toBe(6);
    expect(backend.renderFrame(frame)).toBe(true);
    expect(shaderSources()).toBe(compiled);
    const fragments = fake.calls
      .filter((call) => call.name === "shaderSource")
      .map((call) => String(call.args[1]))
      .filter(
        (source) =>
          source.includes("vShade") &&
          source.includes("void main() {") &&
          !source.includes("uHasTexture"),
      );
    expect(fragments.length).toBeGreaterThan(0);
    expect(fragments.some((source) => source.includes("outColor"))).toBe(true);
    backend.dispose();
  });
});
