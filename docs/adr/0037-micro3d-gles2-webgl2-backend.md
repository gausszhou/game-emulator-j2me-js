# ADR-0037：Micro3D 可选 WebGL2（GLES2）光栅化后端

- 状态：接受
- 日期：2026-12-18
- 关联：延续 [ADR-0017](./0017-m3g-renderer.md) 的「软件光栅器为基准、GPU 可选加速」，
  仿照 [ADR-0031](./0031-m3g-optional-webgl-backend.md) 的 M3G 后端注入方式，
  沿用 [ADR-0036](./0036-browser-2d-hidden-canvas2d-backend.md) 的隐藏 Canvas2D 像素同步约定

## 背景

Micro3D（`com.mascotcapsule.micro3d.v3.*`）此前全部由 `packages/midp/src/m3d/`
在 JS 中逐像素软件光栅化，三角形填充、纹理采样、深度测试和混合都在 CPU 循环中
完成。J2meJS 对 Micro3D 使用独立的 GLES2/WebGL canvas 做硬件光栅化；我们的 3D
路径只有 M3G 有可选 WebGL2 后端，Micro3D 仍是软件基线。

## 决策

1. **核心保持 DOM-free，新增可选后端接口**：`packages/midp/src/m3d/backend.ts`
   定义 `M3dRenderBackend` / `M3dRenderFrame`；核心在 CPU 完成 MBAC 骨骼动画、
   Affine 变换、投影、光照/卡通着色后，把屏幕空间的三角形/线段/点图元交给后端。
   `renderFrame` 返回 false 或抛错时自动回退软件光栅器。
2. **浏览器宿主实现 WebGL2 后端**：`apps/web/src/emulator/m3dBackend.ts` 用
   WebGL2（GLES2 语义）完成光栅化、深度测试、`texelFetch` 最近邻纹理、球面贴图、
   colorkey、M3D 四种混合模式（替换/平均/加/减）以及四边形对角缝跳过，最后
   `readPixels` 回写到目标 Surface 像素。
3. **通过宿主注入并按 `?m3d=` 选择**：`DisplayHost` / `RuntimeSession` 增加可选
   `m3dBackend`，浏览器直接模式与 OS 模式都注入；`?m3d=software|off|none` 关闭，
   `?m3d=webgl|webgl2|gles2|gpu|on` 强制启用，默认 `auto` 在 WebGL2 可用且非软件
   GL 时启用。`window.__j2me.m3dRenderer` / `m3dStats` 暴露后端类型与统计。
4. **保留 Node 软件基线**：没有注入后端时继续走原软件光栅器，goldens 与 Node
   测试结果不变；后端接口不依赖 DOM，未来 Node 可接 headless GL。

## 后果

- 正面：浏览器中的 Micro3D 绘制不再逐像素 JS 循环，与 M3G 后端保持同一边界；
  GPU 失败或软件 GL 时自动回退，不影响正确性。
- 代价：GPU 后端每帧末尾需要 `readPixels` 回写 Surface（与 M3G 非共享路径一致），
  后续可与 WebGL 呈现器共享纹理做直接合成；路径裁剪/线段像素规则与 CPU 软件
  光栅器可能有极小差异。
- 被否决：把 Micro3D 和 M3G 合并到同一后端（API 与图元语义不同）；
  在 `midp` 内直接调用 DOM WebGL（破坏 DOM-free 边界）；删除软件光栅器
  （破坏 Node 与逐像素基线）。
