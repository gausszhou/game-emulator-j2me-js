# 渲染与字体：核心 RGBA surface + 宿主注入字体

## Status

accepted（2026-12-17 修订：移除核心内置 5×7 点阵字形数据，字体改由宿主 `TextPainter` 注入）

## 决策

- `packages/midp` 维护一块 **RGBA surface**（`Uint8ClampedArray`，`width × height × 4`），
  LCDUI 的所有绘制（`Graphics`、`Canvas.paint`、`Image` 合成）都落在这块内存上；
- 宿主只做两件事：把 surface 缩放后贴到页面 `<canvas>`，以及把键/触事件翻译成 MIDP 事件；
  **宿主不参与绘制语义**（不画字、不做混合）；
- 字体不内置字形数据：`packages/midp` 只定义 `Font` 与 `TextPainter` 契约，
  未注入绘制器时保留 6px 步进 / 8px 行高的占位度量且不绘制文字；
- Web 宿主注入 Canvas2D 绘制器并默认使用随包的 Ark Pixel 点阵字体（可切换浏览器系统字体），
  度量与绘制都由绘制器负责；
- 默认 240×320（SonyEricsson S700 档案）、最近邻整数倍放大，保证像素可复现。

## 理由

J2ME 游戏的画面是 240×320 级别的像素画，`Graphics` 的语义（裁剪、`drawRegion` 变换、
PNG alpha、颜色 0xRRGGBB）必须逐像素确定，才能和参考实现的 goldens 比对。
一旦让浏览器画字，字体与抗锯齿就随系统变化，goldens 当天失效。

把渲染收进核心还有额外好处：Node 里可以无头截图，acid 套件不需要浏览器。

## 后果

- 字形与度量依赖宿主注入的字体，与真机不同；字形不再随核心包分发；
- 所有绘制走 JS 循环，性能压力在 `fillRect` / `drawImage` / 文字热路径上，M3 会做脏矩形与快速路径；
- 宿主可以做滤镜、扫描线、整数缩放等「包装层」效果，但不得改变核心输出的像素。
