import { describe, expect, it } from "vitest";
import {
  createM3gWebGlBackend,
  resolveM3gBackendPreference,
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
});
