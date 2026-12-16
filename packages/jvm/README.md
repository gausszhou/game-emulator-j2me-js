# @gausszhou/j2me-jvm

J2ME 模拟器的 **JVM 内核**：class 文件解析、字节码解释器、对象堆、线程调度。

这一层**不认识任何 `java.*` 具体类**——装哪些类库由上层决定（见 `ClassLibrary`）。
它也不认识 JAR 和清单：类从哪里来由 `ProgramSource` 描述，JAR 只是其中一种实现。

## 能力

| 模块 | 内容 |
|---|---|
| 类文件 | 常量池（含 long/double 双槽）、字段/方法表、属性、异常表；版本校验；`Code` 属性解析 |
| 解释器 | 195 个操作码：整数/长整型/浮点运算、数组、对象、分支（含 `tableswitch` / `lookupswitch`）、监视器（`monitorenter` / `monitorexit`）、`wide` 与 `goto_w`；`invokedynamic` 与 `jsr/ret` 不支持（J2ME 用不到） |
| 对象堆 | 对象、数组、字符串三类实体；句柄是数字；字段以 `名字:描述符` 为键 |
| 线程 | 协作式调度：每线程有指令预算，`runSlice` 轮转执行；`sleep` / `join` / `yield` / `Timer` 到期唤醒 |
| 原生方法 | 类库用 `registerNative` 挂 TS 函数；原生里可以经 `Runtime.callVirtual` 回调 Java 方法（带嵌套返回边界，返回值不会丢） |
| 诊断 | `diagnostics` 事件流：线程死亡、被吞掉的异常、TimerTask 失败等「游戏莫名卡住」的线索 |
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

要能跑真实程序，需要注入类库（这正是 `@gausszhou/j2me-cldc` 做的事）：

```ts
import { createRuntime } from "@gausszhou/j2me-cldc";

const runtime = createRuntime();            // Runtime + cldc11 类库
```

## 目录

```
src/
├── ClassFile.ts      # class 文件解析与访问器
├── Runtime.ts        # 对象堆、类注册、原生方法注册、静态字段、Timer 队列
├── Interpreter.ts    # 字节码执行、帧栈、异常分派、线程调度入口
├── Scheduler.ts      # 协作调度：时间片、阻塞与唤醒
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

- 不支持 `invokedynamic`（Java 7+ 字节码）、`jsr/ret`（老式子程序）；
- `ACC_SYNCHRONIZED` 方法级隐式加锁未实现：只有 `synchronized` 代码块会走
  `monitorenter`/`monitorexit`，声明为 `synchronized` 的方法等价于未加锁；
- 监视器只有「互斥 + 可重入」，没有等待队列（CLDC 没有 `Object.wait/notify`，
  交互式等待靠 `Thread.sleep` 轮询）；
- 没有垃圾回收：对象存活到运行时销毁，`System.gc()` 是空操作；
- 浮点遵循 JS 的 IEEE-754 双精度，`strictfp` 语义未特意处理。

## 相关文档

- [ADR-0003](../../docs/adr/0003-explicit-stack-cooperative-scheduling.md)：协作调度与指令预算
- [ADR-0007](../../docs/adr/0007-long-representation-hi-lo.md)：long/double 的双槽表示
- [ADR-0012](../../docs/adr/0012-split-jvm-package.md)：内核与类库的拆分
