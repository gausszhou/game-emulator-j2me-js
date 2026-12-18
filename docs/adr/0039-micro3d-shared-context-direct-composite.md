# ADR-0039：Micro3D 共享 WebGL2 上下文直接合成与按需回写

- 状态：接受
- 日期：2026-12-18
- 关联：延续 [ADR-0017](./0017-m3g-renderer.md)、[ADR-0037](./0037-micro3d-gles2-webgl2-backend.md)，
  参照 [ADR-0033](./0033-gpu-overlay-and-host-owned-canvas.md) 的透明叠加层与热切换槽，
  落地 [ADR-0038](./0038-rendering-pipeline-optimizations.md) §5 留待的 Micro3D 回读链路重构

## 背景

ADR-0037 为 Micro3D 增加了可选的 WebGL2（GLES2）光栅化后端，但该后端始终使用自己
创建的隐藏 WebGL2 canvas/上下文：每次 `drawFigure` / `drawCommandList` /
`renderPrimitives` 提交都要把目标 Surface 像素作为背景上传、绘制图元，然后
`readPixels` 整帧回写到 `target.pixels`。之后帧呈现器再把这块像素上传给可见 canvas
（WebGL 呈现器还要再整帧上传纹理一次）。

M3G 已在 ADR-0033 中与呈现器共享 WebGL2 上下文：场景留在 FBO 纹理里，CPU Surface
只保存透明 2D 叠加层，由呈现器 shader 直接采样合成。Micro3D 仍停留在每帧回读路径。

Micro3D 与 M3G 的调用形态不同：`Graphics3D` 是立即可绘制 API，一次 `paint()` 中可能
连续多次 `drawFigure` / `drawCommandList`，每次调用按语义在**当前已有画面**上继续绘制，
并各自从新深度缓冲开始；其间还可能穿插 `Graphics` 的 2D 绘制。

## 决策

### 1. 核心暴露可叠加目标，保持 DOM-free

- `packages/midp/src/m3d/backend.ts` 的 `M3dBackendTarget` 增加可选
  `surface?: M3dBackendSurface`（`overlay` / `overlayDirty`），由 `Surface` 提供；
- `Surface` 增加 `overlayDirty`：`Graphics` 在 `overlay` 模式下做 CPU 2D 绘制时置真，
  表示像素缓冲中保存了尚未合入 GPU 底图的透明叠加层；
- `M3dRenderBackend` 增加可选的 `releaseGpuFrame` / `transferGpuFrame` /
  `invalidateGpuFrame`：软件回退前把直接合成的旧帧按需回写，GameCanvas flush 时迁移
  GPU 帧关联；后端没有实现时核心行为不变。

### 2. Web 宿主以槽同步 Micro3D 后端

- 新增 `WebM3dBackendSlot` / `createM3dBackendSlot` / `syncM3dBackend`：
  - 呈现器是 WebGL2 时，Micro3D 后端共享 `presenter.webgl2Context`；
  - 呈现器是 Canvas2D / WebGL1 时，仍使用独立隐藏 WebGL2 上下文 + `readPixels` 回读
    （保持既有无 WebGL 呈现器也能用 Micro3D GPU 加速的行为）；
  - 渲染器设置变化、OS 模式切换呈现器时重建槽内实现；`?m3d=software` 仍关闭 GPU 后端；
- 共享上下文模式下后端不再改写呈现器 canvas 尺寸，也不在 `dispose` 时丢失共享上下文。

### 3. 直接合成：持久 FBO + 透明 2D 叠加层

共享 WebGL2 上下文且目标是普通 `Surface` 时：

1. 每个目标像素缓冲对应一个持久 FBO 纹理（尺寸变化时重建）；
2. **首帧**：上传现有 `Surface.pixels` 为背景并绘制，再清深度、绘制本帧图元；
3. **后续帧**：GPU 底图留在 FBO 中；
   - 若 `overlayDirty` 表明 CPU 2D 在上一帧后写过叠加层，先以 source-over 把
     `Surface.pixels` 作为透明叠加层合入 FBO 底图（`SRC_ALPHA` /
     `ONE_MINUS_SRC_ALPHA`，alpha 通道用 `ONE` / `ONE_MINUS_SRC_ALPHA` 保持不透明）；
   - 重置深度缓冲后把本帧图元继续画在 FBO 上；
4. 帧末不 `readPixels`，把 CPU `Surface.pixels` 清零并置 `overlay = true`，
   由呈现器以既有 `GpuTextureFrame` 通道把 FBO 纹理作为底图、CPU 像素作为叠加层合成；
5. Micro3D 的 GL 投影把屏幕顶行写到 framebuffer 末行，与呈现器默认纹理行方向相反：
   `GpuTextureFrame` 增加 `flipY`，合成 shader 用 `uFlipBaseY` 翻转 base 的 V 坐标。

### 4. 非热路径的按需回写

- 后端返回 false / 抛错走软件光栅器前，核心调用 `releaseGpuFrame(pixels)`：把 FBO 底图
  按呈现器同一公式与 CPU 叠加层合成回 `Surface.pixels`、清除 `overlay` 并释放 FBO；
- 渲染器切换或 `dispose` 时同样回写，避免切回 Canvas2D 后画面空白；
- `GameCanvas.flushGraphics` 在源 Surface 处于直接合成 overlay 时跳过隐藏 Canvas2D
  整块复制，并在拷贝像素后调用 `transferGpuFrame` 迁移纹理关联到显示 Surface；
- `getCompositedFrame` 仅在共享 WebGL2 上下文且存在活动 FBO 时返回纹理；
  独立上下文/非 Surface 目标继续走原 `readPixels` 回读路径。

## 后果

- 正面：
  - 共享 WebGL2 呈现器时，Micro3D 热路径不再每帧 `getImageData`/`readPixels` 回读整帧；
  - 2D HUD 叠加保持与 M3G 一致的直通 alpha 合成语义；
  - 2D/WebGL1 渲染器与 Node 测试仍保持原回读基线，软件光栅器继续作为精确基线；
  - `GameCanvas.flushGraphics` 也能保留 Micro3D 直接合成纹理，不退回空像素。
- 代价：
  - 每个直接合成目标多一块 FBO 纹理与深度 renderbuffer，并要维护 `overlayDirty`
    与失效/迁移/回写路径；
  - 直接合成 shader 的 `flipY` 约定与 FBO 行方向绑定，修改投影或呈现器纹理约定需同步
    测试；
  - `releaseGpuFrame` / 渲染器切换回写会触发一次同步 `readPixels`（不在逐帧热路径）；
  - GPU 路径与软件光栅器在裁剪/线段像素规则上仍可能有极小差异（沿用 ADR-0037 边界）。
- 被否决：
  - 继续每帧 `readPixels` 再上传呈现器：无法消除 GPU 同步停顿；
  - 把 Micro3D 图元并入 M3G 后端/场景图：两套 API、坐标与混合语义不同，合并会破坏边界；
  - 每次绘制调用在 CPU 上合并叠加层：等于保留回读，且丢失 GPU 纹理；
  - 只服务 Canvas2D 呈现器而不共享 WebGL2：实现不了零回读直接合成。
