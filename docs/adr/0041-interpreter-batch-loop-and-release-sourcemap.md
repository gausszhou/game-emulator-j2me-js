# ADR-0041：解释器批处理主循环与发布构建 sourcemap

- 状态：接受
- 日期：2026-12-18
- 关联：延续 [ADR-0003](./0003-explicit-stack-cooperative-scheduling.md)、
  [ADR-0004](./0004-trust-preverified-structural-check.md)、
  [ADR-0040](./0040-interpreter-hotpath-and-frame-budget.md)

## 背景

浏览器 Performance 采样显示，真实游戏一帧的栈基本是：

```text
Lcdui.render → invokeNested → runToDepth → executeOneGuarded → executeOne
```

其中 `executeOne` 自身约占 47%，`createFrame` 约占 9%。旧主循环每执行一条字节码都要
经历 `runToDepth/runSliceInner/step` → `executeOneGuarded`（try/catch）→ `executeOne`
的调用链，并从 `this.frames.at(-1)` 重新取帧、读写 `frame.pc`、读写
`this.instructionsExecuted` / `this.stepsSinceYield`；每次 Java 调用还在 `createFrame`
里新建 `DataView`。这些固定开销在解释器里每指令重复一次。

同时发布构建默认不输出 sourcemap，Performance 里只能看到 `core-jvm-xxxx.js:6:714`
这类压缩位置，无法把热点直接对应到源文件行号。

## 决策

1. **帧内批处理主循环**：用 `Interpreter.runBatch` 统一 `runToDepth` / `step` /
   `runSliceInner` 的执行循环。外层循环负责取当前帧、监视器重试、调度条件与换帧；
   内层带标签的 `dispatch` 循环把 `code/view/stack/locals/pc` 留在局部变量里连续执行，
   只在换帧、异常、invoke、return、监视器让出或调度边界退出并同步 `frame.pc`。
   `frame.pc` 仍保持「异常与栈追踪看到的触发指令」语义：`ensureInitialized` 在真正
   执行 `<clinit>` 前对齐调用帧 pc，`loadConstant`/`context` 接收当前 pc，
   `athrow`/`throwException` 显式传当前 pc。
2. **批次内计数**：`instructionsExecuted` 按批次在 `finally` 中累加；死循环步数在
   `runBatch` 内用局部变量计数，`noteYield` 递增 `yieldEpoch`，批次在 native 调用返回后
   看到 epoch 变化即清零步数。`runSlice` 仍只在 `sleepUntil !== 0` 时读钟，且所有能改写
   `sleepUntil` 的指令都通过退出 `dispatch` 回到外层检查。
3. **方法 `DataView` 缓存**：`Interpreter` 内以字节码 `Uint8Array` 为键用 `WeakMap`
   缓存只读 `DataView`，同一方法的帧共享。
4. **发布构建保留外部 sourcemap**：`apps/web/vite.config.ts` 设置 `build.sourcemap: true`，
   `vite build` / `vite build --mode pages` 产物包含 `.js.map` 与 `sourceMappingURL`，
   与站点一起部署。

## 后果

- 正面：`pnpm bench`（Node v24.24.0，单线程）相对优化前大致从
  整数循环 `≈7.2×10⁶ 轮/秒`、虚调用 `≈1.3×10⁶ 次/秒`、数组 `≈2.9×10⁶ 次/秒`
  提升到 `≈1.4×10⁷ 轮/秒`、`≈1.8×10⁶ 次/秒`、`≈8.0×10⁶ 次/秒`；
  `StringBuffer` 与异常路径也约有 10% 左右提升。浏览器 Performance 可直接映射回
  `packages/*/src` 与 `apps/web/src` 的原始函数行号。
- 代价：主循环内部需要遵守「局部 pc 只在边界写回」的约定，新增会嵌套执行 Java、
  触发异常或让出调度的指令时必须同步 pc 或显式传当前 pc；发布产物多出 `.map` 文件。
- 被否决：隐藏式 sourcemap（`hidden: true`）需要手动上传映射文件才能被 DevTools
  自动加载；用每指令递归/嵌套函数包装来共享单条指令逻辑会保留固定调用开销。
