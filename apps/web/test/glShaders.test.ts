import { describe, expect, it } from "vitest";
import {
  createGlCapabilities,
  createGlProgram,
  type AnyGl,
} from "../src/emulator/glShaders.ts";

function makeFakeGl(options: {
  webgl2?: boolean;
  vaoExtension?: boolean;
  vertexUniforms?: number;
  fragmentUniforms?: number;
} = {}) {
  const calls: Array<{ name: string; args: unknown[] }> = [];
  const constants: Record<string, number> = {
    RGBA: 6408,
    RGBA8: 32856,
    DEPTH_COMPONENT16: 33189,
    DEPTH_COMPONENT24: 33190,
    MAX_VERTEX_UNIFORM_VECTORS: 36347,
    MAX_FRAGMENT_UNIFORM_VECTORS: 36349,
    VERTEX_SHADER: 35633,
    FRAGMENT_SHADER: 35632,
    COMPILE_STATUS: 35713,
    LINK_STATUS: 35714,
  };
  const extension = {
    createVertexArrayOES: (...args: unknown[]) => {
      calls.push({ name: "createVertexArrayOES", args });
      return { oes: true };
    },
    bindVertexArrayOES: (...args: unknown[]) => calls.push({ name: "bindVertexArrayOES", args }),
    deleteVertexArrayOES: (...args: unknown[]) => calls.push({ name: "deleteVertexArrayOES", args }),
  };
  const gl = new Proxy(
    {},
    {
      get(_target, prop: string | symbol) {
        if (typeof prop !== "string") return undefined;
        if (prop in constants) return constants[prop];
        if (prop === "getExtension") {
          return (name: string) => {
            calls.push({ name: "getExtension", args: [name] });
            return name === "OES_vertex_array_object" && options.vaoExtension ? extension : null;
          };
        }
        if (prop === "getParameter") {
          return (pname: number) => {
            if (pname === constants.MAX_VERTEX_UNIFORM_VECTORS) return options.vertexUniforms;
            if (pname === constants.MAX_FRAGMENT_UNIFORM_VECTORS) return options.fragmentUniforms;
            return undefined;
          };
        }
        if (prop === "createVertexArray" && options.webgl2 === false) return undefined;
        if (prop === "createVertexArray") {
          return (...args: unknown[]) => {
            calls.push({ name: "createVertexArray", args });
            return { native: true };
          };
        }
        if (prop === "bindVertexArray" || prop === "deleteVertexArray") {
          return (...args: unknown[]) => calls.push({ name: prop, args });
        }
        if (prop === "getShaderParameter" || prop === "getProgramParameter") return () => true;
        if (prop === "getShaderInfoLog" || prop === "getProgramInfoLog") return () => "";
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

describe("WebGL 能力封装", () => {
  it("WebGL1 默认使用 RGBA / DEPTH_COMPONENT16，无 VAO 扩展时返回 null", () => {
    const { gl } = makeFakeGl({ webgl2: false });
    const caps = createGlCapabilities(gl, false);
    expect(caps.webgl2).toBe(false);
    expect(caps.colorInternalFormat).toBe(6408);
    expect(caps.depthRenderbufferFormat).toBe(33189);
    expect(caps.createVertexArray()).toBeNull();
    expect(() => caps.bindVertexArray(null)).not.toThrow();
    expect(caps.maxVertexUniformVectors()).toBe(128);
    expect(caps.maxFragmentUniformVectors()).toBe(16);
  });

  it("WebGL1 使用 OES_vertex_array_object 作为 VAO 回退", () => {
    const { gl, calls } = makeFakeGl({ webgl2: false, vaoExtension: true, vertexUniforms: 256 });
    const caps = createGlCapabilities(gl, false);
    const vao = caps.createVertexArray();
    expect(vao).toEqual({ oes: true });
    caps.bindVertexArray(vao);
    caps.deleteVertexArray(vao);
    expect(calls.some((call) => call.name === "createVertexArrayOES")).toBe(true);
    expect(calls.some((call) => call.name === "bindVertexArrayOES" && call.args[0] === vao)).toBe(
      true,
    );
    expect(calls.some((call) => call.name === "deleteVertexArrayOES" && call.args[0] === vao)).toBe(
      true,
    );
    expect(caps.maxVertexUniformVectors()).toBe(256);
  });

  it("WebGL2 使用原生 VAO 与 RGBA8 / DEPTH_COMPONENT24", () => {
    const { gl, calls } = makeFakeGl({ webgl2: true });
    const caps = createGlCapabilities(gl, true);
    expect(caps.webgl2).toBe(true);
    expect(caps.colorInternalFormat).toBe(32856);
    expect(caps.depthRenderbufferFormat).toBe(33190);
    const vao = caps.createVertexArray();
    caps.bindVertexArray(vao);
    caps.deleteVertexArray(vao);
    expect(calls.some((call) => call.name === "createVertexArray")).toBe(true);
    expect(calls.some((call) => call.name === "bindVertexArray" && call.args[0] === vao)).toBe(true);
    expect(calls.some((call) => call.name === "deleteVertexArray" && call.args[0] === vao)).toBe(true);
  });

  it("createGlProgram 在 link 前调用 bindAttribLocation", () => {
    const { gl, calls } = makeFakeGl({ webgl2: false });
    createGlProgram(gl, "vertex", "fragment", "测试", [
      { location: 0, name: "aPosition" },
      { location: 2, name: "aColor" },
    ]);
    const bindIndex = calls.findIndex((call) => call.name === "bindAttribLocation");
    const linkIndex = calls.findIndex((call) => call.name === "linkProgram");
    expect(bindIndex).toBeGreaterThanOrEqual(0);
    expect(linkIndex).toBeGreaterThan(bindIndex);
    expect(
      calls.filter((call) => call.name === "bindAttribLocation").map((call) => call.args.slice(1)),
    ).toEqual([
      [0, "aPosition"],
      [2, "aColor"],
    ]);
  });
});
