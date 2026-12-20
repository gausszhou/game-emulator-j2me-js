# 校验与安全：信任 preverified，只做结构校验

> **网络边界由 [ADR-0048](./0048-network-transport-and-authorization.md) 修订（2026-12-19）**：
> JAR 仍视为不可信输入；联网改为默认关闭、经宿主 `HostServices.network` 显式注入并
> 按 MIDlet 套件授权的可选能力，其余校验与安全边界不变。
>
> **`jsr` / `ret` 边界由 [ADR-0058](./0058-support-jsr-ret.md) 修订（2026-12-20）**：
> 解释器支持旧式子程序，不再在遇到 `jsr` / `ret` 时拒绝；其余校验与安全边界不变。

## Status

accepted

## 决策

- **不做字节码类型校验**：J2ME 的 class 文件是 preverify 产物，
  `Code` 属性里带 `StackMap`、`jsr` / `ret` 已被内联；我们只做结构校验：
  - 常量池索引在范围内、标签合法；
  - 指令边界与分支目标落在方法内；
  - `max_stack` / `max_locals` 合法、`this_class` 的父类存在。
- `StackMap` / `StackMapTable` / `LineNumberTable` / `LocalVariableTable` 只跳过、不解析；
- **不支持 `jsr` / `ret` / `wide ret`**，遇到以可读错误拒绝（预验证产物本来就没有）；
- JAR 视为不可信输入：
  - 不解压到文件系统、不访问网络、不 `eval` / `new Function`；
  - 每个调度拍有指令预算，死循环只会让出，不会卡死宿主；
  - `Connector.open` 立即抛 `IOException`（首批目标的 `10.0.0.172:80` 网关早已失效）。

## 理由

preverify 已经保证类型安全，运行时再验一遍既慢又不改变结论；
而真正的风险不在类型混淆，在**不可信的输入与失控的执行**（恶意 JAR、死循环、超大分配、网络访问）。
把校验预算花在结构完整性上，把安全预算花在边界（只读、无网络、有预算）上，性价比更高。

首批三个样本（45.3 / 48.0）逐方法扫描过：`Code` 全带 `StackMap`，没有 `jsr` / `ret`，
说明这条假设在真实游戏上成立。

## 后果

- 遇到未 preverify 的 JAR（例如手写 javac 产物）可能能加载但行为未定义；
  这是文档里写明的限制，不试图自动识别；
- 结构校验发现不了「类型错误导致解释器越界」，所以解释器每个读写都要自己做边界检查；
- 单帧预算成为验收项：测试里必须有「死循环 MIDlet 能被挂起」的用例。
