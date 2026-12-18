# ADR-0038：渲染管线梳理与性能优化

- 状态：接受
- 日期：2026-12-18
- 关联：沿用 [ADR-0005](./0005-rgba-surface-bitmap-fonts.md)、
  [ADR-0017](./0017-m3g-renderer.md)、[ADR-0030](./0030-webgl-frame-presenter.md)、
  [ADR-0032](./0032-default-canvas2d-presenter.md)、
  [ADR-0036](./0036-browser-2d-hidden-canvas2d-backend.md)、
  [ADR-0037](./0037-micro3d-gles2-webgl2-backend.md)

## 背景

当前渲染分成四条路径：

1. **无头核心**：`packages/midp/src/Graphics.ts` 逐像素写 `Surface`（RGBA），Node 与 goldens 以它为准。
2. **浏览器直接模式**：2D `Graphics` 画到每块 `Surface`/`Image` 的隐藏 Canvas2D，
   `Canvas2dPresenter` 一次 `drawImage` 上屏；可选 WebGL1/2 presenter 上传纹理并做 LCD 滤镜；
   M3G 可选 WebGL2 后端共享 presenter 上下文直接合成。
3. **OS 模式**：`SymbianUi` 用 zrender 渲染 `ShellSnapshot`，应用帧通过 `presentAppFrame`
   注入；宿主固定由 rAF 推进。
4. **3D**：M3G / Micro3D 软件光栅器为基线；WebGL2 后端可选。

梳理代码后确认了几个可优化的角落，且**不需要引入 `OffscreenCanvas` 或新的双缓冲**：
隐藏 `<canvas>` 已经是不进 DOM 的后台目标，present 才写可见 canvas；Node 保持单 `Surface`。

## 决策

### 1. OS 模式按脏标记上屏

- `RuntimeSession` 记录最近一次 `step()` 是否实际调用了 `display.render()`；
- `OsHost` 只在以下情况请求 `present()`：
  - 应用本拍确实重绘；
  - Shell/宿主状态变化（按键、点击、安装/卸载、商店/任务/设置更新、渲染器/滤镜/字体切换）；
  - 状态栏分钟变化；
- 其余时间（静态菜单、待机、暂停应用）不再每 15ms 调 `SymbianUi.render()` + `zrender.refreshImmediately()`。

### 2. WebGL 呈现器优先直接上传隐藏 Canvas2D

- `WebGlFramePresenter` 在非 overlay 且存在 `canvas2dCanvasOf(surface)` 时，
  直接用隐藏 canvas 作为 `texImage2D` / `texSubImage2D` 的源，不再读取 `surface.pixels`；
- 仅在没有隐藏 canvas 或 `surface.overlay === true`（M3G 直接合成的 CPU 叠加层）
  时回退 `surface.pixels` 上传；
- 新增 `Surface.peekPixels()` 只读原始缓冲区；`useEmulator` / `OsHost` 查 M3G GPU 帧关联时
  使用它，避免热路径触发隐藏 Canvas2D 的 `getImageData`；
- 避免 WebGL 模式下每帧 `getImageData` 全帧回读再上传。

### 3. 文本缓存有界

- `textPainter.ts` 的字形缓存与着色 canvas 缓存改为按条目数 + 像素预算淘汰的 LRU；
- 字体加载完成仍清空缓存；超限时释放最旧条目（着色 canvas 尺寸归零）；
- 防止动态分数/计时器/坐标等无限生成新 key 导致内存持续增长。

### 4. 隐藏 Canvas2D 源图缓存共享与绘制快路径

- 不可变 `Image` 的隐藏源 canvas 改为模块级 `WeakMap` 共享（按 `Image` 缓存），
  不再按每个目标 Surface 重复创建；`setCanvas2DFactory` 重置，`markPixelBufferDirty`
  使对应源图失效；
- `CanvasGraphicsBackend.drawRegion()` 为 `transform === 0` 增加直接 `drawImage` 快路径，
  跳过 `save / translate / transform / restore`。

### 5. 明确暂不做的项目

- 不引入 `OffscreenCanvas` 或 Worker 渲染线程：主线程隐藏 canvas 已避免 DOM，Worker 化需要
  命令缓冲/跨线程像素同步，收益不明确；
- 不增加传统前后缓冲 swap：可见 canvas 只在 `present()` 原子更新；
- Micro3D 每帧 `readPixels` 回写与后续 2D 上传的链路重构（共享 FBO / 直接合成）
  留待后续单独 ADR；本次只在文档中记录风险。

## 后果

- 正面：
  - OS 静态/暂停画面不再持续满帧重绘；
  - WebGL 呈现器与隐藏 Canvas2D 组合不再每帧整帧回读；
  - 长时间运行/动态文本不再无界增长内存；
  - 多 Surface/OS 多任务下重复图片 canvas 减少，常见 sprite `drawRegion` 少一组 save/restore。
- 代价：
  - OS 模式需要维护脏标记，遗漏状态变化会造成画面不刷新，测试需覆盖；
  - 共享源图缓存需保证 `markPixelBufferDirty` 正确失效，避免可变图像显示陈旧；
  - LRU 淘汰可能让极少使用的长文本重绘时重新生成。
- 被否决：
  - 把核心切到 `OffscreenCanvas`：主线程收益低，Worker 化超出本次范围；
  - 每次 present 都整帧拷贝到双缓冲再 swap：现有 `drawImage` / 纹理上传已原子呈现，多一次拷贝；
  - 浏览器字体模式完全去掉缓存：动态文本仍需要复用字形与测量，缓存有界更稳妥。
