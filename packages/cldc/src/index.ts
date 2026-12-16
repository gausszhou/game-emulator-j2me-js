import { createBoxedClasses } from "./BoxedClasses.ts";
import { registerBoxedNatives } from "./BoxedNatives.ts";
import { createCoreClasses } from "./CoreClasses.ts";
import { registerCoreNatives, registerStringNatives } from "./CoreNatives.ts";
import { createExceptionClasses } from "./ExceptionClasses.ts";
import { registerExceptionNatives } from "./ExceptionNatives.ts";
import { createIoClasses } from "./IoClasses.ts";
import { registerIoNatives } from "./IoNatives.ts";
import { createPrintClasses } from "./PrintClasses.ts";
import { createRefClasses } from "./RefClasses.ts";
import { registerRefNatives } from "./RefNatives.ts";
import { registerPrintNatives } from "./PrintNatives.ts";
import { createTextClasses } from "./TextClasses.ts";
import { registerTextNatives } from "./TextNatives.ts";
import { createThreadClasses } from "./ThreadClasses.ts";
import { registerThreadNatives } from "./ThreadNatives.ts";
import { createUtilClasses } from "./UtilClasses.ts";
import { registerUtilNatives } from "./UtilNatives.ts";
import { Runtime, type ClassLibrary } from "@gausszhou/j2me-jvm";

/**
 * CLDC 类库向上层（MIDP）提供 JVM 内核的公共接口。
 *
 * 依赖链固定为 `j2me → midp → cldc → jvm`：MIDP 不直接依赖 jvm 包，
 * 需要 `Runtime` / `ClassFile` / `JavaException` 等类型时统一从 CLDC 取。
 */
export * from "@gausszhou/j2me-jvm";

/**
 * CLDC 1.1 的 `java.*` 类库实现。
 *
 * 这里把原先散在 `Runtime` 构造函数里的 8 组类 + 9 组原生方法收敛成**一个**
 * 可注入对象。收益是立刻可见的：
 *   - 解释器侧只剩一处「CLDC 存在」的痕迹（`Runtime` 的默认参数），
 *     拆分 `jvm` 包时只需要把这处默认值搬到门面；
 *   - 测试可以 `new Runtime([])` 拿到一个**裸 JVM**，
 *     验证字节码执行不依赖任何 `java.*` 具体类。
 *
 * 动机见 ADR-0012 / ADR-0013。
 */
export const cldc11: ClassLibrary = {
  name: "cldc11",
  classes: () => [
    ...createCoreClasses(),
    ...createExceptionClasses(),
    ...createIoClasses(),
    ...createUtilClasses(),
    ...createThreadClasses(),
    ...createBoxedClasses(),
    ...createPrintClasses(),
    ...createTextClasses(),
    ...createRefClasses(),
  ],
  install: (runtime) => {
    registerCoreNatives(runtime);
    registerStringNatives(runtime);
    registerExceptionNatives(runtime);
    registerIoNatives(runtime);
    registerUtilNatives(runtime);
    registerThreadNatives(runtime);
    registerBoxedNatives(runtime);
    registerPrintNatives(runtime);
    registerTextNatives(runtime);
    registerRefNatives(runtime);
  },
};

/**
 * 装好 CLDC 1.1 的 Runtime。
 *
 * 这是「Runtime + cldc11」的组合，属于类库侧的便利构造。
 * 放在这里而不是 `jvm` 里，是为了让内核保持不认识任何类库——
 * 若放到 jvm，它就要 import `cldc11`，S1 的注入接缝会失效。
 */
export function createRuntime(): Runtime {
  return new Runtime([cldc11]);
}
