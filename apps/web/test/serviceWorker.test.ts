import { describe, expect, it } from "vitest";
import {
  isServiceWorkerDisabled,
  shouldShowUpdatePrompt,
} from "../src/serviceWorker.ts";

describe("Service Worker 客户端辅助逻辑", () => {
  it("只认 `?sw=0` 作为应急开关", () => {
    expect(isServiceWorkerDisabled("?sw=0")).toBe(true);
    expect(isServiceWorkerDisabled("?os=1&sw=0")).toBe(true);
    expect(isServiceWorkerDisabled("?sw=1")).toBe(false);
    expect(isServiceWorkerDisabled("?sw")).toBe(false);
    expect(isServiceWorkerDisabled("")).toBe(false);
  });

  it("只有旧 controller 存在时才提示版本更新", () => {
    const waiting = {} as ServiceWorker;
    expect(shouldShowUpdatePrompt(true, waiting)).toBe(true);
    expect(shouldShowUpdatePrompt(false, waiting)).toBe(false);
    expect(shouldShowUpdatePrompt(true, null)).toBe(false);
  });
});
