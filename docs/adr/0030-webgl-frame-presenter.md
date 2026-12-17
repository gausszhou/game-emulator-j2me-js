# ADR-0030：Web 宿主用可选 WebGL 呈现器加速上屏

- 状态：接受（默认选择由 [ADR-0032](./0032-default-canvas2d-presenter.md) 修订为 Canvas2D）
- 日期：2026-12-17
- 关联：沿用 [ADR-0005](./0005-rgba-surface-bitmap-fonts.md) 的 RGBA surface 基线、
  [ADR-0014](./0014-extend-scope-optional-packages.md) / [ADR-0017](./0017-m3g-renderer.md)
  的「软件光栅器为基准、GPU 仅作可选加速」原则，以及
  [ADR-0028](./0028-zrender-symbian-ui.md) 的浏览器渲染边界

## 背景

无头核心始终把画面写成 RGBA `Surface`。浏览器宿主此前用 2D Canvas：
直接模式每帧复制 `surface.pixels`、在 JS 里跑 LCD 滤镜，再 `putImageData`；
OS 模式还会在 `symbian-ui` 的离屏 2D canvas 重复一次复制与滤镜，随后由 zrender 合成。
240×320 下一帧约 307 KB，60 FPS 会产生可观的临时分配与 CPU 拷贝。

## 决策

1. **WebGL 只在浏览器宿主，不进入无头核心**。`apps/web/src/emulator/presenter.ts`
   提供 `FramePresenter` 抽象，核心、`midp`、`symbian` 仍只认 RGBA surface，保持
   DOM-free 与 Node 可用。
2. **自动选择 WebGL2 → WebGL1 → 2D**：`?renderer=2d` 可强制旧路径用于对比与排查；
   WebGL 初始化失败或 context lost 时安全回落 / 恢复，不中断游戏。
3. **零拷贝纹理上传 + shader 滤镜**：WebGL 路径直接把 `surface.pixels` 作为数组
   视图 `texSubImage2D`，LCD 2×2 网格在 fragment shader 中完成，采样用 `NEAREST`，
   保持与 2D 路径逐像素一致。
4. **OS 模式由宿主注入应用帧源**：`SymbianUiOptions.presentAppFrame` 返回一块可作
   zrender `Image` 源的 canvas；`symbian-ui` 不再承担 WebGL，且保留内建 2D 回落。
5. **软件路径永久保留**：WebGL 只优化呈现与滤镜阶段；MIDP 2D 绘制与 M3G 软件
   光栅器暂不改写，后续若 profiling 证明需要，再按 ADR-0017 的 `RenderBackend`
   方向推进。

## 后果

- 正面：去掉每帧整帧像素复制与 JS 滤镜循环；直接模式与 OS 模式共享同一呈现器；
  无头测试与 Node 路径不受影响；WebGL 与 2D 最终像素一致（已在真实 Chrome 验证）。
- 代价：多了一条浏览器 GPU 路径需要维护，WebGL context 丢失与截图语义需要特判
  （截图从核心 surface 重新合成，不依赖 `preserveDrawingBuffer`）；无 WebGL 的
  环境继续走 2D fallback。
- 被否决：把 `Graphics` 2D 原语整体搬到 WebGL（调用次数多、混合语义与确定性测试
  风险高）；只在浏览器提供 WebGL 而删除软件路径（破坏 Node 与像素测试基线）。
