import { describe, expect, it } from "vitest";
import { FRAME_MS } from "@gausszhou/j2me";
import { VirtualClock } from "../src/emulator/virtualClock.ts";

describe("VirtualClock", () => {
  it("从指定起点开始，按逻辑帧显式推进", () => {
    const clock = new VirtualClock(1_000);
    expect(clock.now()).toBe(1_000);
    clock.advance(FRAME_MS);
    expect(clock.now()).toBeCloseTo(1_000 + FRAME_MS, 6);
    clock.advance(FRAME_MS);
    expect(clock.now()).toBeCloseTo(1_000 + FRAME_MS * 2, 6);
  });

  it("忽略非正的推进量，重置后可回到指定起点", () => {
    const clock = new VirtualClock(2_000);
    clock.advance(0);
    clock.advance(-10);
    expect(clock.now()).toBe(2_000);
    clock.reset(5_000);
    expect(clock.now()).toBe(5_000);
    clock.reset();
    expect(clock.now()).toBeGreaterThan(5_000);
  });
});
