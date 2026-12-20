import { afterEach, describe, expect, it } from "vitest";
import {
  DEFAULT_DEVICE_PROFILE,
  DEFAULT_DEVICE_PROFILE_ID,
  DEVICE_PROFILE_STORAGE_KEY,
  DEVICE_PROFILES,
  deviceKeyCode,
  deviceProfileFontSize,
  deviceProfileSizeId,
  loadDeviceProfileId,
  normalizeDeviceProfileId,
  resolveDeviceProfile,
  saveDeviceProfileId,
} from "../src/emulator/deviceProfile.ts";
import { SCREEN_SIZES } from "../src/emulator/screenSize.ts";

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

describe("设备档案设置", () => {
  it("默认 Sony Ericsson S700，仅含 S700 与 Nokia 6600", () => {
    expect(DEFAULT_DEVICE_PROFILE_ID).toBe("sony-ericsson-s700");
    expect(DEFAULT_DEVICE_PROFILE.platform).toBe("SonyEricssonS700");
    expect(DEFAULT_DEVICE_PROFILE.softkeys).toEqual({ left: -6, right: -7 });
    expect(DEFAULT_DEVICE_PROFILE.fontSet.id).toBe("gamehanfont");
    expect(DEFAULT_DEVICE_PROFILE.fontSet.medium).toBe(14);
    expect(deviceProfileFontSize(DEFAULT_DEVICE_PROFILE)).toBe(14);
    expect(deviceProfileFontSize(resolveDeviceProfile("nokia-6600"))).toBe(14);
    expect(deviceKeyCode(DEFAULT_DEVICE_PROFILE, "fire")).toBe(-5);
    const ids = DEVICE_PROFILES.map((profile) => profile.id);
    expect(ids).toEqual(["sony-ericsson-s700", "nokia-6600"]);
    for (const removed of [
      "nokia-ngage",
      "sony-ericsson-s700i",
      "sony-ericsson-w900i",
      "nokia-6230",
      "samsung-sgh-e700",
    ]) {
      expect(normalizeDeviceProfileId(removed)).toBe(DEFAULT_DEVICE_PROFILE_ID);
    }
  });

  it("每个档案的尺寸都能映射到屏幕分辨率档案（176×220 / 240×320）", () => {
    const covered = new Set<string>();
    for (const profile of DEVICE_PROFILES) {
      const id = deviceProfileSizeId(profile);
      expect(SCREEN_SIZES.some((size) => size.id === id)).toBe(true);
      covered.add(id);
    }
    expect([...covered].sort()).toEqual(["176x220", "240x320"]);
  });

  it("缺失或非法持久化值回落到默认档案，合法值可恢复", () => {
    installStorage({ "j2me:device-profile": "bogus-device" });
    expect(loadDeviceProfileId()).toBe(DEFAULT_DEVICE_PROFILE_ID);
    installStorage({ "j2me:device-profile": "nokia-6600" });
    expect(loadDeviceProfileId()).toBe("nokia-6600");
    expect(normalizeDeviceProfileId("nokia-n97")).toBe(DEFAULT_DEVICE_PROFILE_ID);
    expect(normalizeDeviceProfileId("nokia-e71")).toBe(DEFAULT_DEVICE_PROFILE_ID);
    expect(normalizeDeviceProfileId("nokia-ngage")).toBe(DEFAULT_DEVICE_PROFILE_ID);
    expect(normalizeDeviceProfileId(undefined)).toBe(DEFAULT_DEVICE_PROFILE_ID);
    expect(normalizeDeviceProfileId(123)).toBe(DEFAULT_DEVICE_PROFILE_ID);
    expect(resolveDeviceProfile("nokia-6600").width).toBe(176);
  });

  it("保存后写入固定 key 并可读回，非法输入会归一", () => {
    const data = installStorage();
    saveDeviceProfileId("nokia-6600");
    expect(data.get(DEVICE_PROFILE_STORAGE_KEY)).toBe("nokia-6600");
    expect(loadDeviceProfileId()).toBe("nokia-6600");
    saveDeviceProfileId("not-a-device");
    expect(data.get(DEVICE_PROFILE_STORAGE_KEY)).toBe(DEFAULT_DEVICE_PROFILE_ID);
  });
});
