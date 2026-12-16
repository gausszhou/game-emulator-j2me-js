import { describe, expect, it } from "vitest";
import {
  createRuntime,
  DEFAULT_DEVICE_PROFILE,
  DEVICE_PROFILES,
  applyDeviceProfile,
  findDeviceProfile,
  findDeviceProfileBySize,
} from "../src/index.ts";

describe("设备档案（M6）", () => {
  it("内置三套档案且默认 240×320", () => {
    expect(DEVICE_PROFILES.length).toBeGreaterThanOrEqual(3);
    expect(DEFAULT_DEVICE_PROFILE.platform).toContain("SonyEricsson");
    expect([DEFAULT_DEVICE_PROFILE.width, DEFAULT_DEVICE_PROFILE.height]).toEqual([240, 320]);
  });

  it("覆盖 S700i / W900i 与 128×160、176×208、176×220、320×240、360×640", () => {
    const ids = DEVICE_PROFILES.map((profile) => profile.id);
    expect(ids).toEqual(
      expect.arrayContaining([
        "sony-ericsson-s700i",
        "sony-ericsson-w900i",
        "samsung-sgh-e700",
        "nokia-ngage",
        "nokia-6600",
        "nokia-e71",
        "nokia-n97",
      ]),
    );
    const sizes = new Set(DEVICE_PROFILES.map((profile) => `${profile.width}x${profile.height}`));
    for (const size of ["128x160", "176x208", "176x220", "208x208", "240x320", "320x240", "360x640"]) {
      expect(sizes.has(size)).toBe(true);
    }
    expect(findDeviceProfile("sony-ericsson-s700i")?.platform).toBe("SonyEricssonS700i");
    expect(findDeviceProfile("sony-ericsson-w900i")?.platform).toBe("SonyEricssonW900i");
    expect(findDeviceProfileBySize(320, 240)?.id).toBe("nokia-e71");
    expect(findDeviceProfileBySize(999, 999)).toBeUndefined();
  });

  it("applyDeviceProfile 写入平台与屏幕属性", () => {
    const runtime = createRuntime();
    const nokia = findDeviceProfile("nokia-6230")!;
    applyDeviceProfile(runtime, nokia);
    expect(runtime.systemProperty("microedition.platform")).toContain("Nokia6230");
    expect(runtime.systemProperty("j2me.screen.width")).toBe("208");
    expect(runtime.systemProperty("j2me.screen.height")).toBe("208");
  });
});
