import { afterEach, describe, expect, it } from "vitest";
import {
  FONT_RENDER_MODES,
  loadFontRenderMode,
  saveFontRenderMode,
} from "../src/emulator/fontRender.ts";

const originalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");

function installStorage(initial: Record<string, string> = {}): Map<string, string> {
  const data = new Map(Object.entries(initial));
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => data.set(key, value),
    },
  });
  return data;
}

afterEach(() => {
  if (originalStorage) Object.defineProperty(globalThis, "localStorage", originalStorage);
  else delete (globalThis as { localStorage?: unknown }).localStorage;
});

describe("字体渲染模式", () => {
  it("只提供浏览器字体与点阵字体两个预设，默认点阵字体", () => {
    expect(FONT_RENDER_MODES.map((item) => item.id)).toEqual(["browser", "pixel"]);
    expect(FONT_RENDER_MODES.map((item) => item.label)).toEqual(["浏览器字体", "点阵字体"]);
    expect(loadFontRenderMode()).toBe("pixel");
  });

  it("缺失或非法持久化值回落到点阵字体，browser 可恢复", () => {
    installStorage({ "j2me:font-render": "bogus" });
    expect(loadFontRenderMode()).toBe("pixel");
    installStorage({ "j2me:font-render": "browser" });
    expect(loadFontRenderMode()).toBe("browser");
  });

  it("保存后写入固定 key 并可读回", () => {
    const data = installStorage();
    saveFontRenderMode("pixel");
    expect(data.get("j2me:font-render")).toBe("pixel");
    expect(loadFontRenderMode()).toBe("pixel");
    saveFontRenderMode("browser");
    expect(data.get("j2me:font-render")).toBe("browser");
    expect(loadFontRenderMode()).toBe("browser");
  });
});
