export * from "./DeviceProfile.ts";
export { cldc11, createRuntime } from "@gausszhou/j2me-cldc";
/**
 * `@gausszhou/j2me` 的公共出口。
 *
 * 只导出宿主与 MIDP 层需要的类型；内部实现细节不对外暴露。
 * 本包不依赖任何 DOM API，可在 Node 中直接使用。
 */
export { Jar, ZipFormatError } from "./Jar.ts";
export { ClassPath, ClassNotFoundException } from "./ClassPath.ts";
export type { ZipEntryInfo } from "./Jar.ts";

/* 内核符号从这里透传，保持 `@gausszhou/j2me` 的单入点不变。 */
export * from "@gausszhou/j2me-jvm";

export { Attributes } from "./manifest/Attributes.ts";
export { Suite } from "./midlet/Suite.ts";
export type { MidletInfo } from "./midlet/Suite.ts";

/* PAL 接口透传：宿主实现这些接口即可跑在浏览器或 Node。 */
export * from "@gausszhou/j2me-pal";
/* PersistedStore 同时被 pal 与 midp 透传，显式取 pal 的定义消歧义。 */
export type { PersistedStore } from "@gausszhou/j2me-pal";

/* MIDP 类库透传：`j2me` 是平台的单一入口，宿主只依赖它。 */
export * from "@gausszhou/j2me-midp";
