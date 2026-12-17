# ADR-0034：WebGL M3G 顶点着色器变换、光照与静态几何缓存

- 状态：接受
- 日期：2026-12-18
- 关联：延续 [ADR-0017](./0017-m3g-renderer.md)、[ADR-0031](./0031-m3g-optional-webgl-backend.md)、
  [ADR-0033](./0033-gpu-overlay-and-host-owned-canvas.md)

## 背景

ADR-0031 的 Phase 3 后端每帧都在 CPU 上逐顶点做模型/视图/投影变换、法线变换、
材质与光照计算，再把索引展开成非索引的 12-float 顶点数组并整块 `bufferData` 上传。
在 240×320 场景下，这是 WebGL 路径的主要 CPU 开销，尤其对静态或仅做刚体变换的网格
完全是重复工作。ADR-0031 的后续方向已列出「缓存静态 VBO / 把顶点变换移入 shader」；
参考实现（J2ME-Loader 的 M3G 管线经 j2me-web 在 WebGL/WebAssembly 中运行）也采用
顶点属性直接进着色器、按几何/状态缓存缓冲区的做法，仅作行为与架构对照。

对照参考实现（j2me-web / J2ME-Loader）整理的可落地优化项与落地状态：

| 优化项 | 参考实现思路 | 本项目落地 |
|---|---|---|
| 顶点变换/法线变换移入 shader | 上传本地顶点属性，模型/视图/投影矩阵走 uniform | 已实现（静态/刚体网格快路径） |
| 光照移入 shader | 顶点着色器计算环境光/平行光/点光/聚光 | 已实现（≤8 盏灯，与 CPU 公式一致） |
| 静态几何缓冲缓存 | 按顶点/索引缓冲复用 VBO/IBO | 已实现（VAO/VBO/IBO + revision 失效） |
| 纹理上传缓存 | 纹理内容变化才重新上传 | 已实现（`Image2D.revision` + filter/wrap 缓存） |
| 绘制状态去重 | 按当前 GL 状态减少冗余切换 | 已实现（帧内 cull/depth/blend/mask 最小切换） |
| shader 程序变体缓存 | 按纹理/光照组合编译专用程序 | 后续方向（当前使用 uniform 分支） |
| 蒙皮/形态键 GPU 化 | 蒙皮矩阵/形态键权重进 shader | 后续方向（当前保留 CPU 准备回落） |

## 决策

1. **MIDP 提供无 DOM 的 GPU 几何准备接口**：`prepareM3gBackendGeometry(view, call)`
   只在几何变更时组装交错的本地顶点属性（位置/法线/顶点色/双纹理坐标）与 Uint16
   索引；`prepareM3gBackendTextures(call)` 单独整理纹理单元；
   `prepareM3gBackendLighting(lighting)` 把光源整理成与 CPU `shadeVertex` 一致的
   平行光/点光/聚光灯 uniform。`VertexArrayState` / `VertexBufferState` 增加
   `revision`，在原生 setter 修改数据时递增以驱动缓存失效。
2. **WebGL2 静态几何缓存 + 顶点着色器快路径**：浏览器后端按
   `(VertexBuffer, IndexBuffer)` 缓存 VAO/VBO/IBO；引用与 revision 未变时直接复用。
   顶点着色器完成 `projection * view * model` 变换、视口/深度映射、法线变换与
   M3G 光照，统一处理顶点色/材质色/默认色三种颜色来源；片元着色器继续复用现有的
   纹理混合、雾、alphaThreshold 与 LCD 之外的呈现管线。
3. **不支持的组合保持 CPU 回落**：形态键/蒙皮、平直着色光照、缺少法线却启用光照、
   或光源超过 8 个的绘制仍走 `prepareM3gBackendDraw` 的逐顶点准备，确保 M3G-3
   语义与软件基线不变。
4. **WebGL 热路径杂项缓存**：缓存 `MAX_TEXTURE_SIZE`、纹理 filter/wrap 参数与
   uniform location，将 `UNPACK_*` 像素存储状态一次性设置，并在单帧内缓存
   cull/depth/blend/colorMask/depthMask 状态避免重复 GL 调用；纹理对象仍按
   `Image2D.revision` 只上传变更内容。只读钩子
   `window.__j2me.m3gStats` 暴露快路径/回落路径绘制次数与几何缓存数量。

## 后果

- 静态或仅做刚体动画的网格不再每帧分配/展开顶点数组，也不再每帧做 CPU 变换和
  光照；相机或物体旋转时只更新 uniform。
- 需要 CPU 回落的高级特性仍保留原实现，WebGL 不可用、context lost 或软件 GL 下
  行为与 ADR-0031/0032/0033 一致；软件光栅器测试与 Canvas2D 默认路径不受影响。
- 后续方向：把蒙皮/形态键也迁入顶点着色器、按纹理/光照状态缓存 shader 变体，
  以及进一步减少逐绘制 GL 状态切换。
