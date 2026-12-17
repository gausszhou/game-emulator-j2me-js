# ADR-0033：GPU 叠加层语义、M3G 后端槽与宿主持有 canvas

- 状态：接受
- 日期：2026-12-18
- 关联：实现/修正 [ADR-0030](./0030-webgl-frame-presenter.md)、
  [ADR-0031](./0031-m3g-optional-webgl-backend.md)、
  [ADR-0032](./0032-default-canvas2d-presenter.md)

## 背景

ADR-0031 允许 WebGL 后端把 M3G 场景留在 GPU 纹理，CPU `Surface` 只保存
releaseTarget 之后的 2D 叠加层。但 `Graphics` 面向不透明显示目标，半透明绘制会把
alpha 固定写成 255，导致呈现器再乘一次叠加层 alpha 后变成不透明暗色；渲染器设置
切换也不会让已安装 M3G 的运行时换后端；WebGL 上下文已占用目标 canvas 后若 shader
初始化失败，回退 2D 无法复用同一 canvas；context lost 后共享上下文的 M3G 纹理与
FBO 已失效。

## 决策

1. **透明叠加层显式标记**：`Surface.overlay = true` 表示 CPU 像素是等待与 GPU 场景
   合成的直通 RGBA 叠加层。`Graphics` 在该模式下按 source-over 写入直通 RGBA
   （alpha 记录覆盖度，不做 255 强制），普通 Surface 语义不变。后端通过
   `RenderTarget.surface` 设置标记，并在回写、失效、转移 GPU 帧时同步清除/迁移；
   `GameCanvas.flushGraphics` 把目标 Surface 一并交给 `transferGpuFrame`。
2. **M3G 后端槽**：Web 宿主在启动时装一个稳定的 `M3gBackendSlot` 给 DisplayHost /
   RuntimeSession，渲染器设置切换时只替换槽内实现（Canvas2D 为 null），已启动
   的会话无需重建即可生效。
3. **context lost 安全回落**：呈现器丢失时丢弃缓存的 `gpuFrame`；M3G 后端监听共享
   上下文的 `webglcontextlost`，标记失败并清除所有叠加层标记，后续帧整帧走软件
   光栅器。
4. **canvas 由宿主持有**：`useEmulator` 在屏幕容器内自行创建/替换 canvas；
   `createFramePresenter` 在 WebGL 上下文已获取但构造失败时改用新 canvas 回落 2D，
   调用方按 `presenter.canvas` 重新挂载，避免在同一 canvas 上 `getContext("2d")`
   返回 null 而中断启动。OS 模式的离屏呈现器本来就使用 `presenter.canvas`。

## 后果

- 默认 Canvas2D 路径与软件 M3G 基线逐像素不变；WebGL 直接合成的半透明 2D HUD
  与软件路径语义一致。
- 渲染器设置切换会即时创建/释放 M3G GPU 后端，不再需要重启游戏。
- 直接模式新增一层宿主 canvas 管理（`screenHost` + `presenter.canvas`），
  以换取 WebGL 失败后的可靠 2D 回落；DOM 模板不再持有模拟器画布。
- 被否决：让 `Graphics` 感知具体 GPU 后端（破坏 DOM-free 与软件基线）；
  在渲染器切换时重启运行时（会丢失游戏进度）。
