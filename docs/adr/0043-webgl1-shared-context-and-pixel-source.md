# ADR-0043：WebGL1 共享上下文 GPU 后端与像素权威源直传

- 状态：接受
- 日期：2026-12-19
- 关联：延续 [ADR-0030](./0030-webgl-frame-presenter.md)、
  [ADR-0031](./0031-m3g-optional-webgl-backend.md)、
  [ADR-0034](./0034-webgl-m3g-vertex-shader-and-vbo-cache.md)、
  [ADR-0035](./0035-explicit-webgl1-webgl2-renderer-setting.md)、
  [ADR-0037](./0037-micro3d-gles2-webgl2-backend.md)、
  [ADR-0039](./0039-micro3d-shared-context-direct-composite.md)，
  复用 [ADR-0042](./0042-canvas-mode-rasterizer-and-canvas2d-sync.md) 的隐藏 Canvas2D 按需同步约定

## 背景

WebGL1 此前只是帧呈现器：M3G 与 Micro3D 的 GPU 后端只接受 WebGL2 呈现器的共享
上下文，WebGL1 模式下会另建隐藏 WebGL2 上下文渲染 FBO，再每帧 `readPixels` 整帧
回读到 CPU，随后由 WebGL1 呈现器重新上传纹理；不支持 GPU 或软件 GL 时，软件
光栅器写入的像素又会先经隐藏 Canvas2D 的 `prepareCanvas()` 做整帧 `putImageData`，
再 `texSubImage2D` 上传，产生二次搬运。同时 M3G 片元着色器有 22 个 uniform 向量，
超过 WebGL1 规范保证的 16 个 fragment uniform 向量下限。

## 决策

1. **像素权威源直传**：`Canvas2DGraphics` 新增 `canvas2dCurrentCanvasOf(buffer)`，
   仅在隐藏 canvas 未被外部写像素覆盖（`!pixelsDirty`）时返回 canvas 且不触发同步。
   `Canvas2dPresenter`、`WebGlFramePresenter` 与 OS 模式 `presentAppFrame` 在隐藏
   canvas 不是最新权威源时直接从 `peekPixels()` 原始 RGBA 缓冲上传/`putImageData`，
   不再经过“隐藏 canvas 上传 → 读取隐藏 canvas”的往返；overlay 像素始终直接读原始
   缓冲。原 `canvas2dCanvasOf` 保留“先同步再返回 canvas”的语义供需要最新隐藏 canvas
   的调用方使用。
2. **WebGL1/WebGL2 能力封装**：`glShaders.ts` 新增 `createGlCapabilities()`，
   提供 `webgl2` 标志、`bindAttribLocation`（由 `createGlProgram` 在 link 前调用）、
   VAO（WebGL2 原生 / `OES_vertex_array_object` / 无 VAO 时由后端每次绘制配置顶点
   属性）、`MAX_VERTEX_UNIFORM_VECTORS` / `MAX_FRAGMENT_UNIFORM_VECTORS` 查询、
   颜色纹理内部格式（`RGBA8` / `RGBA`）与深度 renderbuffer 格式
   （`DEPTH_COMPONENT24` / `DEPTH_COMPONENT16`）。
3. **共享上下文与 WebGL1 直接合成**：`FramePresenter` 暴露共享 `gl` 与 `webgl2`
   版本。`syncM3gBackend` / `syncM3dBackend` 在 WebGL1/WebGL2 呈现器下都共享其
   上下文，创建失败或没有共享 GL 时返回 `null` 回落软件；WebGL1 模式不再隐藏创建
   WebGL2 上下文。`GpuTextureFrame.gl` 泛化为 `AnyGl`，呈现器合成 shader 增加
   GLSL ES 1.00 变体，M3G/Micro3D 直接合成与 `GpuTextureFrame.flipY` 在 WebGL1
   同样可用。
4. **WebGL1 shader 变体**：
   - 呈现器主程序与合成程序、M3G 基础/快路径顶点与片元、Micro3D 主程序与背景程序
     均按 `webgl2` 生成 GLSL ES 3.00 或 GLSL ES 1.00 源码；
   - M3G 片元 uniform 打包为 15 个向量（`uTexMeta0/1`、`uTexColor0/1` 等），
     满足 WebGL1 最低 16 向量；fast 顶点着色器按固定 8 次循环与 `uLightCount`
     在循环体内裁剪，71 个向量低于 WebGL1 最低 128，并在能力不足时停用 fast 路径；
   - Micro3D `texelFetch`/`ivec2` 在 WebGL1 改为 `texture2D` + 最近邻
     `(cell + 0.5) / size` 归一化坐标，裁剪判断改用浮点坐标避免依赖整数精度；
   - FBO 纹理/深度格式按 WebGL1 使用 `RGBA` 与 `DEPTH_COMPONENT16`。
5. **只读性能观测**：M3G/Micro3D 后端统计新增 `readPixelsCalls` / `readPixelsBytes`
   / `textureUploads` / `textureUploadBytes`，`FramePresenter.getStats()` 暴露呈现器
   的同类计数，`window.__j2me.rendererStats` 可读；后端 `kind` 区分 `webgl` 与
   `webgl2`，供 `m3gRenderer` / `m3dRenderer` 展示。

## 后果

- 正面：
  - WebGL1 模式下 M3G/Micro3D 与呈现器共享同一 WebGL1 上下文，正常帧无需
    `readPixels`，CPU 2D HUD 仍以透明叠加层直接合成；
  - 软件光栅器回落时呈现器/OS 宿主直接从原始 RGBA 缓冲上传，不再额外触发
    隐藏 canvas 的整帧 `putImageData`；
  - Node 测试、Canvas2D 路径与软件光栅器基线不变；WebGL2 后端继续使用原
    GLSL ES 3.00 路径。
- 实测（Chrome headless + SwiftShader，`?renderer=webgl1&m3g=webgl` 运行
  JBenchmark3D 3D 场景）：`m3gRenderer=webgl`，`m3gStats.fastDraws≈2350`、
  `legacyDraws=0`、`readPixelsCalls=0`，呈现器每帧只上传一次整屏纹理，无
  WebGL 错误或警告；同一场景切到 `?renderer=webgl2` 仍正常渲染并保持
  `readPixelsCalls=0`。Micro3D 三角形测试 JAR 在 `?renderer=webgl1&m3d=webgl`
  下得到 `m3dRenderer=webgl`、`drawCalls=1`、`readPixelsCalls=0`，且 WebGL1 与
  WebGL2 的整帧像素哈希一致。`window.__glCounters` 注入验证明细时，整屏读回
  只出现在截图探针 `capture()` 的 2 次调用，渲染热路径计数为零。
- 代价：
  - shader 源码生成与打包 uniform 增加了一组需要同步维护的变体；
  - WebGL1 FBO 深度使用 16 位（WebGL2 为 24 位），极端深度精度场景可能与
    WebGL2/软件光栅器略有差异；
  - Micro3D 纹理采样由整数 `texelFetch` 改为归一化坐标采样，NEAREST 下需保持
    `(cell + 0.5) / size` 约定。
- 被否决：
  - WebGL1 下继续保留隐藏 WebGL2 + 整帧回读（同步停顿与双份纹理上传仍在）；
  - 只保留 GLSL ES 3.00 shader 再让浏览器转换（WebGL1 无法编译 `texture`/`in`/
    `out`/`texelFetch`）；
  - 为所有 M3G 纹理/雾组合编译专用 shader 变体（维护成本高，当前 uniform 打包已
    满足 WebGL1 最低上限）。
