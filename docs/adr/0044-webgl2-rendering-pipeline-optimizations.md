# ADR-0044：WebGL2 渲染管线分阶段优化

- 状态：接受
- 日期：2026-12-19
- 关联：延续 [ADR-0030](./0030-webgl-frame-presenter.md)、
  [ADR-0031](./0031-m3g-optional-webgl-backend.md)、
  [ADR-0034](./0034-webgl-m3g-vertex-shader-and-vbo-cache.md)、
  [ADR-0037](./0037-micro3d-gles2-webgl2-backend.md)、
  [ADR-0038](./0038-rendering-pipeline-optimizations.md)、
  [ADR-0039](./0039-micro3d-shared-context-direct-composite.md)、
  [ADR-0043](./0043-webgl1-shared-context-and-pixel-source.md)

## 背景

WebGL1 共享上下文完成后，WebGL1/WebGL2 正常帧已不再整帧回读，但 WebGL2 热路径仍有
可观的 CPU/GPU 冗余：

- 呈现器每帧都把整块 CPU 像素上传为纹理；M3G/Micro3D 直接合成时该像素缓冲只是
  CPU 2D 透明叠加层，纯 3D 无 HUD 时全为 0，仍产生整屏 `texSubImage2D`（240×320
  约 307 KB/帧，本地观测 `textureUploads=27`、约 8.3 MB）；
- M3G fast 顶点路径每个 draw 都上传投影、视图与模型三个矩阵，并在片元 shader 中
  用 uniform 分支处理纹理格式/混合/雾/alpha test；每 draw 还重复设置帧级 uniform、
  重复分配纹理单元/overlay 对象，光照 uniform 每次重新整理 typed array；
- Micro3D 每个批次用 `number[]` 累积顶点再 `new Float32Array` + 整块 `bufferData`，
  共享上下文直接合成帧在入口 `createDrawFrame(surface, true)` 仍读取
  `surface.pixels`，可能触发隐藏 Canvas2D 的整帧回读；
- GPU 蒙皮/形态键/平直着色仍回落 legacy 逐顶点路径。

## 决策

按风险从低到高分阶段落地，软件光栅器仍是像素基线，WebGL1 路径保持行为一致：

1. **呈现器 overlay 跳过与不可变纹理（P0）**：
   - `Surface` 增加 `overlayRevision`（单调修订号）与 `overlayEmpty`（CPU overlay
     像素确定为全透明）。GPU 直接合成清空 CPU 像素后置空并递增修订号；
     `Graphics` 在 overlay 模式绘制时置非空并递增；`GameCanvas.flushGraphics`
     迁移 GPU 帧时由后端把标记同步到目标 Surface。
   - `WebGlFramePresenter` 在 GPU 合成路径下：overlay 为空时不上传 overlay 纹理并
     用合成 shader 的 `uHasOverlay=0` 分支只采样场景底图；修订号未变时复用已上传
     纹理跳过 `texSubImage2D`；任何底图上传/纹理重建/上下文恢复都使缓存失效。
   - WebGL2 呈现器纹理改用 `texStorage2D` 一次性分配不可变 `RGBA8` 存储，尺寸变化
     才重建纹理，数据用 `texSubImage2D` 更新；WebGL1 保持 `texImage2D` 重建约定。
2. **M3G WebGL2 热路径（P0/P1）**：
   - 每帧 CPU 合并 `uViewProjection = uProjection * uViewMatrix`，fast 顶点 shader
     改为一次矩阵乘 `uViewProjection * uModelMatrix * pos`，每 draw 只上传模型矩阵；
   - 帧级 uniform/状态按值缓存去重；alpha/fog/纹理元数据/纹理矩阵/混合色与
     blend/cull/depth/colorMask 等只在变化时设置；纹理绑定与 `activeTexture` 缓存；
     光照 uniform 复用 typed array 并按值缓存；纹理单元准备避免每 draw 分配；
   - 高频片元 shader 组合按状态用 `#define` 变体懒编译并缓存，低频/异常组合保留
     通用 shader；
   - 评估 GPU 侧蒙皮/平直着色等此前回落 legacy 的常见组合：本轮保留 CPU 准备回落
     （GPU 蒙皮/形态键需要扩展顶点属性与几何缓存键，平直着色光照需要面法线通路，
     收益需样本实测与软件基线约束），legacy 路径复用 VBO 容量并优先 `bufferSubData`。
3. **Micro3D WebGL2 热路径（P0/P1）**：
   - 顶点准备改为直接写入可扩容 `Float32Array`，批次状态比较避免每图元分配对象；
   - 每帧按绘制顺序收集所有批次顶点，一次 `bufferData`/`bufferSubData` 上传，各批次
     只切换状态/纹理并 `drawArrays` 指定区间，保持批次顺序与混合语义；
   - `createDrawFrame(surface, true)` 用 `peekPixels()` 不主动触发隐藏 Canvas2D
     回读；直接合成首帧/叠加层合入需要背景像素时再通过显式 `syncPixels` 回调按需回读；
   - 高频片元 shader 按 `hasTexture/hasSphere/colorKey/hasClip/skipEdge` 变体懒编译
     缓存，并缓存 GL 状态减少冗余切换；核心图元对象表示仍保持现有 `M3dRenderFrame`
     结构（避免在未实测前改动核心接口与软件基线）。
4. **WebGL2 专属实验保持可选（P2）**：不在本轮默认启用无 overlay 直绘默认
   framebuffer / PBO / UBO 合并；仅保留实测有收益时再单独立项的空间，避免破坏
   FBO 纹理与 `capture()` / 2D 叠加层关联。

## 后果

- 正面：
  - 纯 3D 无 HUD 的 WebGL2 帧呈现器纹理上传降为 0；有 HUD 且内容未变时也不再整帧
    重传；WebGL2 纹理存储不可变，减少重复规格检查与重分配；
  - M3G/Micro3D 热路径的系统调用、对象分配与 JS 侧准备开销明显减少；
  - 所有优化按 `caps.webgl2` 与可选回调隔离，WebGL1、2D Canvas 与 Node 软件测试
    继续走原语义。
- 代价：
  - `Surface` 与两个 GPU 后端需要维护 overlay 修订/空标记及迁移、失效路径；
  - shader 变体缓存增加程序数量与上下文重建时的清空逻辑；
  - M3G GPU 蒙皮/形态键/平直着色仍走 legacy CPU 准备路径，相关场景 `legacyDraws`
    暂未下降；Micro3D 图元描述对象仍由核心 `M3dRenderFrame` 表示分配；
  - 后台缓存必须保持保守：无法确定修订（缺少标记的测试替身或直接写像素）时回退
    整帧上传/通用 shader，不能出现陈旧画面。
- 被否决：
  - 继续每帧整屏上传 overlay：纯 3D 场景白白消耗带宽与驱动调用；
  - 仅靠 `readPixels` 判断 overlay 是否为空：引入同步停顿，违背 ADR-0043；
  - WebGL2 专属 UBO/直绘默认 framebuffer 一次全量上马：改动面大、与 `capture()`
    和 FBO 纹理关联耦合，先通过分阶段计数验证收益。
