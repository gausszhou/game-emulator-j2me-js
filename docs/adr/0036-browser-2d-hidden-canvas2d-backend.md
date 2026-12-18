# ADR-0036：浏览器 2D 使用隐藏 Canvas2D 绘制

- 状态：接受
- 日期：2026-12-18
- 关联：延续 [ADR-0005](./0005-rgba-surface-bitmap-fonts.md) 的 RGBA surface 契约，
  修订 [ADR-0030](./0030-webgl-frame-presenter.md) / [ADR-0032](./0032-default-canvas2d-presenter.md)
  对 Canvas2D 路径的性能取舍

## 背景

此前 Web 宿主的 2D 绘制全部在 JS 中逐像素写 RGBA `Surface`，默认 Canvas2D 呈现器
再每帧把整块 `pixels` 通过 `ImageData` 交给 `putImageData` 上屏。文字、图片、
填充与裁剪都由 JS 循环完成，浏览器 GPU/Canvas2D 没有得到利用；参考 J2meJS 的
隐藏 Canvas2D 方案，2D 绘制本身应交给浏览器 Canvas2D。

## 决策

1. **浏览器宿主安装隐藏 Canvas2D 后端**：`apps/web` 启动时通过 `setCanvas2DFactory`
   注入工厂；`Graphics` 为每块 `Surface`/`Image` 懒创建隐藏 `<canvas>`，所有 2D
   原语直接调用 Canvas2D API，不再逐像素写缓冲。
2. **像素缓冲仅在需要时同步**：`Surface.pixels` / `Image.pixels` 读取前按需从隐藏
   canvas `getImageData` 回读；M3G 软件光栅器、视频覆盖层、DirectGraphics、
   `createRGBImage` 等外部直接写像素后标记脏，下次绘制前重新 `putImageData` 上传。
3. **呈现与复制走 canvas 源**：Canvas2D 呈现器无滤镜时直接 `drawImage` 隐藏 canvas；
   OS 模式无滤镜直接把它作为 zrender 图像源；`GameCanvas.flushGraphics` 两端都有
   Canvas2D 后端时直接整块 `drawImage`，避免回读与重传。
4. **文字走 Canvas2D 画布缓存**：`TextPainter` 增加可选 `paintCanvas`，按文本/字体/
   颜色缓存着色字形 canvas，后端用 `drawImage` 合成，保留像素字体与裁剪语义。
5. **Node/无工厂环境保持原路径**：默认不安装工厂，继续走逐像素 `Graphics` 与
   goldens 基线；工厂接口不依赖 DOM，未来 Node 宿主可注入 node-canvas。

## 后果

- 正面：默认 2D 路径把光栅化交给浏览器 Canvas2D，Web 宿主不再每帧逐像素混合
  并 `putImageData`；OS 模式与 `GameCanvas` 减少额外整帧复制。
- 代价：浏览器输出像素由 Canvas2D 决定，个别图元（弧线/圆角/虚线/文字抗锯齿）
  可能与逐像素基线有细微差别；需要像素的截图/M3G/碰撞检测路径会在读取时触发
  `getImageData` 回读。
- 被否决：只优化呈现层 `putImageData`（没有减少 JS 绘制循环）；在核心内置 DOM
  调用（破坏 DOM-free 与 Node 测试基线）；把 Node 默认也切到 Canvas2D（需要
  node-canvas 原生依赖，不影响浏览器优先目标）。
