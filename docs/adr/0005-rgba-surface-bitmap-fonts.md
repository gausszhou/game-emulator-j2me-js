# 渲染与字体：核心 RGBA surface + 内置位图字体

## Status

accepted

## 决策

- `packages/midp` 维护一块 **RGBA surface**（`Uint8ClampedArray`，`width × height × 4`），
  LCDUI 的所有绘制（`Graphics`、`Canvas.paint`、`Image` 合成）都落在这块内存上；
- 宿主只做两件事：把 surface 缩放后贴到页面 `<canvas>`，以及把键/触事件翻译成 MIDP 事件；
  **宿主不参与绘制语义**（不画字、不做混合）；
- 字体用**内置位图字体**，度量（`stringWidth` / `charWidth` / 基线 / 行高）固定进 `packages/midp`，
  不依赖 `ctx.measureText` 或宿主字体；
- 默认 240×320（SonyEricsson S700 档案）、最近邻整数倍放大，保证像素可复现。

## 理由

J2ME 游戏的画面是 240×320 级别的像素画，`Graphics` 的语义（裁剪、`drawRegion` 变换、
PNG alpha、颜色 0xRRGGBB）必须逐像素确定，才能和参考实现的 goldens 比对。
一旦让浏览器画字，字体与抗锯齿就随系统变化，goldens 当天失效。

把渲染收进核心还有额外好处：Node 里可以无头截图，acid 套件不需要浏览器。

## 后果

- 字体覆盖有限（先 ASCII + 常用拉丁，中文后补并记录差异），字形与真机不同；
- 所有绘制走 JS 循环，性能压力在 `fillRect` / `drawImage` / 文字热路径上，M3 会做脏矩形与快速路径；
- 宿主可以做滤镜、扫描线、整数缩放等「包装层」效果，但不得改变核心输出的像素。
