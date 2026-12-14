import type { ClassFile } from "./ClassFile.ts";

/**
 * 类查找：内核只要求「能列出类名、按名取类」。
 * JAR、目录、内存桩都可以满足它。
 */
export interface ClassSource {
  names(): Iterable<string>;
  get(name: string): ClassFile;
}

/** 资源查找：内核只要求「能判断存在、按路径取字节」。 */
export interface ResourceSource {
  has(path: string): boolean;
  read(path: string): Uint8Array;
}

/**
 * 一个可装载的程序单元：类 + 资源。
 *
 * 这个接口存在的唯一目的是**切断 `jvm → j2me` 的反向依赖**：
 * 内核需要「把一套程序和它的资源装进来」，但不该知道 `Jar` / `Suite` / `Manifest`
 * 这些 J2ME 概念。`Suite` 在结构上满足本接口，因此调用点无需改动。
 *
 * 依赖方向由 `packages/jvm/test/layering.test.ts` 强制（扫 import 图）。
 */
export interface ProgramSource {
  readonly classes: ClassSource;
  readonly resources: ResourceSource;
}
