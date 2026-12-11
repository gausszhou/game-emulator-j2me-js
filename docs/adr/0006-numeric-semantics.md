# 数值：int 32 位、long 用 BigInt、float 逐运算 fround

## Status

accepted

## 决策

- `int` / `short` / `byte` 统一用 JS number，但**每次写入与算术后 `| 0`**，保证 32 位回绕；
- `long` 用 `BigInt`，只在进入/离开 Java 帧时转换；
- `float` 用 JS number 表示，但**每次运算后 `Math.fround`**，模拟 32 位舍入；
  `double` 直接用 JS number；
- `char` 是 0–65535 的整数，`boolean` 是 0/1（不混用 `0` 与 `false` 做分派判断）；
- 常量池的 `Long` / `Double` 各占两个槽位（解析时注意 `k += 1`）。

## 理由

Java 的整数语义与 JS 的 number 不同（`int` 溢出回绕、除法向零截断、移位只取低 5 位），
必须显式模拟；`BigInt` 是最省事的 64 位方案，而 `long` 在游戏里出现频率低（时间戳、RMS、随机数），
性能可以接受。

`float` 的 32 位舍入只有几何/物理计算才会在意，`Math.fround` 在每次运算后调用即可对齐；
不引入 Wasm 或 Float32Array 中转，保持解释器简单。

首批三个目标样本的常量池里 **float/double 常量都是 0**，只有个位数 long 常量，
所以 `float` 的完整语义排在 M2 末尾（P1），整型与 long 先稳定。

> 实施备注：`long` 的最终表示见 [ADR-0007](./0007-long-representation-hi-lo.md)（hi/lo 双槽）。

## 后果

- 热路径上避免 `BigInt`（能拆成两个 int 的地方不要用 long）；M2 基准会单独测 long 运算；
- `Math.fround` 的调用成本要测；如果某个游戏真的吃浮点，再考虑专用快速路径；
- 测试必须覆盖：溢出回绕、除零、`NaN` / `-0.0`、`int ↔ long ↔ float` 转换、`char` 越界。
