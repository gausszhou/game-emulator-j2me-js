# ADR-0019：屏幕分辨率档案（176×208 / 240×320）

- 状态：接受（部分被 [ADR-0026](./0026-profile-resolution-settings-panel.md) 修订：分辨率不再独立切换与持久化）
- 日期：2026-12-16
- 关联：修订 [ADR-0015](./0015-symbian-shell-and-ams.md) §4 · [Symbian OS 方案](../symbian-os-plan.md)

## 背景

ADR-0015 §4 曾决定只支持 240×320 一种整屏尺寸，不为 N-Gage/S60v1/v2 保留 176×208。
实现上因此把 `SCREEN = { width: 240, height: 320 }` 写死在 Screen、各视图、状态栏/软键栏、
Shell 测试和 Web 宿主的 DisplayHost 里。

实际兼容性验证需要模拟不同年代设备的屏幕：176×208（N-Gage/S60v1/v2 世代，普通模式应用区
176×160）与 240×320（S60 3rd，普通模式应用区 240×272）。要求通用地支持两套档案，
不针对任何单一游戏写特例，并能在浏览器设置页与 Symbian 系统设置页切换、持久化。

## 决策

1. **尺寸档案集中定义**：`packages/symbian/src/types.ts` 导出 `SCREEN_SIZES`
   （`176x208` 与 `240x320`）、`DEFAULT_SCREEN_SIZE`、`ScreenSize`/`ScreenSizeId`、
   `resolveScreenSize`、`screenSizeId`、`screenSizeLabel`、`nextScreenSizeId`。
   `SCREEN` 保留为默认 240×320 的兼容导出；`appArea(fullscreen, size?)` 按传入尺寸扣掉
   状态栏（24）与软键栏（24）。
2. **Screen 可重建**：`Screen` 持有可替换的 `Surface`/`Graphics`，提供 `width`/`height`/`resize(size)`；
   尺寸未变化时 `resize` 返回 false。所有视图、状态栏、软键栏、列表、网格从
   `screen` 或 `graphics.surface` 读取当前尺寸，不再引用固定常量。
3. **响应式布局**：
   - 宫格在宽度 <240 时用 2 列、每格 88px，240 宽及以上维持 3 列；
   - 选项、设置、任务页按可用内容高度动态压缩行高并处理滚动窗口；
   - 安装对话框在矮屏按可用高度缩短。
4. **会话与宿主同步**：
   - `Shell` 构造可接收 `screenSize`，提供 `setScreenSize()`；
   - `RuntimeSession` 按档案创建应用区，`setScreenSize()` 重建 DisplayHost 尺寸；
     运行中会话收到 `sizeChanged(w,h)`，后台暂停会话只换缓冲、不重入字节码；
   - `OsHost` 把分辨率传给新建会话，切换时同步 Shell 与所有任务并重设 canvas；
   - 直接运行模式的 `useEmulator` 同步调整 DisplayHost 与 canvas，canvas CSS 使用内在宽高比。
5. **持久化与设置 UI**：
   - 浏览器设置面板提供「屏幕分辨率」按钮，持久化到 localStorage `j2me:screen-size`；
   - Symbian 系统设置页提供「屏幕尺寸」项，持久化到 OS 存储 `custom:screenSize`；
   - 宿主启动时读取 `custom:screenSize` 并同步浏览器设置状态。

## 后果

### 正面

- 同一套界面绘制代码同时支持 176×208 与 240×320，不维护两套坐标表；
- Symbian 外壳、应用会话、多任务后台缓冲、直接运行模式与 canvas 尺寸保持一致；
- 默认档案仍为 240×320，既有测试与存档路径不受影响；
- 新增分辨率只需扩展 `SCREEN_SIZES` 并检查布局度量，不触碰具体游戏逻辑。

### 负面 / 代价

- 视图与 UI 绘制件必须显式感知动态尺寸，新增视图不能再直接引用固定 `SCREEN`；
- 更多竖屏尺寸档案（128×160、176×220、208×208 等）与完整 DeviceProfile（平台字符串、键码表、字体集）当时待后续实现，已由 ADR-0020 落地（尺寸范围由 ADR-0025 收敛为最大 240×320）；
- 应用若自行写死 240×320 坐标，在 176×208 下可能溢出，属于应用自身适配差异，
  宿主不按游戏特判。

### 被否决的备选

| 备选 | 否决理由 |
| --- | --- |
| 继续只支持 240×320 | 无法验证经典 S60v1/v2 设备尺寸与对应游戏布局 |
| 为 176×208 复制一套 layouts 坐标 | 维护双份坐标，容易和默认布局分叉 |
| 只做状态栏缩放、应用区仍 240×320 | 画布尺寸与真机语义不符，DisplayHost 的 getWidth/getHeight 会错 |
| 在游戏层按名称改分辨率 | 针对单一游戏的硬编码，违反通用实现约束 |
