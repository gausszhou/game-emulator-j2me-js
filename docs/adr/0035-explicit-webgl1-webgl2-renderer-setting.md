# ADR-0035：渲染器设置区分 WebGL1 与 WebGL2

- 状态：接受
- 日期：2026-12-18
- 关联：修订 [ADR-0030](./0030-webgl-frame-presenter.md) 与
  [ADR-0032](./0032-default-canvas2d-presenter.md) 的 WebGL 选择方式

## 背景

渲染器设置此前只有单一的「WebGL」选项，宿主把 `webgl`、`webgl1`、`webgl2` 全部折叠为
`webgl`，呈现器再按 WebGL2 → WebGL1 自动探测。用户无法确认当前运行在哪个版本，
也无法在支持 WebGL2 的浏览器上强制走 WebGL1 路径做对比或排查兼容问题。

## 决策

1. **设置项拆分为 Canvas2D / WebGL1 / WebGL2**：`RendererMode` 取
   `canvas2d | webgl1 | webgl2`，默认仍为 `canvas2d`。旧版持久化或 URL 中的
   `webgl` 兼容映射为 `webgl2`。
2. **显式版本只探测对应上下文**：呈现器偏好新增 `webgl1` / `webgl2`；
   `webgl1` 只请求 `getContext("webgl")`，`webgl2` 只请求 `getContext("webgl2")`，
   不可用时回落到 2D Canvas。`auto` 与旧版 `?renderer=webgl` 保留
   WebGL2 → WebGL1 → 2D 的自动探测顺序。
3. **宿主统一按模式转换偏好**：直接模式与 OS 模式通过同一映射创建呈现器，
   切换渲染器时仍即时替换 canvas 并同步 M3G 后端槽。

## 后果

- 正面：设置面板与 URL 可明确选择 WebGL1 或 WebGL2；在同时支持两者的浏览器上，
  选择 WebGL1 会真正走 WebGL1 路径，便于对比与排查。
- 代价：显式 WebGL2 在仅支持 WebGL1 的环境不会再自动降级到 WebGL1，而是回落
  Canvas2D；旧版通用 `webgl` 偏好仍保留自动探测行为。
- 被否决：继续只暴露一个「WebGL」按钮再附加只读版本提示（用户无法强制切换版本）；
  让显式 WebGL2 自动降级到 WebGL1（会掩盖版本选择，与区分版本的目标冲突）。
