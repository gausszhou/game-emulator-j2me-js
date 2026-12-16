import { describe, expect, it } from "vitest";
import {
  createRuntime,
  DEFAULT_DEVICE_PROFILE,
  DEVICE_PROFILES,
  applyDeviceProfile,
  deviceKeyCode,
  findDeviceProfile,
  findDeviceProfileBySize,
} from "../src/index.ts";

describe("设备档案（M6）", () => {
  it("内置 S700 / N-Gage / 6600 三套档案且默认 240×320", () => {
    expect(DEVICE_PROFILES.length).toBe(3);
    expect(DEFAULT_DEVICE_PROFILE.platform).toContain("SonyEricsson");
    expect([DEFAULT_DEVICE_PROFILE.width, DEFAULT_DEVICE_PROFILE.height]).toEqual([240, 320]);
    expect(DEFAULT_DEVICE_PROFILE.keymap).toMatchObject({
      up: -1,
      down: -2,
      left: -3,
      right: -4,
      fire: -5,
      softLeft: -6,
      softRight: -7,
      key0: 48,
      key9: 57,
      star: 42,
      pound: 35,
    });
    expect(DEFAULT_DEVICE_PROFILE.softkeys).toEqual({ left: -6, right: -7 });
    expect(DEFAULT_DEVICE_PROFILE.fontSet).toEqual({
      id: "ark-pixel",
      small: 12,
      medium: 14,
      large: 16,
    });
    expect(deviceKeyCode(DEFAULT_DEVICE_PROFILE, "fire")).toBe(-5);
  });

  it("仅保留 S700 与 Nokia N-Gage / 6600，覆盖 176×208、176×220、240×320", () => {
    const ids = DEVICE_PROFILES.map((profile) => profile.id);
    expect(ids).toEqual(["sony-ericsson-s700", "nokia-ngage", "nokia-6600"]);
    const sizes = new Set(DEVICE_PROFILES.map((profile) => `${profile.width}x${profile.height}`));
    for (const size of ["176x208", "176x220", "240x320"]) {
      expect(sizes.has(size)).toBe(true);
    }
    for (const removed of ["sony-ericsson-s700i", "sony-ericsson-w900i", "nokia-6230", "samsung-sgh-e700"]) {
      expect(findDeviceProfile(removed)).toBeUndefined();
    }
    // 最大 240×320，不提供更高或横屏档案。
    for (const profile of DEVICE_PROFILES) {
      expect(profile.width).toBeLessThanOrEqual(240);
      expect(profile.height).toBeLessThanOrEqual(320);
      expect(profile.height).toBeGreaterThanOrEqual(profile.width);
    }
    expect(findDeviceProfileBySize(320, 240)).toBeUndefined();
    expect(findDeviceProfileBySize(176, 220)?.id).toBe("nokia-6600");
    expect(findDeviceProfileBySize(176, 208)?.id).toBe("nokia-ngage");
    expect(findDeviceProfileBySize(208, 208)).toBeUndefined();
    expect(findDeviceProfileBySize(128, 160)).toBeUndefined();
    expect(findDeviceProfileBySize(999, 999)).toBeUndefined();
  });

  it("applyDeviceProfile 写入平台与屏幕属性", () => {
    const runtime = createRuntime();
    const nokia = findDeviceProfile("nokia-ngage")!;
    applyDeviceProfile(runtime, nokia);
    expect(runtime.systemProperty("microedition.platform")).toContain("NokiaN-Gage");
    expect(runtime.systemProperty("j2me.screen.width")).toBe("176");
    expect(runtime.systemProperty("j2me.screen.height")).toBe("208");
    expect(runtime.systemProperty("j2me.key.up")).toBe("-1");
    expect(runtime.systemProperty("j2me.key.fire")).toBe("-5");
    expect(runtime.systemProperty("j2me.key.key5")).toBe("53");
    expect(runtime.systemProperty("j2me.softkey.left")).toBe("-6");
    expect(runtime.systemProperty("j2me.softkey.right")).toBe("-7");
    expect(runtime.systemProperty("j2me.font.set")).toBe("ark-pixel");
    expect(runtime.systemProperty("j2me.font.small")).toBe("12");
    expect(runtime.systemProperty("j2me.font.medium")).toBe("14");
    expect(runtime.systemProperty("j2me.font.large")).toBe("16");
    const nokia6600 = findDeviceProfile("nokia-6600")!;
    applyDeviceProfile(runtime, nokia6600);
    expect(runtime.systemProperty("microedition.platform")).toContain("Nokia6600");
    expect(runtime.systemProperty("j2me.screen.height")).toBe("220");
    expect(runtime.systemProperty("j2me.font.medium")).toBe("14");
  });
});
