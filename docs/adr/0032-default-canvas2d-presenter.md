# ADR-0032：Web 宿主默认使用 Canvas2D 呈现器

- 状态：接受
- 日期：2026-12-18
- 关联：修订 [ADR-0030](./0030-webgl-frame-presenter.md) 与
  [ADR-0031](./0031-m3g-optional-webgl-backend.md) 的默认选择；沿用
  [ADR-0005](./0005-rgba-surface-bitmap-fonts.md) 的 RGBA surface 基线

## 背景

[ADR-0030](./0030-webgl-frame-presenter.md) 让浏览器宿主在未配置时自动优先选择
WebGL2/WebGL1 呈现器，[ADR-0031](./0031-m3g-optional-webgl-backend.md) 又让硬件 GPU
环境默认尝试 M3G WebGL2 后端。但无头核心与逐像素测试都以软件光栅器为基线，Canvas2D
路径的像素结果确定、启动不需创建 WebGL 上下文，也不受驱动、context lost 或软件 GL
性能差异影响。默认走 GPU 路径会让普通用户首先落入非基线路径。

## 决策

1. **渲染器设置默认 Canvas2D**：`rendererMode.ts` 在 `localStorage` 缺失或非法时回落到
   `canvas2d`；设置面板、直接模式与 OS 模式都遵循同一默认值。已持久化的用户选择保持不变。
2. **呈现器 API 默认 2D**：`createFramePresenter` / `createOffscreenPresenter` 的缺省
   preference 改为 `2d`；`resolveRendererPreference` 对缺失/未知 `?renderer=` 也回落
   `2d`。呈现器 API 显式传入 `auto` 时仍按 WebGL2 → WebGL1 → 2D 探测，宿主中的
   `?renderer=webgl` 仍强制尝试 WebGL 并在不可用时回落 2D。
3. **M3G GPU 后端随 WebGL 呈现器显式启用**：默认 Canvas2D 下不创建 M3G WebGL2 后端，
   使用软件光栅器；用户切到 WebGL 或传 `?renderer=webgl` 时才按 `?m3g=` 设置启用。
4. **测试与文档同步**：单元测试断言缺失/非法设置默认 Canvas2D、presenter 默认不探测
   WebGL，显式 `webgl` / `auto` 仍保留原行为。

## 后果

- 正面：默认路径与 Node/逐像素基线一致，启动更确定，不依赖浏览器 GPU 能力或驱动；
  需要 GPU 加速的用户仍可在设置面板或 URL 中显式选择 WebGL。
- 代价：启用 WebGL 呈现器或 M3G GPU 后端不再开箱即得，需用户或链接显式开启；
  WebGL 路径的回归测试需带 `?renderer=webgl`。
- 被否决：彻底删除 WebGL 路径（仍保留为可选加速与 M3G 后端载体）；仅在 UI 隐藏默认值
  而保留 presenter 的 `auto` 缺省（会导致直接调用宿主 API 时仍默认探测 WebGL）。
