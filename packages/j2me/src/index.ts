export * from "./DeviceProfile.ts";
/**
 * `@gausszhou/j2me` 的公共出口。
 *
 * 只导出宿主与 MIDP 层需要的类型；内部实现细节不对外暴露。
 * 本包不依赖任何 DOM API，可在 Node 中直接使用。
 */
export { Jar, ZipFormatError } from "./Jar.ts";
export { ClassPath, ClassNotFoundException } from "./ClassPath.ts";
export type { ZipEntryInfo } from "./Jar.ts";

/* 平台主链 j2me → midp → cldc → jvm：本包只直接依赖 MIDP，
 * 下层公开符号（含 PAL 与 JVM 内核接口）随 MIDP 的透传统一导出。 */
export { Attributes } from "./manifest/Attributes.ts";
export { Suite } from "./midlet/Suite.ts";
export type { MidletInfo } from "./midlet/Suite.ts";
export {
  DEFAULT_LOGIC_FPS,
  FRAME_MS,
  FRAME_RUN_BUDGET_MS,
  MAX_FRAME_DELTA_MS,
  MAX_FRAME_SLICES,
  MAX_STEPS_PER_FRAME,
  logicFrameMs,
  planLogicSteps,
  runFrameSlices,
  type LogicStepPlan,
} from "./framePacing.ts";

/* MIDP 类库透传：`j2me` 是平台的单一入口，宿主只依赖它。 */
export * from "@gausszhou/j2me-midp";
