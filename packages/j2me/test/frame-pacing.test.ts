import { describe, expect, it } from "vitest";
import {
  DEFAULT_LOGIC_FPS,
  MAX_STEPS_PER_FRAME,
  logicFrameMs,
  planLogicSteps,
} from "../src/index.ts";

describe("逻辑帧节拍规划", () => {
  it("默认 60Hz 下每一步为 16.67ms", () => {
    expect(DEFAULT_LOGIC_FPS).toBe(60);
    expect(logicFrameMs(60)).toBeCloseTo(1000 / 60, 8);
    const plan = planLogicSteps(0, 1000 / 60, 60, 1);
    expect(plan.stepMs).toBeCloseTo(1000 / 60, 8);
    expect(plan.steps).toBe(1);
    expect(plan.accumulatorMs).toBeLessThan(1e-3);
  });

  it("低帧率档位仍按真实时间累计，不会每拍多跑", () => {
    // 10Hz = 100ms 一步；60Hz rAF 的 16.67ms delta 需要累计约 6 拍才执行一步。
    let accumulator = 0;
    let ticks = 0;
    for (let frame = 0; frame < 6; frame += 1) {
      const plan = planLogicSteps(accumulator, 1000 / 60, 10, 1);
      accumulator = plan.accumulatorMs;
      ticks += plan.steps;
    }
    expect(ticks).toBe(1);
    expect(accumulator).toBeLessThan(1);
  });

  it("50Hz 档位步长为 20ms，2 拍 rAF 执行一步", () => {
    let accumulator = 0;
    let ticks = 0;
    for (let frame = 0; frame < 2; frame += 1) {
      const plan = planLogicSteps(accumulator, 1000 / 60, 50, 1);
      accumulator = plan.accumulatorMs;
      ticks += plan.steps;
    }
    expect(ticks).toBe(1);
  });

  it("倍速放大每秒逻辑帧数，不改变单步虚拟时间", () => {
    const oneX = planLogicSteps(0, 1000 / 60, 50, 1);
    const twoX = planLogicSteps(0, 1000 / 60, 50, 2);
    expect(twoX.stepMs).toBe(oneX.stepMs);
    expect(oneX.steps).toBe(0);
    expect(twoX.steps).toBe(1);

    let accumulator = 0;
    let ticks = 0;
    for (let frame = 0; frame < 60; frame += 1) {
      const plan = planLogicSteps(accumulator, 1000 / 60, 50, 2);
      accumulator = plan.accumulatorMs;
      ticks += plan.steps;
    }
    // 1 秒 × 2× × 50Hz = 100 个逻辑帧（允许边界取整误差 ±1）。
    expect(ticks).toBeGreaterThanOrEqual(99);
    expect(ticks).toBeLessThanOrEqual(101);
  });

  it("长卡顿只补追到上限，避免雪崩", () => {
    const plan = planLogicSteps(0, 10_000, 60, 1);
    expect(plan.steps).toBe(MAX_STEPS_PER_FRAME);
  });

  it("补追步数随档位与倍速缩放", () => {
    const expectedAt1x: Record<number, number> = { 10: 1, 15: 1, 20: 1, 30: 1, 50: 2, 60: 2 };
    for (const [fpsText, expected] of Object.entries(expectedAt1x)) {
      const fps = Number(fpsText);
      expect(planLogicSteps(0, 10_000, fps, 1).steps).toBe(expected);
      expect(planLogicSteps(0, 10_000, fps, 2).steps).toBe(expected * 2);
    }
  });

  it("15Hz + 2× 等价于每秒 30 个逻辑帧", () => {
    let accumulator = 0;
    let ticks = 0;
    for (let frame = 0; frame < 60; frame += 1) {
      const plan = planLogicSteps(accumulator, 1000 / 60, 15, 2);
      accumulator = plan.accumulatorMs;
      ticks += plan.steps;
    }
    expect(ticks).toBeGreaterThanOrEqual(29);
    expect(ticks).toBeLessThanOrEqual(31);
  });

  it("重置累计后的小 delta 不会产生突发步进", () => {
    expect(planLogicSteps(0, 1000 / 60, 10, 1).steps).toBe(0);
    expect(planLogicSteps(0, 0, 10, 1).steps).toBe(0);
  });

  it("各档位 1× 下 1 秒真实时间约推进 1 秒虚拟时间", () => {
    for (const frameRate of [10, 15, 20, 30, 50, 60]) {
      let accumulator = 0;
      let steps = 0;
      let stepMs = 0;
      for (let frame = 0; frame < 60; frame += 1) {
        const plan = planLogicSteps(accumulator, 1000 / 60, frameRate, 1);
        accumulator = plan.accumulatorMs;
        steps += plan.steps;
        stepMs = plan.stepMs;
      }
      const virtualMs = steps * stepMs;
      expect(virtualMs).toBeGreaterThanOrEqual(1000 - stepMs);
      expect(virtualMs).toBeLessThanOrEqual(1000 + 1e-3);
    }
  });
});
