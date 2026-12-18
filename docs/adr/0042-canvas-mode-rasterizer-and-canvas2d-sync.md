# ADR-0042：Canvas 模式软件光栅器与隐藏 Canvas2D 像素同步优化

- 状态：接受
- 日期：2026-12-19
- 关联：延续 [ADR-0005](./0005-rgba-surface-bitmap-fonts.md)、
  [ADR-0017](./0017-m3g-renderer.md)、
  [ADR-0036](./0036-browser-2d-hidden-canvas2d-backend.md)、
  [ADR-0038](./0038-rendering-pipeline-optimizations.md)

## 背景

Canvas2D 渲染器模式下（M3G 走软件光栅器），浏览器 Performance 采样约 8.4 s 中：

- `drawSubmesh` 子树占 57.2%：`rasterizeTriangle` 自耗时 32.6% / 总 35.4%，
  `projectVertex` 7.0%、`makeClipVertex` 5.3%、`clipPolygon` 4.6%；
- `getImageData` 总耗时 9.3%，`uploadPixels` 7.6%（其中 `putImageData` 3.2%）；
- `bindTarget` 4.5%，`clearViewport` 2.4%。

光栅器热点来自逐像素状态分支、纹理取模与重复重心插值；裁剪/投影/顶点准备每三角形
分配大量短命对象与闭包。Canvas2D 热点来自隐藏 canvas 与 CPU 像素缓冲之间的整帧往返：
软件 M3G 的 `bindTarget` 急切读取 `surface.pixels` 触发整帧 `getImageData`，而每次
外部写像素后的 `uploadPixels` 都 `createImageData` + `data.set` 复制整帧再 `putImageData`。

## 决策

1. **光栅器状态快路径与扫描线增量插值**：
   - 平滑着色 + 单纹理（含雾）拆为 `rasterizeTexturedTriangle`，平滑无纹理无雾拆为
     `rasterizeColorTriangle`，不透明 RGBA + MODULATE + 恒等纹理矩阵再拆出
     `rasterizeModulateOpaqueTriangle` 极简路径；
   - 小块专用循环内按行首初始化重心插值分子、逐像素递增，避免通用大函数中过多活变量
     导致的寄存器/栈溢出；通用 `rasterizeTriangle` 仍作为其它组合（flat、双纹理、
     带雾无纹理等）的回落；
   - 单纹理描述字段全部提到像素循环外；重复纹理坐标先判断是否越界，越界再做一次取模
     并修正负数；字节→归一化颜色改用 256 项精确 `Float64Array` 查表；复用 `v0/v1/v2`
     的标量插值系数。
2. **三角形/裁剪/投影零分配**：
   - 模块级池化 `ClipVertex` / `ScreenVertex`，`clipPolygonInto` 直接写输出池，
     `projectVertexInto` 复用屏幕顶点，`fillClipVertex` 就地填充；
   - 完全位于近/远裁剪面内的三角形跳过两次裁剪与池拷贝（直接检查 `z+w>=0` 与 `w-z>=0`）；
   - 移除 `makeClipVertex` 闭包与 `interpolateClipVertex` 交点对象分配；顶点法线解码
     的闭包提到循环外并内联法线变换，避免每顶点临时数组。
3. **隐藏 Canvas2D 按需同步与无拷贝 ImageData**：
   - `Graphics3D.bindTarget` 通过 `peekPixels()` 取得原始像素缓冲，不再触发回读；
     `renderDraws` / `clearWithBackground` 仅在整屏着色清屏（清屏色可清且裁剪区覆盖整个
     目标）时跳过同步，其余情况（非全屏、禁用 colorClear、无清屏即时 render）在写入前
     `syncPixelBuffer()`；结束渲染通过 `pixelBuffer` 标记脏（同时覆盖 LCDUI Image 目标）；
   - `Canvas2DSurface` 增加可选 `imageDataFromPixels(pixels, width, height)` 宿主钩子；
     浏览器工厂用 `new ImageData(pixels, width, height)` 直接包装原始 RGBA 缓冲，
     `uploadPixels` 与共享源图上传不再 `createImageData` + 整帧复制；Node/测试未提供
     钩子时保持原复制回落。

## 后果

- 正面（Node v24.24.0）：
  - `pnpm bench:m3g` 从约 423.5 ms / 212.5 FPS 提升到约 302 ms / 298 FPS（约 1.4×）；
  - 所有既有测试与 `m3g-static` golden 保持逐像素一致；
  - Canvas2D 模式的整屏 3D 帧不再每帧 `getImageData`；像素上传不再每帧分配并复制
    300 KB `ImageData`，仅剩必要的 `putImageData`。
- 代价：
  - 光栅器按状态拆出多个专用函数，纹理格式/混合 switch 有重复代码；新增纹理/混合/
    雾语义时必须同步修改通用路径与快路径，并跑 golden 回归；
  - 按需同步的正确性依赖「整屏 colorClear 覆写全部像素」判定；若以后支持更复杂清屏
    区域或延迟清屏，必须保持非全覆盖一律同步；
  - 宿主未提供 `imageDataFromPixels` 时仍有整帧复制开销。
- 被否决：
  - 在通用大循环里直接做全属性增量插值：实测寄存器/栈溢出导致基准反而变慢；
  - 为所有状态组合生成专用循环：代码规模与维护成本过高，只保留高频状态快路径；
  - 让核心直接依赖浏览器 `ImageData` 构造函数：破坏 DOM-free 约束，改为宿主钩子。
