# ADR-0011：Web 宿主采用 Vue 3 + TypeScript

## 状态

已接受（2026-12-13）

## 背景

宿主从最初的「拖入 JAR + 一块 canvas」长到了主题机身、游戏库、手柄、
缩放、截图、全屏等状态。手写 DOM 同步需要自己维护 `hidden`、按钮文案、
主题 dataset 与循环，容易漏更新，组件化收益开始大于引入框架的成本。

## 决策

1. `apps/web` 使用 **Vite 7 + Vue 3**，单文件组件（`<script setup lang="ts">`）。
2. 不引入 UI 组件库：主题机身继续用普通 DOM + CSS `data-theme`，
   避免组件库样式与像素风外壳冲突。
3. 模拟器状态与 DOM 解耦到 composables：
   - `useEmulator`：Runtime / DisplayHost / RAF 循环 / 键盘 / 手柄 / 缩放 / 截图；
   - `useLibrary`：IndexedDB 游戏库的增删导入导出；
   - 音频、RMS、占位画面各自独立模块。
4. 核心 `packages/j2me`、`packages/midp` 依旧 **DOM-free、无 Vue 依赖**（ADR-0002）。
5. 类型检查使用 `vue-tsc --noEmit`，模板参与检查；测试仍用 Vitest。

## 后果

- 宿主包体从约 50 KB gzip 增至约 78 KB gzip（Vue runtime），仍远低于 800 KB 预算；
- 主题、库、手柄状态由响应式数据驱动，减少手工 DOM 操作；
- 模板错误能在 `pnpm typecheck` 阶段暴露；
- 后续加设置面板、键位重映射或存档管理不需要再改渲染循环。

## 备选方案

- 继续手写 DOM：零依赖、包体最小，但状态同步成本持续上升；
- React：生态更大，但与现有 TypeScript 工具链和 Horseless 组件风格无明显优势；
- Svelte：包体更小，团队与现有项目经验不足，收益不确定。
