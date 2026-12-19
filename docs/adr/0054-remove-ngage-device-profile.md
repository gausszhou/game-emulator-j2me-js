# ADR-0054：设备档案移除 Nokia N-Gage

- 状态：接受
- 日期：2026-12-20
- 关联：修订 [ADR-0026](./0026-profile-resolution-settings-panel.md) 的设备档案列表；
  保留 [ADR-0025](./0025-screen-scope-portrait-240x320.md) 的低层屏幕尺寸能力。

## 背景

[ADR-0026](./0026-profile-resolution-settings-panel.md) 将用户可选设备档案收敛为三档：
Sony Ericsson S700（240×320，默认）、Nokia N-Gage（176×208）与 Nokia 6600（176×220）。
N-Gage 是其中唯一提供 176×208 的档案，但设置面板不需要继续提供这一机型；低层
`SCREEN_SIZES` 中的 176×208 属于 Shell / 测试用屏幕尺寸能力，与设备档案列表独立。

## 决策

1. 从 `@gausszhou/j2me` 的 `DEVICE_PROFILES` 移除 `nokia-ngage`，用户可选设备档案仅保留
   Sony Ericsson S700（240×320，默认）与 Nokia 6600（176×220）。
2. 旧 `?device=nokia-ngage` 与持久化值 `j2me:device-profile=nokia-ngage` 归一为默认 S700；
   不迁移到其他机型。
3. `packages/symbian` 的 `SCREEN_SIZES` / `Shell` / `RuntimeSession` 仍保留 176×208 等低层
   屏幕尺寸，供 Shell、宿主与测试使用，不作为独立用户设置暴露。
4. 不删除 N-Gage 主题（`?theme=ngage`）；主题与设备档案相互独立。

## 后果

### 正面

- 设置面板与 `?device=` 的设备档案列表更精简，仅保留两种实际可切换档案；
- 设备档案与屏幕尺寸的职责边界保持清晰，低层屏幕能力不受影响。

### 代价与限制

- 不再提供 176×208 的原生档案快捷入口；需要用 176×208 验证时仍可在 Shell / 测试层直接
  指定屏幕尺寸；
- 旧链接 `?device=nokia-ngage` 会回落到 240×320 默认档案。

### 被否决的备选

- **仅在 Web 设置面板隐藏，核心保留档案**：`?device=` 与公开 `DEVICE_PROFILES` 仍会暴露
  该档案，行为不一致；
- **把 N-Gage 改名为 176×208 通用档案**：仍是在提供用户不需要的机型档案，且平台串与名称
  会失真。
