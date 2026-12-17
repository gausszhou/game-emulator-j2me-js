import { describe, expect, it } from "vitest";
import {
  createM3gBackendSlot,
  createM3gWebGlBackend,
  resolveM3gBackendPreference,
  syncM3gBackend,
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

  it("后端槽在运行期替换实现并释放旧后端", () => {
    const disposed: string[] = [];
    const makeBackend = (kind: string) => ({
      kind,
      renderFrame: () => false,
      transferGpuFrame: () => undefined,
      invalidateGpuFrame: () => undefined,
      getCompositedFrame: () => null,
      dispose: () => void disposed.push(kind),
    });
    const first = makeBackend("first");
    const second = makeBackend("second");
    const slot = createM3gBackendSlot();
    expect(slot.kind).toBe("none");
    expect(slot.active).toBeNull();
    slot.set(first);
    expect(slot.kind).toBe("first");
    expect(slot.active).toBe(first);
    slot.set(second);
    expect(slot.kind).toBe("second");
    expect(disposed).toEqual(["first"]);
    syncM3gBackend(slot, "canvas2d", null);
    expect(slot.active).toBeNull();
    expect(slot.kind).toBe("none");
    expect(disposed).toEqual(["first", "second"]);
    slot.dispose();
  });
});
