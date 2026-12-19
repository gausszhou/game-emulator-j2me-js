import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_EMULATOR_MODE,
  EMULATOR_MODES,
  initialEmulatorMode,
  loadEmulatorMode,
  modeFromQuery,
  modeSwitchUrl,
  saveEmulatorMode,
} from "../src/emulator/emulatorMode.ts";

const originalStorage = Object.getOwnPropertyDescriptor(globalThis, "localStorage");

function installStorage(initial: Record<string, string> = {}): Map<string, string> {
  const data = new Map(Object.entries(initial));
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => data.get(key) ?? null,
      setItem: (key: string, value: string) => void data.set(key, value),
    },
  });
  return data;
}

afterEach(() => {
  if (originalStorage) Object.defineProperty(globalThis, "localStorage", originalStorage);
  else delete (globalThis as { localStorage?: unknown }).localStorage;
});

describe("运行模式设置", () => {
  it("提供 OS 模式与直接模式两档，默认 OS 模式", () => {
    expect(EMULATOR_MODES.map((item) => item.id)).toEqual(["os", "direct"]);
    expect(EMULATOR_MODES.map((item) => item.label)).toEqual(["OS 模式", "直接模式"]);
    expect(DEFAULT_EMULATOR_MODE).toBe("os");
  });

  it("持久化到 localStorage，非法值回落到 OS 模式", () => {
    const data = installStorage();
    expect(loadEmulatorMode()).toBe("os");
    saveEmulatorMode("direct");
    expect(data.get("j2me:mode")).toBe("direct");
    expect(loadEmulatorMode()).toBe("direct");
    saveEmulatorMode("os");
    expect(loadEmulatorMode()).toBe("os");
    data.set("j2me:mode", "invalid");
    expect(loadEmulatorMode()).toBe("os");
  });

  it("URL 参数优先于持久化：os=1/os=0 强制模式，jar 快速试玩直达直接模式", () => {
    installStorage({ "j2me:mode": "direct" });
    expect(modeFromQuery("?os=1")).toBe("os");
    expect(modeFromQuery("?os=0")).toBe("direct");
    expect(modeFromQuery("?jar=hello-canvas.jar")).toBe("direct");
    expect(modeFromQuery("?os=1&jar=hello-canvas.jar")).toBe("os");
    expect(modeFromQuery("")).toBeUndefined();
    expect(initialEmulatorMode("")).toBe("direct");
    expect(initialEmulatorMode("?os=1")).toBe("os");
    expect(initialEmulatorMode("?os=0")).toBe("direct");
  });

  it("未持久化且无 URL 覆盖时默认 OS 模式", () => {
    installStorage();
    expect(initialEmulatorMode("")).toBe("os");
    expect(initialEmulatorMode("?settings")).toBe("os");
  });

  it("切换模式的目标地址移除 os / jar 覆盖，保留其他参数", () => {
    expect(modeSwitchUrl("http://localhost:4177/?os=0&jar=hello-canvas.jar")).toBe(
      "http://localhost:4177/",
    );
    expect(modeSwitchUrl("http://localhost:4177/?os=1&device=nokia-6600&settings#top")).toBe(
      "http://localhost:4177/?device=nokia-6600&settings=#top",
    );
    expect(modeSwitchUrl("http://localhost:4177/?device=nokia-6600")).toBe(
      "http://localhost:4177/?device=nokia-6600",
    );
  });
});
