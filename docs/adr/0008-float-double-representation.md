# ADR-0008：float / double 的槽位表示

- 状态：已接受
- 日期：2026-12-12
- 相关：ADR-0006（数值语义）、ADR-0007（long 的 hi/lo）

## 背景

M2 要补齐 CLDC 1.1 的浮点指令。JVM 规定 `float` / `double` 在局部变量和操作数栈上
分别占 1 / 2 个槽位；`long` 已经用 hi/lo 双槽表示（ADR-0007）。解释器不递归进 JS 栈，
方法参数与返回值都是槽位数组，因此浮点表示必须与现有调用约定兼容。

## 决策

1. **`float` 用单个 JS number 槽**，每次算术 / 类型转换后用 `Math.fround` 舍入到
   32 位精度。这样 `fload` / `fstore` / 方法参数与 `int` 一样只占一槽。
2. **`double` 用两个槽，内容是 IEEE-754 的 64 位位模式**（高 32 位先入栈，低 32 位在栈顶），
   与 `long` 的 hi/lo 布局一致。运算时用共享的 `DataView` 还原成 JS number，算完再写回位模式。
3. 常量：`ldc` 的 tag 4 解码为 float；`ldc2_w` 的 tag 6 直接把常量池里的 hi/lo 压栈。
4. 返回：`freturn` 弹一槽；`dreturn` 弹两槽，按 hi/lo 交还调用方。
   原生方法返回 `F` 时 `Math.fround`，返回 `D` 时拆成 hi/lo 压栈。
5. 转换语义：`f2i` / `d2i` 向零截断并按 int 范围饱和，NaN → 0；
   `f2l` / `d2l` 用 `Math.floor` 拆 hi/lo，超过 2⁵³ 的值损失精度（与 long 一致）。

## 后果

- 不改变调用约定，方法参数 / 返回值 / 局部变量索引与 JVM 一致；
- 每次 double 运算有 `DataView` 读写开销，比整数慢；首批目标 JAR 没有浮点常量，暂不优化；
- 不保留 NaN payload / -0 的位级细节，`dcmpl` / `dcmpg` 用 `Number.isNaN` 判断；
- 后续若出现浮点热点，可在帧上缓存 double 的 JS 值（旁路槽位），再单独立 ADR。
