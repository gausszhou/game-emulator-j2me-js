# ADR-0031：M3G 可选 WebGL2 渲染后端

- 状态：接受（默认 Canvas2D 下不启用，见 [ADR-0032](./0032-default-canvas2d-presenter.md)）
- 日期：2026-12-17
- 关联：延续 [ADR-0017](./0017-m3g-renderer.md) 的「软件光栅器为基准、GPU 可选加速」，
  [ADR-0005](./0005-rgba-surface-bitmap-fonts.md) 的 RGBA surface 契约，以及
  [ADR-0030](./0030-webgl-frame-presenter.md) 的浏览器宿主呈现方案

## 背景

M3G（JSR-184）一直由 `packages/midp` 的 JS 软件光栅器实现，保证 Node 与浏览器逐像素一致。
在 240×320 下，M3G 场景（尤其是 `maplow.m3g` / `maphigh.m3g` 这类带蒙皮、光照和纹理的场景）
的主要成本仍在逐像素三角形填充、纹理采样与混合；宿主帧呈现器（ADR-0030）只能优化上屏。

## 决策

### 1. 可选后端接口放在 MIDP 层，WebGL 实现放在浏览器宿主

- `packages/midp/src/m3g/backend.ts` 定义 `M3gRenderBackend`：
  `renderFrame(frame: M3gRenderFrame): boolean`，`false` 表示整帧回落软件光栅器。
- `installLcdui()` 把 `DisplayHost.m3gBackend` 传给 `installM3g()`；
  `RuntimeSession` / 直接模式宿主可注入具体实现。
- WebGL2 实现位于 `apps/web/src/emulator/m3gBackend.ts`，核心 `midp` 包仍不出现 DOM/WebGL 类型。
- 后端通过 `?m3g=webgl` / `?m3g=software` 显式切换；`auto` 在检测到 SwiftShader/llvmpipe
  等软件 GL 时保持软件路径，硬件 GPU 环境才自动启用。

### 2. CPU 负责顶点语义，GPU 负责三角形光栅化

`packages/midp/src/m3g/rasterizer.ts` 暴露 `prepareM3gBackendDraw()`：变换、蒙皮、形态键、
光照、平直着色与索引展开仍在 CPU 完成，产出 GPU 友好的 clip-space 顶点数组
（clip xyzw、RGBA、纹理坐标）与纹理单元信息。这样软件路径与 GPU 路径共享同一套 M3G 语义，
避免在 shader 中重复实现材质/灯光/骨骼逻辑。

WebGL2 后端（单帧 = FBO 纹理 + 深度 renderbuffer）：
- 顶点着色器把 clip 坐标映射到 M3G viewport/depth，并保留齐次 w 让 GPU 完成裁剪；
- 片元着色器实现双纹理单元矩阵、过滤/包裹、五种纹理混合模式、雾、alphaThreshold；
- 固定功能状态映射裁剪（culling/winding）、深度测试/写入、colorMask 与混合模式；
- 目标已有像素上传为底图，渲染后 `readPixels` 回写 `target.pixels`，保持
  `DisplayHost` / LCDUI 绘图语义不变。整屏清屏时跳过底图上传。
- 当呈现器是共享同一 WebGL2 上下文的 WebGL 呈现器、目标是普通 `Surface`（非 Image2D）且
  整屏清屏时，走**直接合成**路径：M3G 后端不再 `readPixels`，而是把场景留在 FBO 纹理，
  清空 CPU Surface 作为 2D 叠加层；`GameCanvas.flushGraphics()` 迁移纹理关联，
  帧呈现器在同一上下文中采样 M3G 纹理并与叠加层（HUD/2D 绘制）合成后一次上屏。
- 按需截图/探针通过呈现器 `capture()` 重放并 `readPixels`，不影响热路径。
- 背景图、Sprite3D、深度不清屏、`MODULATE_X2` 等暂不支持，整帧回落软件路径。

### 3. 保留软件基线

无后端注入（Node、测试、参考宿主）时行为与之前完全一致；`renderFrame` 返回 false、后端抛错
或 WebGL 不可用都会整帧回落软件光栅器，游戏不会中断。

## 后果

- 正面：形成可注入的 GPU 渲染通路；JBenchmark3D 的 teapot 与 maplow/maphigh 场景均能由
  WebGL2 正确渲染；未改动的 2D Graphics/软件 M3G 测试与 goldens 不受影响。
- 负面 / 当前实测：在 headless Chrome + SwiftShader 软件 GL 环境下，CPU 顶点准备 +
  软件 GL 管线使 JBenchmark3D 的 HQ/LQ 仍低于纯软件光栅器；直接合成后 Triangles ps
  从约 199k 提升到 314k、KTexels ps 从约 39.6k 提升到 103k（已略超软件路径的 97k），
  但 HQ/LQ 仍约为 1915/1926 vs 2047/2470。因此 `auto` 在该环境不启用，硬件 GPU 收益
  仍需在硬件加速浏览器上复测。
- 后续方向：缓存静态 VBO / 把顶点变换移入 shader，进一步降低 CPU 顶点准备与软件 GL 开销。
