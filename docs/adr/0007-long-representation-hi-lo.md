# ADR-0007：`long` 用 hi/lo 双槽表示（修订 ADR-0006）

- 状态：已接受
- 日期：2026-12-11

## 背景

ADR-0006 计划用 `BigInt` 表示 `long`。实现 M2 时发现 JVM 的 `long` 在局部变量和
操作数栈上占两个 32 位槽位：`lload` / `lstore` / `dup2` / 方法参数布局都依赖这个
约定。若用单个 `BigInt` 值，局部变量索引会整体错位，已编译的 class 无法直接执行。

## 决策

- 操作数栈与局部变量都按 JVM 规范保留两个槽位：高 32 位在前、低 32 位在后（低 32 位在栈顶）。
- 算术、比较、移位在解释器里用 JS number 合成 64 位值；超出 `Number.MAX_SAFE_INTEGER`
  的 `lmul` / 超大常量会损失精度。
- 原生方法返回 `long` 时按高低位拆分入栈；`System.currentTimeMillis` 返回 `Date.now()`。
- `float` / `double` 仍按 ADR-0006 的计划，等 long 稳定后再补。

## 后果

- 真实 JAR 的 `currentTimeMillis` + `lsub` / `lcmp` / `l2i` 时序代码可以直接跑。
- 需要完整 64 位精度的场景（大整数、纳秒时间戳、哈希）后续可把 hi/lo 对替换为
  `BigInt`，但槽位约定不变。
- 测试 `long.test.ts` 覆盖常量、load/store、算术、比较、跨方法传参与原生返回值。
