import type { Interpreter } from "@gausszhou/j2me-midp";

/** 默认逻辑帧率：60Hz（保持既有默认行为）。 */
export const DEFAULT_LOGIC_FPS = 60;

/** 默认逻辑帧间隔：60Hz。倍速通过每秒执行更多逻辑帧实现，而不是缩短它。 */
export const FRAME_MS = 1000 / DEFAULT_LOGIC_FPS;

/** 单次 rAF 最多补追的基准逻辑帧数（60Hz 下；更高帧率按比例放宽）。 */
export const MAX_STEPS_PER_FRAME = 2;

/** 单次 rAF 计入的真实时间上限（毫秒），防止切后台/卡顿后追帧雪崩。 */
export const MAX_FRAME_DELTA_MS = 100;

/** 单个逻辑帧内连续推进 Java 线程的 CPU 时间预算（毫秒）。 */
export const FRAME_RUN_BUDGET_MS = 8;

/** 单个逻辑帧内最多连续切片的次数。 */
export const MAX_FRAME_SLICES = 32;

function elapsedNow(): number {
  const perf = (globalThis as { performance?: { now?: () => number } }).performance;
  return typeof perf?.now === "function" ? perf.now() : Date.now();
}

/** 逻辑帧率对应的单步虚拟时间（毫秒）。 */
export function logicFrameMs(frameRate: number): number {
  return 1000 / frameRate;
}

export interface LogicStepPlan {
  /** 每个逻辑帧推进的虚拟时间（毫秒）。 */
  readonly stepMs: number;
  /** 本拍应执行的逻辑帧数。 */
  readonly steps: number;
  /** 扣掉已执行逻辑帧后的时间余量（毫秒）。 */
  readonly accumulatorMs: number;
}

/**
 * 按真实经过时间规划本拍要执行的逻辑帧数。
 *
 * - 每步推进 `1000 / frameRate` 的虚拟时间；
 * - 倍速放大每秒逻辑帧数，不改变单步的虚拟时间；
 * - 单拍补追上限随帧率与倍速缩放，防止卡顿后一次补追过多。
 */
export function planLogicSteps(
  accumulatorMs: number,
  deltaMs: number,
  frameRate: number,
  speed: number,
): LogicStepPlan {
  const stepMs = logicFrameMs(frameRate);
  // 基准 60Hz 下最多补追 2 步（约 33ms），随逻辑帧率比例缩放，每档至少 1 步。
  const maxCatchUpSteps = Math.max(
    1,
    Math.ceil((MAX_STEPS_PER_FRAME * frameRate) / DEFAULT_LOGIC_FPS),
  );
  const maxSteps = maxCatchUpSteps * speed;
  const realDelta = Math.min(MAX_FRAME_DELTA_MS, Math.max(0, deltaMs));
  const next = Math.min(stepMs * maxSteps, Math.max(0, accumulatorMs) + realDelta * speed);
  // 加上极小容差，避免浮点除法把恰好满一步的累计值向下取整成少一步。
  const steps = Math.min(maxSteps, Math.floor((next + 1e-6) / stepMs));
  return {
    stepMs,
    steps,
    accumulatorMs: Math.max(0, next - steps * stepMs),
  };
}

/**
 * 在单帧 CPU 预算内连续切片推进解释器；线程睡着、忙等让出或超时即停。
 *
 * 直接模式与 OS 模式的 `RuntimeSession.step()` 共用这一份调度策略；
 * 倍速直接多执行逻辑帧，不放大单帧预算，避免一次卡住宿主。
 */
export function runFrameSlices(interpreter: Interpreter): void {
  const startedAt = elapsedNow();
  for (let slices = 0; slices < MAX_FRAME_SLICES; slices += 1) {
    const executed = interpreter.runSlice();
    if (executed === 0 || interpreter.lastSliceYielded) return;
    if (elapsedNow() - startedAt >= FRAME_RUN_BUDGET_MS) return;
  }
}
