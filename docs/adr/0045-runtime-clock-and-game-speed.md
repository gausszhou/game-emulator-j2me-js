# ADR-0045：运行时注入时钟与游戏倍速

- 状态：接受
- 日期：2026-12-19
- 修订：固定 1/60 秒逻辑步长与「仅 1×/2×」的假设由 [ADR-0046](./0046-logic-frame-rate-tiers.md) 扩展为可切换逻辑帧率档位，倍速语义不变。
- 关联：修订 [ADR-0040](./0040-interpreter-hotpath-and-frame-budget.md) 的「每 rAF 一次多切片」节奏、
  延续 [ADR-0003](./0003-explicit-stack-cooperative-scheduling.md) 与
  [ADR-0015](./0015-symbian-shell-and-ams.md)

## 背景

设置面板需要提供游戏速度 1×（默认）/ 2× 切换，且直接模式与 OS 模式都要生效。
审查发现旧实现有三个问题：

1. `Interpreter`、`System.currentTimeMillis` 以及 MIDP 的 Alert 超时、媒体计时仍直接读
   `Date.now()`，绕过了 `Runtime.setClock`，宿主无法统一控制游戏时间。
2. 既有 `Runtime` 时钟仅被 `Timer` / `Date` 等少数路径使用；解释器睡眠检查与 Java
   时间 API 不共享同一时间源，无法只靠一套虚拟时钟实现倍速。
3. 直接模式与 `RuntimeSession.step()` 各自复制 8ms/32 切片的帧预算循环；若倍速直接放大
   单帧 CPU 预算，会让一次 rAF 长时间占用主线程，也放大两种模式的策略差异。

## 决策

1. **所有 Java 时间观察统一读 `Runtime.now()`**：`Interpreter` 的
   `Thread.sleep` / 监视器重试 / 调度器与 `dueTimerTasks`、`System.currentTimeMillis`、
   LCDUI Alert 超时、MMAPI 播放计时均改用 `runtime.now()`；缺省时钟仍为 `Date.now`，
   测试可继续用 `setClock` 冻结时间（`Timer` / `Date` 原有路径不变）。
2. **宿主显式推进虚拟时钟**：新增 `VirtualClock`，初值为 `Date.now()`，只在宿主每个逻辑帧
   调用 `advance(1000 / 60)`，不按真实时间自动流动。`Thread.sleep`、定时器、时间 API
   因此与逻辑帧同步推进。
3. **倍速等于更多逻辑帧**：宿主用真实帧 delta × 倍速累积，每满 `FRAME_MS` 推进一个逻辑帧并
   推进虚拟时钟；每 rAF 最多补追 `MAX_STEPS_PER_FRAME × 倍速` 帧。直接模式与 OS 模式共用
   这一节奏；每个逻辑帧内的解释器切片统一调用 `@gausszhou/j2me` 的 `runFrameSlices`
   （8ms CPU 预算、最多 32 次切片，ADR-0040 的常量不变）。倍速不放大单帧预算。
4. **设置持久化最小化**：游戏速度仅提供 1× / 2× 两档，默认 1×，写入
   `localStorage` 的 `j2me:game-speed`；不新增 URL 查询参数入口。

## 后果

- 正面：睡眠节流与时间驱动的游戏在两个模式下都按倍速推进；单帧 CPU 占用有上界；
  直接模式与 OS 模式的帧调度策略与常量只有一份实现；新增时间源必须经过 `Runtime.now()`，
  测试可完整控制时间。
- 代价：游戏逻辑帧率与渲染解耦后，高刷新率屏幕不再让 1× 游戏逻辑超过 60Hz × 倍速；
  暂停期间虚拟时钟不前进（暂停前已开始的睡眠/定时器恢复后继续计时）；
  原生代码若绕过 `Runtime.now()` 读 `Date.now()` 将不参与倍速。
- 被否决：直接放大单帧 CPU 预算（忙等或重计算会卡住宿主，且时间驱动游戏不受益）；
  用 `setTimeout` 在 rAF 之间额外唤醒（增加宿主调度复杂度与抖动）；
  为倍速增加 URL 参数（规格未要求，扩大入口面）。
