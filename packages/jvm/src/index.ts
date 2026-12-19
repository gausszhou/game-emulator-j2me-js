/**
 * `@gausszhou/j2me-jvm` 的公共出口。
 *
 * 这一层只提供「执行 Java 字节码」的能力：类文件解析、字节码解释、
 * 对象堆与静态区、异常、线程调度。
 *
 * **它不认识任何 `java.*` 具体类，也不认识 JAR/清单。**
 * 装哪些类库由上层通过 `ClassLibrary` 注入，装什么程序由 `ProgramSource` 提供。
 * 依赖方向由 `test/layering.test.ts` 强制。
 */
export {
  ClassFile,
  ClassFormatError,
  ConstantPool,
  UnsupportedClassVersionError,
} from "./ClassFile.ts";
export type {
  ClassFileData,
  CodeInfo,
  ConstantEntry,
  ExceptionHandler,
  FieldInfo,
  MethodInfo,
} from "./ClassFile.ts";

export { JavaException, NativeWaitSignal, Runtime } from "./Runtime.ts";
export type { NativeWaitOperation } from "./Runtime.ts";
export type { HeapArray, HeapObject, HeapString } from "./Runtime.ts";

export { Interpreter, INSTRUCTION_BUDGET } from "./Interpreter.ts";
export { Scheduler } from "./Scheduler.ts";

export type { ClassLibrary } from "./ClassLibrary.ts";
export type { ClassSource, ProgramSource, ResourceSource } from "./ProgramSource.ts";

export * as diagnostics from "./Diagnostics.ts";
export type { DiagEvent, DiagLevel } from "./Diagnostics.ts";

export { inflateRaw, InflateError } from "./util/inflate.ts";
export { crc32 } from "./util/crc32.ts";
export { BinaryReader } from "./util/BinaryReader.ts";
