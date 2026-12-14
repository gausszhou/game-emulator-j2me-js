import { describe, expect, it } from "vitest";
import { createRuntime, DEFAULT_DEVICE_PROFILE, DEVICE_PROFILES, applyDeviceProfile, findDeviceProfile } from "../src/index.ts";

describe("设备档案（M6）", () => {
  it("内置三套档案且默认 240×320", () => {
    expect(DEVICE_PROFILES.length).toBeGreaterThanOrEqual(3);
    expect(DEFAULT_DEVICE_PROFILE.platform).toContain("SonyEricsson");
    expect([DEFAULT_DEVICE_PROFILE.width, DEFAULT_DEVICE_PROFILE.height]).toEqual([240, 320]);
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
