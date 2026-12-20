import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_DEVICE_POSITION,
  DEVICE_POSITIONS,
  loadDevicePosition,
  saveDevicePosition,
} from "../src/emulator/devicePosition.ts";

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

describe("机身位置设置", () => {
  it("提供居上 / 居中 / 居下三档，默认居上", () => {
    expect(DEVICE_POSITIONS.map((item) => item.id)).toEqual(["top", "center", "bottom"]);
    expect(DEVICE_POSITIONS.map((item) => item.label)).toEqual(["居上", "居中", "居下"]);
    expect(DEFAULT_DEVICE_POSITION).toBe("top");
  });

  it("持久化到 localStorage，非法值回落到居上", () => {
    const data = installStorage();
    expect(loadDevicePosition()).toBe("top");
    saveDevicePosition("center");
    expect(data.get("j2me:device-position")).toBe("center");
    expect(loadDevicePosition()).toBe("center");
    saveDevicePosition("bottom");
    expect(loadDevicePosition()).toBe("bottom");
    data.set("j2me:device-position", "middle");
    expect(loadDevicePosition()).toBe("top");
  });
});
