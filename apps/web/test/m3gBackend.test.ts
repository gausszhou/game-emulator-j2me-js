import { afterEach, describe, expect, it, vi } from "vitest";
import { Surface } from "@gausszhou/j2me";
import type { FramePresenter } from "../src/emulator/presenter.ts";
import type { AnyGl } from "../src/emulator/glShaders.ts";
import {
  createM3gBackendSlot,
  createM3gWebGlBackend,
  resolveM3gBackendPreference,
  syncM3gBackend,
} from "../src/emulator/m3gBackend.ts";

describe("M3G 后端开关", () => {
  it("解析 ?m3g= 参数并回落 auto", () => {
    expect(resolveM3gBackendPreference("software")).toBe("software");
    expect(resolveM3gBackendPreference("off")).toBe("software");
    expect(resolveM3gBackendPreference("webgl2")).toBe("webgl");
    expect(resolveM3gBackendPreference("gpu")).toBe("webgl");
    expect(resolveM3gBackendPreference("unknown")).toBe("auto");
    expect(resolveM3gBackendPreference(null)).toBe("auto");
  });

  it("显式关闭或无 DOM 时返回 null", () => {
    expect(createM3gWebGlBackend("software")).toBeNull();
    expect(createM3gWebGlBackend("auto")).toBeNull();
  });

  it("后端槽在运行期替换实现并释放旧后端", () => {
    const disposed: string[] = [];
    const makeBackend = (kind: string) => ({
      kind,
      renderFrame: () => false,
      transferGpuFrame: () => undefined,
      invalidateGpuFrame: () => undefined,
      getCompositedFrame: () => null,
      dispose: () => void disposed.push(kind),
    });
    const first = makeBackend("first");
    const second = makeBackend("second");
    const slot = createM3gBackendSlot();
    expect(slot.kind).toBe("none");
    expect(slot.active).toBeNull();
    slot.set(first);
    expect(slot.kind).toBe("first");
    expect(slot.active).toBe(first);
    slot.set(second);
    expect(slot.kind).toBe("second");
    expect(disposed).toEqual(["first"]);
    syncM3gBackend(slot, "canvas2d", null);
    expect(slot.active).toBeNull();
    expect(slot.kind).toBe("none");
    expect(disposed).toEqual(["first", "second"]);
    slot.dispose();
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

function makeFakeWebGl1(options: { vertexUniforms?: number; fragmentUniforms?: number } = {}) {
  const calls: Array<{ name: string; args: unknown[] }> = [];
  const constants: Record<string, number> = {
    TEXTURE_2D: 3553,
    TEXTURE0: 33984,
    TEXTURE1: 33985,
    RGBA: 6408,
    RGBA8: 32856,
    UNSIGNED_BYTE: 5121,
    FLOAT: 5126,
    ARRAY_BUFFER: 34962,
    ELEMENT_ARRAY_BUFFER: 34963,
    STATIC_DRAW: 35044,
    DYNAMIC_DRAW: 35048,
    TRIANGLES: 4,
    TRIANGLE_STRIP: 5,
    FRAMEBUFFER: 36160,
    COLOR_ATTACHMENT0: 36064,
    DEPTH_ATTACHMENT: 36096,
    RENDERBUFFER: 36161,
    DEPTH_COMPONENT16: 33189,
    DEPTH_COMPONENT24: 33190,
    FRAMEBUFFER_COMPLETE: 36053,
    COMPILE_STATUS: 35713,
    LINK_STATUS: 35714,
    VERTEX_SHADER: 35633,
    FRAGMENT_SHADER: 35632,
    COLOR_BUFFER_BIT: 16384,
    DEPTH_BUFFER_BIT: 256,
    SCISSOR_TEST: 3089,
    CULL_FACE: 2884,
    DEPTH_TEST: 2929,
    BLEND: 3042,
    MAX_TEXTURE_SIZE: 3379,
    MAX_VERTEX_UNIFORM_VECTORS: 36347,
    MAX_FRAGMENT_UNIFORM_VECTORS: 36349,
    CLAMP_TO_EDGE: 33071,
    NEAREST: 9728,
    LINEAR: 9729,
    REPEAT: 10497,
    TEXTURE_MIN_FILTER: 10241,
    TEXTURE_MAG_FILTER: 10240,
    TEXTURE_WRAP_S: 10242,
    TEXTURE_WRAP_T: 10243,
    UNPACK_ALIGNMENT: 3317,
    UNPACK_FLIP_Y_WEBGL: 37440,
    UNPACK_PREMULTIPLY_ALPHA_WEBGL: 37441,
    UNPACK_COLORSPACE_CONVERSION_WEBGL: 37443,
    PACK_ALIGNMENT: 3333,
    NONE: 0,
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
        if (prop === "getExtension") {
          return (name: string) => {
            calls.push({ name: "getExtension", args: [name] });
            return null;
          };
        }
        if (prop === "getParameter") {
          return (pname: number) => {
            if (pname === constants.MAX_TEXTURE_SIZE) return 4096;
            if (pname === constants.MAX_VERTEX_UNIFORM_VECTORS) return options.vertexUniforms ?? 128;
            if (pname === constants.MAX_FRAGMENT_UNIFORM_VECTORS) {
              return options.fragmentUniforms ?? 16;
            }
            return "WebGL 1.0";
          };
        }
        if (prop === "isContextLost") return () => false;
        if (prop === "checkFramebufferStatus") return () => constants.FRAMEBUFFER_COMPLETE!;
        if (prop === "getShaderParameter" || prop === "getProgramParameter") return () => true;
        if (prop === "getShaderInfoLog" || prop === "getProgramInfoLog") return () => "";
        if (prop === "getUniformLocation") return (_program: unknown, name: string) => ({ location: name });
        if (prop === "getAttribLocation") return () => 0;
        if (prop.startsWith("create")) {
          return (...args: unknown[]) => {
            calls.push({ name: prop, args });
            return { id: prop };
          };
        }
        return (...args: unknown[]) => {
          calls.push({ name: prop, args });
          return undefined;
        };
      },
    },
  );
  return { gl: gl as unknown as AnyGl, calls };
}

describe("M3G WebGL1 共享上下文", () => {
  it("使用 GLSL ES 1.00、RGBA/DEPTH_COMPONENT16 且直接合成不回读", () => {
    const fake = makeFakeWebGl1();
    const backend = createM3gWebGlBackend("webgl", { gl: fake.gl, webgl2: false });
    if (!backend) throw new Error("共享 WebGL1 后端未创建");
    expect(backend.kind).toBe("webgl");

    const sources = fake.calls
      .filter((call) => call.name === "shaderSource")
      .map((call) => String(call.args[1]));
    expect(sources).toHaveLength(4);
    for (const source of sources) {
      expect(source).not.toContain("#version 300 es");
      expect(source).not.toContain("layout(location");
    }
    expect(sources.some((source) => source.includes("varying vec4 vColor"))).toBe(true);
    expect(sources.some((source) => source.includes("texture2D(tex, st)"))).toBe(true);
    expect(sources.some((source) => source.includes("gl_FragColor = color;"))).toBe(true);
    const bindings = fake.calls
      .filter((call) => call.name === "bindAttribLocation")
      .map((call) => call.args.slice(1));
    expect(bindings).toContainEqual([0, "aClip"]);
    expect(bindings).toContainEqual([4, "aUv1"]);
    expect(bindings).toContainEqual([0, "aPosition"]);

    const surface = new Surface(2, 2);
    const target = {
      pixels: surface.pixels,
      width: 2,
      height: 2,
      depth: new Float32Array(4),
      depthEnabled: false,
      gpuComposable: true,
      surface,
    };
    const view = {
      runtime: {} as never,
      target,
      viewport: { x: 0, y: 0, width: 2, height: 2, clipX: 0, clipY: 0, clipWidth: 2, clipHeight: 2 },
      depthNear: 0,
      depthFar: 1,
      viewMatrix: [],
      projection: [],
    };
    const frame = {
      target,
      view,
      draws: [],
      sprites: [],
      clear: { colorClear: true, depthClear: false, argb: 0xff000000, hasBackgroundImage: false },
    };
    expect(backend.renderFrame(frame as never)).toBe(true);
    expect(fake.calls.filter((call) => call.name === "readPixels")).toHaveLength(0);
    expect(surface.overlay).toBe(true);
    expect(surface.overlayEmpty).toBe(true);
    expect(surface.overlayRevision).toBe(1);
    expect(backend.getCompositedFrame(surface.pixels)?.gl).toBe(fake.gl);
    expect(backend.getStats?.()).toMatchObject({
      readPixelsCalls: 0,
      readPixelsBytes: 0,
      fastDraws: 0,
      legacyDraws: 0,
    });

    const uploads = fake.calls.filter((call) => call.name === "texImage2D");
    expect(uploads.length).toBeGreaterThan(0);
    for (const upload of uploads) {
      expect(upload.args[2]).toBe(6408);
    }
    const renderbuffer = fake.calls.find((call) => call.name === "renderbufferStorage");
    expect(renderbuffer?.args[1]).toBe(33189);
  });

  it("顶点 uniform 不足时只停用 fast 程序并保留 legacy 路径", () => {
    const fake = makeFakeWebGl1({ vertexUniforms: 64 });
    const backend = createM3gWebGlBackend("webgl", { gl: fake.gl, webgl2: false });
    expect(backend?.kind).toBe("webgl");
    const sources = fake.calls.filter((call) => call.name === "shaderSource");
    // 只编译基础（legacy）顶点 + 片元两个 shader，不尝试 fast 顶点程序。
    expect(sources).toHaveLength(2);
    expect(backend?.getStats?.()).toMatchObject({ fastDraws: 0, legacyDraws: 0 });
    backend?.dispose();
  });

  it("片元 uniform 低于打包版本所需向量时拒绝创建并回落软件", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const fake = makeFakeWebGl1({ fragmentUniforms: 8 });
    expect(createM3gWebGlBackend("webgl", { gl: fake.gl, webgl2: false })).toBeNull();
    warn.mockRestore();
  });

  it("WebGL1 呈现器共享上下文，缺少共享 GL 时不创建隐藏 WebGL2", () => {
    const fake = makeFakeWebGl1();
    const slot = createM3gBackendSlot();
    const presenter: FramePresenter = {
      kind: "webgl",
      canvas: {} as HTMLCanvasElement,
      gl: fake.gl,
      webgl2: false,
      present() {},
      dispose() {},
    };
    syncM3gBackend(slot, "webgl1", presenter);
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
    syncM3gBackend(slot, "webgl1", brokenPresenter);
    expect(slot.kind).toBe("none");
    expect(createElement).not.toHaveBeenCalled();
  });

  it("fast 顶点路径合并 uViewProjection 并去重逐 draw uniform", () => {
    const fake = makeFakeWebGl1();
    const backend = createM3gWebGl1Fast(fake.gl);
    const surface = new Surface(2, 2);
    const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1];
    const positions = {
      revision: 0,
      data: new Int8Array([0, 0, 0, 2, 0, 0, 0, 2, 0]),
      componentSize: 1,
    };
    const vertices = {
      positions,
      positionScale: 1,
      positionBias: [0, 0, 0],
      normals: null,
      colors: null,
      texCoords: [null, null],
      defaultColor: 0xffffffff,
      vertexCount: () => 3,
    };
    const triangles = { triangles: new Uint16Array([0, 1, 2]), revision: 0 };
    const appearance = {
      polygonMode: { shading: 165, culling: 160, winding: 168 },
      compositingMode: {
        blending: 68,
        alphaThreshold: 0,
        depthTest: true,
        depthWrite: true,
        colorWrite: true,
        alphaWrite: true,
      },
      fog: null,
      material: null,
      textures: [null, null],
    };
    const draw = {
      vertices,
      triangles,
      appearance,
      modelMatrix: identity,
      alphaFactor: 1,
      layer: 0,
      blended: false,
    };
    const view = {
      runtime: {} as never,
      target: {
        pixels: surface.peekPixels(),
        surface,
        width: 2,
        height: 2,
        depth: new Float32Array(4),
        depthEnabled: false,
        gpuComposable: true,
      },
      viewport: { x: 0, y: 0, width: 2, height: 2, clipX: 0, clipY: 0, clipWidth: 2, clipHeight: 2 },
      depthNear: 0,
      depthFar: 1,
      viewMatrix: identity,
      projection: identity,
    };
    const frame = {
      target: view.target,
      view,
      draws: [draw, draw],
      sprites: [],
      clear: { colorClear: true, depthClear: false, argb: 0xff000000, hasBackgroundImage: false },
    };
    expect(backend.renderFrame(frame as never)).toBe(true);

    const sources = fake.calls
      .filter((call) => call.name === "shaderSource")
      .map((call) => String(call.args[1]));
    const fastVertex = sources.find((source) => source.includes("aPosition"));
    expect(fastVertex).toContain("uniform mat4 uViewProjection;");
    expect(fastVertex).not.toContain("uniform mat4 uProjection;");
    expect(fastVertex).not.toContain("uniform mat4 uViewMatrix;");

    const matrixUploads = (name: string) =>
      fake.calls.filter(
        (call) =>
          call.name === "uniformMatrix4fv" &&
          (call.args[0] as { location?: string } | null)?.location === name,
      ).length;
    expect(matrixUploads("uViewProjection")).toBe(1);
    expect(matrixUploads("uModelMatrix")).toBe(1);
    const uniformCalls = (name: string) =>
      fake.calls.filter(
        (call) =>
          (call.args[0] as { location?: string } | null)?.location === name,
      ).length;
    // 两次完全相同的 draw 共享状态，uniform 只设置一次。
    expect(uniformCalls("uAlphaParams")).toBe(1);
    expect(uniformCalls("uColorMode")).toBe(1);
    expect(uniformCalls("uMaterialDiffuse")).toBe(1);
    expect(fake.calls.filter((call) => call.name === "drawElements")).toHaveLength(2);
    expect(backend.getStats?.()).toMatchObject({ fastDraws: 2, legacyDraws: 0 });
    const shaderSourceCount = () =>
      fake.calls.filter((call) => call.name === "shaderSource").length;
    const afterFirstFrame = shaderSourceCount();
    expect(afterFirstFrame).toBe(6);
    const specialized = sources.find(
      (source) => source.includes("out vec4 outColor") === false && source.includes("vColor"),
    );
    expect(sources.filter((source) => source.includes("uTexMeta0"))).toHaveLength(2);
    expect(specialized).toBeDefined();

    // 第二帧复用已编译的 shader 变体与 uniform 缓存。
    expect(backend.renderFrame(frame as never)).toBe(true);
    expect(shaderSourceCount()).toBe(afterFirstFrame);
    expect(fake.calls.filter((call) => call.name === "drawElements")).toHaveLength(4);
    expect(matrixUploads("uViewProjection")).toBe(1);
    expect(matrixUploads("uModelMatrix")).toBe(1);

    // 雾与 alpha test 状态变化时懒编译对应特化片元 shader。
    const fogDraw = {
      ...draw,
      appearance: {
        ...appearance,
        fog: { mode: 81, near: 0.1, far: 0.5, density: 0, color: 0xffffff },
        compositingMode: { ...appearance.compositingMode, alphaThreshold: 0.5 },
      },
    };
    const fogFrame = { ...frame, draws: [fogDraw] };
    expect(backend.renderFrame(fogFrame as never)).toBe(true);
    expect(shaderSourceCount()).toBe(afterFirstFrame + 2);
    const variantFragments = fake.calls
      .filter((call) => call.name === "shaderSource")
      .map((call) => String(call.args[1]))
      .filter((source) => source.includes("vColor") && source.includes("void main() {") && !source.includes("uTexMeta0"));
    expect(variantFragments.some((source) => source.includes("uFogParams") && source.includes("discard"))).toBe(true);
    backend.dispose();
  });
});

function createM3gWebGl1Fast(gl: AnyGl) {
  const backend = createM3gWebGlBackend("webgl", { gl, webgl2: false });
  if (!backend) throw new Error("共享 WebGL1 后端未创建");
  return backend;
}
