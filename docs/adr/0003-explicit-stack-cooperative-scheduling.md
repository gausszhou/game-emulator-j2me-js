# 线程模型：显式调用栈 + 协作调度

## Status

accepted

## 决策

- 解释器自己维护 **显式调用栈**：每个 Java 帧是 `{ method, pc, locals, stack }`，
  Java 方法调用不递归进 JS 调用栈；
- Java 线程是调度器里的任务，切换点固定在：
  - 每执行 N 条字节码（单帧指令预算）；
  - 阻塞调用（`Thread.sleep`、`wait`、`join`、`serviceRepaints`）；
  - 系统事件（按键、paint、`callSerially`）；
- **系统事件线程**独立于 App 线程：输入分发、`paint`、`CommandListener`、`Display.callSerially` 在它上面跑；
- `synchronized` 与 `wait` / `notify` 实现为协作式监视器（owner + 等待队列），不依赖 JS 的 Atomics；
- 原生方法一律是叶子调用：不允许原生方法直接回调 Java；需要回调时投递事件，由调度器在下一拍分发。

## 理由

真机上的 Java 线程本来就是协作式抢占，J2ME 游戏的主循环普遍是
`while (true) { update(); draw(); Thread.sleep(33); }`，不需要真并行。

用 JS 递归实现方法调用会带来两个问题：一是深递归直接撞 JS 栈上限，
二是线程切换必须靠 generator/async 传染整条调用链，原生方法和解释器都会被污染。
显式调用栈把这两个问题都关在解释器里。

## 后果

- 解释器的每拍都要能「停下来保存现场」，热路径设计要为此让路（帧对象从池里复用）；
- 原生方法实现要克制：只做本帧内能完成的事；
- 测试可以是确定性的：同样的输入与预算，执行顺序固定；
- JS 的异常不能穿透 Java 帧：解释器负责把宿主异常翻译成 Java 的 `Throwable`。
