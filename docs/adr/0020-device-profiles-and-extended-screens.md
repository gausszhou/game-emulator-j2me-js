# ADR-0020：设备档案与扩展屏幕尺寸

- 状态：接受（尺寸/档案集合部分被 [ADR-0025](./0025-screen-scope-portrait-240x320.md)、[ADR-0026](./0026-profile-resolution-settings-panel.md) 修订）
- 日期：2026-12-16
- 关联：修订 [ADR-0019](./0019-screen-resolution-profiles.md) · 补充 [ADR-0015](./0015-symbian-shell-and-ams.md)

## 背景

ADR-0019 只提供 176×208 与 240×320 两套屏幕档案；`packages/j2me/src/DeviceProfile.ts`
已有 Sony Ericsson S700、Nokia 6230、Samsung SGH-E700 三份档案，但 Web 宿主从未读取它们，
`microedition.platform` 始终是运行时默认值 `j2me-emulator`。

兼容性验证需要覆盖 S60 早期与后期机型的典型屏幕（128×160、176×208、176×220、
208×208、240×320、320×240、360×640），并让用户能在浏览器设置里选择设备档案，
同时把平台字符串注入运行时。

## 决策

1. **屏幕尺寸档案扩展为七套**（`packages/symbian/src/types.ts`）：
   `128x160`、`176x208`、`176x220`、`208x208`、`240x320`（默认）、`320x240`、`360x640`。
   默认仍是 240×320；设置页与宿主可通过同一个 `SCREEN_SIZES` 列表循环/点选。
2. **DeviceProfile 扩展**（`packages/j2me/src/DeviceProfile.ts`）：
   保留 S700 作为默认；新增 S700i、W900i、Nokia N-Gage（176×208）、Nokia 6600（176×220）、
   Nokia E71（320×240）、Nokia N97（360×640）。每份档案包含：
   - 名称、平台串与原生宽高；
   - 完整 `keymap`（方向/选择/左右软键/数字键/星/井的 MIDP 键码）与 `softkeys`；
   - `fontSet`（字体集标识与 small/medium/large 三档字号）；
   - `applyDeviceProfile` 同步写入 `microedition.platform`、`j2me.screen.*`、
     `j2me.key.*`、`j2me.softkey.*`、`j2me.font.*` 系统属性。
   所有档案尺寸都能映射回 `SCREEN_SIZES`（`deviceProfileSizeId`），新增
   `findDeviceProfileBySize(width, height)` 供反向查找。
3. **Web 宿主接入设备档案**（`apps/web/src/emulator/deviceProfile.ts`）：
   - 持久化到 localStorage `j2me:device-profile`，非法值回落默认 S700；
   - 选择设备档案时同步更新 `microedition.platform` 与 `j2me.screen.width/height`
     系统属性，并把整屏分辨率切到该档案的原生尺寸（仍允许之后单独改分辨率覆盖）；
   - `?device=<id>` 启动参数可显式覆盖档案与原生分辨率，非法 id 忽略；
   - 设置面板新增「设备档案」下拉（取代固定平台串），与「屏幕分辨率」「屏幕滤镜」等同组；
   - 浏览器直接运行模式、Symbian OS 模式共享同一份 `deviceProfile` 状态：
     `OsHost` 把完整设备档案传给新建 `RuntimeSession`，切换档案时同步更新已有任务的
     平台串/键码表/字体集系统属性与 Shell/会话/canvas 尺寸。
4. **矮屏布局适配**：128×160 下安装对话框高度夹到软键栏之上（最小 56px），
   选项页行高最小 20px，待机时钟不再上移压到运营商文字；其余页面按现有动态度量计算。
5. **运行时系统属性**：`RuntimeSession` 接受 `deviceProfile`（或 `platform`）选项并写入
   `microedition.platform`、键码表/字体集属性与 `j2me.screen.width/height`
   （随 `setScreenSize` 更新），提供 `setPlatform` / `setDeviceProfile` 供运行中任务同步；
   直接运行模式在创建 Runtime 时通过 `applyDeviceProfile` 写入同一组属性。

## 后果

### 正面

- 浏览器设置可直接切换设备档案与七套分辨率，平台串、应用区尺寸、shell/canvas
  与持久化状态保持一致；
- `?device=` 参数可用于复现某机型的平台字符串与布局，不需要改代码；
- 全部机型映射由共用数据结构驱动，不针对具体游戏特判。

### 负面 / 代价

- 设备档案仍只是「名称 + 平台串 + 宽高」，字体集、键码表、软键码等完整字段尚未建模；
- 设备档案与分辨率是两个独立设置：先选档案再手动改分辨率时，平台串保持所选档案，
  界面显示二者各自的值；
- 选择设备档案时，宿主虚拟方向键/软键使用该档案的 keymap/softkeys，字号跟随
  fontSet.medium（Samsung 128×160 为 12px，其余为 14px）；实体键盘映射与字号仍可被
  用户随后手动修改覆盖；
- 更多真实硬件能力（振动、无线电等）仍按既有 PAL 可选能力降级。

### 被否决的备选

| 备选 | 否决理由 |
| --- | --- |
| 只增加屏幕尺寸，不暴露设备档案 | 无法验证 `System.getProperty("microedition.platform")` 分支 |
| 把设备档案与分辨率绑成单一枚举 | 测试常需要「某平台串 + 另一分辨率」组合 |
| 在核心包硬编码机型适配逻辑 | 违反通用实现约束与包边界 |
