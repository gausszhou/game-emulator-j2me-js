import type { ClassFile } from "./ClassFile.ts";
import type { Runtime } from "./Runtime.ts";

/**
 * 一个可插拔的 Java 类库。
 *
 * JVM 核心层**不应该认识** `java.*` 的具体类：装配哪些类库由上层决定。
 * 这样同一套解释器可以：
 *   - 装完整 CLDC 跑真实 MIDlet；
 *   - 只装最小桩类跑字节码单测（`new Runtime([])`）；
 *   - 将来换 MIDP 3.0 或别的类库而不动解释器。
 *
 * 拆分动机见 ADR-0012 / ADR-0013。
 */
export interface ClassLibrary {
  /** 库名，仅用于诊断与测试断言。 */
  readonly name: string;
  /** 该库提供的类定义（只反映「有哪些类」，不产生副作用）。 */
  classes(): readonly ClassFile[];
  /** 把原生方法注册进 runtime。 */
  install(runtime: Runtime): void;
}
