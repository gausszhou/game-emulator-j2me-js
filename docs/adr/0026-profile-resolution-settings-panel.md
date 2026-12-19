# ADR-0026：分辨率由设备档案决定，设置面板与设备档案收敛

- 状态：接受（设备档案列表由 [ADR-0054](./0054-remove-ngage-device-profile.md) 修订为
  Sony Ericsson S700 / Nokia 6600 两档）
- 日期：2026-12-16
- 关联：修订 [ADR-0019](./0019-screen-resolution-profiles.md)、[ADR-0020](./0020-device-profiles-and-extended-screens.md)、
  [ADR-0025](./0025-screen-scope-portrait-240x320.md)；补充设置面板 UI 交互

## 背景

设备档案已经包含屏幕宽高，但 Web 设置面板与 Symbian 系统设置页仍单独提供「屏幕分辨率」
按钮/设置项，并各自持久化 `j2me:screen-size` / `custom:screenSize`；设备档案切换时还要
再同步一次分辨率，存在两套会漂移的状态。同时：

- 设备档案列表包含多个同分辨率或已不用的机型（S700i / W900i / Nokia 6230 /
  Samsung SGH-E700），其中 S700i / W900i 与 S700 完全同尺寸，Samsung 是唯一 128×160/12px 字体档；
- 字体渲染与字号混在「画面设置」中，缩放仍占顶部工具栏的一个下拉框；
- 工具栏截图在 OS 外壳模式下始终取直接运行模式的 canvas ref（OS 模式下为 null），
  点击后固定返回失败。

## 决策

1. **分辨率仅由当前设备档案派生**：
   - Web 设置面板移除独立的「屏幕分辨率」按钮组；`useEmulator.screenSize` 改为由
     `deviceProfile` 派生的只读 `computed`，不再读取或写入 `j2me:screen-size`；
   - `OsHost` 移除 `screenSize` 构造选项、`setScreenSize()` 与 `custom:screenSize`
     读写；构造与 `setDeviceProfile()` 只按档案的宽高调整 Shell/会话/canvas；
   - 旧 `j2me:screen-size` / `custom:screenSize` 持久化值保留在原存储中但不再读取，
     不再产生新的写入；
   - 低层 `packages/symbian` 的 `SCREEN_SIZES` / `Shell.setScreenSize()` /
     `RuntimeSession.setScreenSize()` 仍作为平台尺寸能力保留给外壳内部、宿主与测试，
     不暴露为独立用户设置。
2. **设备档案收敛为三档**：Sony Ericsson S700（240×320，默认）、Nokia N-Gage（176×208）、
   Nokia 6600（176×220）。移除 S700i / W900i（与 S700 同尺寸）、Nokia 6230（208×208）、
   Samsung SGH-E700（128×160，连带 `ark-pixel-compact` 字体集）；旧 `?device=` 与
   `j2me:device-profile` 中的移除 ID 归一为默认 S700。
3. **设置面板分组与缩放迁移**：字体渲染与字号从「画面设置」拆出为独立「字体设置」分组；
   缩放从顶部工具栏 `<select>` 迁入设置面板「画面设置」的按钮组（`ZOOM_LEVELS` 抽到
   `apps/web/src/emulator/zoom.ts` 共用），缩放仍通过 `.device` 的 CSS zoom 实现。
4. **截图目标修正**：`useEmulator.screenshot(canvas?)` 接受待截图画布；App 按当前模式
   传入可见画布（直接模式 `canvas`、OS 模式 `osCanvas`），继续使用 `toBlob` + 延迟释放
   Blob URL 的下载方式。

## 后果

### 正面

- 分辨率只有一个来源（设备档案），切换档案自动重排 Shell、所有任务会话、直接运行
  DisplayHost 与 canvas，不再存在两套状态不同步；
- 设置面板结构更清晰（音效 / 画面 / 字体 / 按键显示），顶部工具栏不再拥挤；
- OS 外壳与直接运行模式的截图都能触发 PNG 下载；
- 设备档案列表只保留有实际差异的三档机型。

### 负面 / 代价

- 128×160 / 208×208 仍保留在低层 `SCREEN_SIZES` 与 Symbian 测试中，但不再有用户可选的
  设备档案；若后续需要对应机型需重新加入档案（并评估字体档）；
- 用户无法再独立于档案微调分辨率；已有 `j2me:screen-size` / `custom:screenSize` 值被忽略；
- 导出/调试 API 中 `useEmulator` 不再返回 `setScreenSize`，依赖它的外部脚本需改用
  `setDeviceProfile`。

### 被否决的备选

| 备选 | 否决理由 |
| --- | --- |
| 保留分辨率按钮但隐藏设备档案同步 | 两套状态仍可能漂移，与「档案包含分辨率」冲突 |
| 让设备档案只提供平台串、解析度仍单独选 | 用户需要手动再次选择，增加设置步骤 |
| 在工具栏保留缩放下拉并把字体设置也放工具栏 | 工具栏按钮继续膨胀，设置项分散 |
