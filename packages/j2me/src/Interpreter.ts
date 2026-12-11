import type { Runtime } from "./Runtime.ts";

/**
 * 单帧字节码预算：调度器每拍最多让解释器执行这么多条字节码。
 * 预算耗尽即挂起当前线程、让出给宿主或其他线程（ADR-0003 / ADR-0004）。
 */
export const INSTRUCTION_BUDGET = 10_000;

/**
 * 字节码解释器。
 *
 * M0 只有骨架：执行入口与预算常量。M1.3 起在这里实现指令分派、栈帧与异常展开；
 * 显式调用栈与协作调度在 M2 落地（ADR-0003）。
 */
export class Interpreter {
  readonly runtime: Runtime;

  constructor(runtime: Runtime) {
    this.runtime = runtime;
  }

  /** 执行一拍，返回实际消耗的指令数。M0 恒为 0。 */
  step(_budget: number = INSTRUCTION_BUDGET): number {
    return 0;
  }
}
