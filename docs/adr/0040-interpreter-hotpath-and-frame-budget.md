# ADR-0040：解释器热路径缓存与宿主帧内多切片

- 状态：接受
- 日期：2026-12-18
- 关联：延续 [ADR-0003](./0003-explicit-stack-cooperative-scheduling.md)、
  [ADR-0004](./0004-trust-preverified-structural-check.md)、
  [ADR-0038](./0038-rendering-pipeline-optimizations.md)

## 背景

《狂野飙车 3》《狂野飙车 4》等真实套件把主循环放在 Java 线程里，逐帧通过
`repaint + serviceRepaints`（或 `GameCanvas.getGraphics/flushGraphics`）驱动，
并在 `paint` 或主循环里大量读写实例字段、调用 2D 图形 API。浏览器宿主分析显示：

1. `Interpreter.runSliceInner` 在每条字节码后都执行
   `if (thread.sleepUntil > Date.now()) break;`。绝大多数线程 `sleepUntil` 为 0，
   却仍然逐条指令读一次系统时钟；在时钟调用走慢路径的环境里（测试容器/部分
   浏览器）单次 `Date.now()` 约 1µs，10k 指令预算几乎全耗在时钟上，实际游戏线程
   只拿到很少的字节码，加载与帧率都被拖垮。
2. `resolveField` / `resolveMethodRef` 每次都从常量池解析引用，`fieldDeclaringClass`
   每次沿父接口/父类递归查找并创建 `Set`；`invoke*` 每次重新查方法表。
   《狂野飙车 4》比赛画面中 `resolveField` 单独占约 23% CPU、字段/方法解析合计
   约三成，解释器主线程跑满导致帧率抖动。
3. Web 直接模式与 Symbian 会话每拍只调用一次 `runSlice()`，使用默认
   10,000 条字节码预算。对 Java 主循环游戏，60Hz 下上限仅 600k 字节码/秒，
   一帧绘制跨越多个 rAF，加载界面与复杂赛道明显比真机慢。

## 决策

1. **只在真正睡眠时看钟**：`runSliceInner` 仅当 `thread.sleepUntil !== 0` 时调用
   `Date.now()`；到期唤醒时把 `sleepUntil` 清零，避免已醒线程继续看钟。
   `isRunnable` 同样只对有睡眠结束时间的线程比较时钟并清理到期值。
2. **常量池解析缓存**：按 `ClassFile` + 常量池下标缓存字段引用（声明类、静态槽位键、
   实例槽位键）与方法引用（类文件、参数槽数、静态/特殊调用目标）；按接收者实际类
   缓存虚方法查找结果（类定义后不会变化，不缓存未命中的结果）。缓存只存在于
   `Interpreter` 实例内，不改变 JVM 语义或对外 API；字段继承解析、静态初始化与
   类缺失错误仍沿用原路径。`Runtime.normalize` 对已使用 `/` 分隔的内部类名
   跳过正则替换，只在宿主/清单传入点分名时转换。
3. **宿主帧内多切片**：Web 直接模式与 `RuntimeSession.step()` 在单个 rAF/拍内
   连续调用 `runSlice()`，直到累计 CPU 时间达到 8ms、连续 32 个切片、线程不可运行，
   或本次切片因 `serviceRepaints` 忙等让出上限提前返回（`Interpreter.lastSliceYielded`）。
   单切片仍保持原默认预算，避免单次长切片卡住宿主；`noteYield` 的忙等让出语义不变。

## 后果

- 正面：解释器热路径不再逐指令读钟，真实游戏线程能获得更多有效字节码；
  字段/方法访问不再重复解析常量池与遍历继承链；《狂野飙车 4》比赛画面主线程由
  接近满载降到约一半占用，稳定在游戏自带的 30 FPS 目标；《狂野飙车 3》加载与
  20 FPS 主循环稳定；OS 模式共享同一套调度器改进。
- 代价：字段/方法解析缓存假设套件类在程序开始执行前全部定义（`loadProgram`
  已满足）；测试中若在执行后动态追加同名继承类会影响已缓存结果，当前内核没有
  运行时类加载入口。每拍允许多次切片后，单拍实际执行字节码数不再固定为 10k，
  测试里直接调用 `Interpreter.runSlice(budget)` 仍保持确定性。
- 被否决：直接调大默认字节码预算（无法适配不同解释器速度，忙等线程会单拍阻塞
  数十毫秒）；按游戏名/套件名特判（违反通用性守卫）；在原生
  `System.currentTimeMillis` 里缓存时间（会改变计时语义）。
