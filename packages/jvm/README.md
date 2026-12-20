# @gausszhou/j2me-jvm

J2ME 模拟器的 **JVM 内核**：class 文件解析、字节码解释器、对象堆、线程调度。

这一层**不认识任何 `java.*` 具体类**——装哪些类库由上层决定（见 `ClassLibrary`）。
它也不认识 JAR 和清单：类从哪里来由 `ProgramSource` 描述，JAR 只是其中一种实现。

## 能力

| 模块 | 内容 |
|---|---|
| 类文件 | 常量池（含 long/double 双槽）、字段/方法表、属性、异常表；版本校验；`Code` 属性解析与结构检查（指令边界、分支目标、`StackMap` 存在性） |
| 解释器 | J2ME 字节码全集（除 `invokedynamic`）：整数/长整型/浮点运算、数组（含 `multianewarray`）、对象、分支（含 `tableswitch` / `lookupswitch`）、`wide` / `goto_w`、旧式子程序 `jsr` / `jsr_w` / `ret` / `wide ret`（ADR-0058）、`monitorenter` / `monitorexit`、`ACC_SYNCHRONIZED` 方法级监视器；帧内批处理主循环缓存局部 pc/帧状态并复用方法 `DataView`（ADR-0041） |
| 数值 | `int` 32 位回绕；`long` 用 hi/lo 双槽（ADR-0007）；`float` 逐运算 `Math.fround`；`double` 用两个槽保存 IEEE-754 位模式（ADR-0008） |
| 对象堆 | 对象、数组、字符串三类实体；句柄是数字；字段以 `名字:描述符` 为键；数组支持协变与运行时类型检查 |
| 线程 | 解释器内显式调用栈 + 协作式调度：每线程有指令预算，`runSlice` 轮转执行；`sleep` / `join` / `yield` / `interrupt` / `Timer` 到期唤醒；监视器争用会让出时间片；所有时钟读取走 `Runtime.now()`（`setClock` 可注入，缺省 `Date.now`，ADR-0045） |
| 原生方法 | 类库用 `registerNative` 挂 TS 函数；原生里可以经 `Runtime.callVirtual` 回调 Java 方法（带嵌套返回边界，返回值不会丢）；时间相关原生通过 `runtime.now()` 读注入时钟 |
| 诊断 | `diagnostics` 事件流：线程死亡、被吞掉的异常、TimerTask 失败、资源缺失、忙等让出等「游戏莫名卡住」的线索，支持监听器与快照导出 |
| 工具 | `inflateRaw`（zlib 原始流解压）、`crc32`、`BinaryReader` |

## 快速使用

```ts
import { ClassFile, Interpreter, Runtime } from "@gausszhou/j2me-jvm";

const runtime = new Runtime([]);            // 空类库：一个裸 JVM
runtime.defineClass(ClassFile.parse(bytes));

const vm = new Interpreter(runtime);
// 参数是栈槽位的数字（对象用句柄），数组也要先在堆上分配
vm.invokeStatic("TestClass", "main", "()I");
```

运行真实程序通常把类库通过 `ClassLibrary` 注入；`@gausszhou/j2me-cldc`
负责提供 CLDC 1.1 类库：

```ts
import { createRuntime } from "@gausszhou/j2me-cldc";

const runtime = createRuntime();            // Runtime + cldc11 类库
```

## 目录

```
src/
├── ClassFile.ts      # class 文件解析、结构校验与访问器
├── Runtime.ts        # 对象堆、类注册、原生方法注册、静态字段、Timer 队列
├── Interpreter.ts    # 字节码执行、帧栈、异常分派、线程调度与监视器
├── Scheduler.ts      # 节拍计数辅助（线程调度已集中在 Interpreter）
├── ClassLibrary.ts   # 可插拔类库的接口
├── ProgramSource.ts  # 类查找接口（JAR / 目录 / 内存桩都能满足）
├── Diagnostics.ts    # 诊断事件
└── util/             # inflate / crc32 / BinaryReader
```

## 设计约束

依赖链是**严格单向**的，由 `test/layering.test.ts` 守卫：

```
j2me → midp → cldc → jvm
         └─▶ pal（零依赖，只定义接口）
```

具体到本包：

- `jvm` 的运行时依赖是**空**的；
- 源码里不许出现 `Jar` / `Suite` / `Manifest` 这些类型——类文件从哪来不是内核的事；
- 不许 import 任何类库包；`cldc` 向上层再导出内核公共接口，`midp` 通过 `cldc` 使用内核 API。

## 一个容易踩的实现约定

**返回值的归属**由「谁在等它」决定，不能靠「有没有调用者帧」推断。
原生方法里用 `Runtime.callVirtual` 回调 Java 方法时，被调方法返回到
`nestedBoundary` 这个帧深度，返回值进 `lastReturn`；否则会压进发起回调的
那层（一段宿主函数），既丢了返回值又污染操作数栈。

这个 bug 曾经让 `Hashtable` 用对象作键时哈希恒为 0、`equals` 恒为 false，
导致彩虹城堡2 按确认键后直接退出（见 ADR 与提交 `6097486`）。

## 开发

```bash
pnpm --filter @gausszhou/j2me-jvm typecheck
pnpm --filter @gausszhou/j2me-jvm build
pnpm vitest run packages/jvm
```

## 已知限制

- 不支持 `invokedynamic`（Java 7+ 字节码）；`jsr` / `jsr_w` / `ret` / `wide ret` 按 JVM 语义支持
  （ADR-0058），但不对未预验证字节码做类型校验；
- 监视器支持 `synchronized` 方法与 `monitorenter` / `monitorexit`，语义是「互斥 + 可重入」，
  没有等待队列（CLDC 没有 `Object.wait/notify`，交互式等待靠 `Thread.sleep` 轮询）；
- 没有垃圾回收：对象存活到运行时销毁，`System.gc()` 是空操作；
- `float` 每次运算后按 `Math.fround` 舍入，`double` 以两个槽位保存 IEEE-754 位模式；
  不保留 NaN payload / `-0.0` 的位级细节；`strictfp` 语义未特意处理；
- `long` 在槽位上按 hi/lo 双槽表示，内部算术用 JS `number`，超过 2⁵³ 的值会损失精度；
  进制解析与格式化（`Long.parseLong` / `toString` 等）用 BigInt 保证精确。

## 相关文档

- [ADR-0003](../../docs/adr/0003-explicit-stack-cooperative-scheduling.md)：协作调度与指令预算
- [ADR-0004](../../docs/adr/0004-trust-preverified-structural-check.md)：信任 preverified，只做结构校验
- [ADR-0007](../../docs/adr/0007-long-representation-hi-lo.md)：long/double 的双槽表示
- [ADR-0008](../../docs/adr/0008-float-double-representation.md)：float / double 的表示与运算语义
- [ADR-0012](../../docs/adr/0012-split-jvm-package.md)：内核与类库的拆分
- [ADR-0058](../../docs/adr/0058-support-jsr-ret.md)：旧式子程序 `jsr` / `ret` 的执行语义
