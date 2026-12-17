import { afterEach, describe, expect, it, vi } from "vitest";
import {
  RENDERER_MODES,
  initialRendererMode,
  loadRendererMode,
  resolveRendererMode,
  saveRendererMode,
} from "../src/emulator/rendererMode.ts";

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("渲染器设置", () => {
  it("提供 Canvas2D 与 WebGL 两项", () => {
    expect(RENDERER_MODES.map((item) => item.id)).toEqual(["canvas2d", "webgl"]);
    expect(RENDERER_MODES.map((item) => item.label)).toEqual(["Canvas2D", "WebGL"]);
  });

  it("解析别名与 URL 优先", () => {
    expect(resolveRendererMode("2d")).toBe("canvas2d");
    expect(resolveRendererMode("canvas2d")).toBe("canvas2d");
    expect(resolveRendererMode("webgl2")).toBe("webgl");
    expect(resolveRendererMode("unknown")).toBeNull();
    expect(initialRendererMode("?renderer=2d")).toBe("canvas2d");
    expect(initialRendererMode("?renderer=webgl")).toBe("webgl");
  });

  it("持久化到 localStorage 并默认 Canvas2D", () => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    });
    expect(loadRendererMode()).toBe("canvas2d");
    saveRendererMode("webgl");
    expect(store.get("j2me:renderer")).toBe("webgl");
    expect(loadRendererMode()).toBe("webgl");
    saveRendererMode("canvas2d");
    expect(store.get("j2me:renderer")).toBe("canvas2d");
    expect(loadRendererMode()).toBe("canvas2d");
    store.set("j2me:renderer", "unknown");
    expect(loadRendererMode()).toBe("canvas2d");
    expect(initialRendererMode("")).toBe("canvas2d");
    expect(initialRendererMode("?renderer=webgl")).toBe("webgl");
  });
});
