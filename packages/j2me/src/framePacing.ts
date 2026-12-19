import type { Interpreter } from "@gausszhou/j2me-midp";

/** 基准逻辑帧间隔：60Hz。倍速通过每秒执行更多逻辑帧实现，而不是缩短它。 */
export const FRAME_MS = 1000 / 60;

/** 单次 rAF 最多补追的基准逻辑帧数（实际上限再乘以倍速）。 */
export const MAX_STEPS_PER_FRAME = 2;

/** 单个逻辑帧内连续推进 Java 线程的 CPU 时间预算（毫秒）。 */
export const FRAME_RUN_BUDGET_MS = 8;

/** 单个逻辑帧内最多连续切片的次数。 */
export const MAX_FRAME_SLICES = 32;

function elapsedNow(): number {
  const perf = (globalThis as { performance?: { now?: () => number } }).performance;
  return typeof perf?.now === "function" ? perf.now() : Date.now();
}

/**
 * 在单帧 CPU 预算内连续切片推进解释器；线程睡着、忙等让出或超时即停。
 *
 * 直接模式与 OS 模式的 `RuntimeSession.step()` 共用这一份调度策略；
 * 2× 速度直接多执行逻辑帧，不放大单帧预算，避免一次卡住宿主。
 */
export function runFrameSlices(interpreter: Interpreter): void {
  const startedAt = elapsedNow();
  for (let slices = 0; slices < MAX_FRAME_SLICES; slices += 1) {
    const executed = interpreter.runSlice();
    if (executed === 0 || interpreter.lastSliceYielded) return;
    if (elapsedNow() - startedAt >= FRAME_RUN_BUDGET_MS) return;
  }
}
