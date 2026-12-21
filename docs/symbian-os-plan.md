# Symbian OS 外壳实现方案

> 状态：**已完成**。ADR-0015 已接受；S0（存储与迁移）、S1（安装链路）、
> S2（屏幕与界面）、S3（运行时接入）、S4（安装 UI）、S5（多应用生命周期）与
> S6（卸载/升级/每应用存档隔离与设置页）均已完成。
>
> 渲染边界后续由 [ADR-0028](./adr/0028-zrender-symbian-ui.md) 重构：
> `packages/symbian` 只留状态机、只读快照与纯布局，zrender 渲染器位于
> 浏览器专用的 `packages/symbian-ui`。分辨率与设备档案以 ADR-0019 / ADR-0020 /
> ADR-0025 / ADR-0026 为准。
>
> 目标：把现在的「拖入 JAR 就直接全屏跑一个 MIDlet」，改造成「拖入 JAR 会**安装**进
> 一个 Symbian S60 系统，出现在菜单里，点图标才启动；退出回到菜单；可以卸载」。
>
> **已定决策**（ADR-0015，渲染边界由 ADR-0028 修订）：
> - **OS 层是 `packages/symbian`（包名 `@gausszhou/j2me-symbian`）**，与模拟器同为
>   DOM-free，逻辑不在宿主层；
> - **渲染走 zrender**：`packages/symbian` 产出只读快照与纯布局，
>   `packages/symbian-ui` 用 zrender Canvas 渲染器绘制并接管 OS 界面点击；
> - **外壳与主题完全解耦**：外壳是独立开关，任何主题下都能开/关；
> - **竖屏、最大 240×320**；可用分辨率由设备档案决定，不为 N-Gage 单独维护横屏。

## 1. 目标与非目标

### 目标

1. **拖入 JAR = 安装**：弹出 S60 风格的安装确认 → 进度 → 「已安装」，图标出现在主菜单。
2. **系统感**：开机/待机界面、状态栏（信号/电量/时钟）、九宫格主菜单、软键、选项菜单。
3. **应用生命周期**：启动 → 前台运行 → 切后台（`pauseApp`）→ 退出（`destroyApp`）→ 回菜单。
4. **多应用共存**：安装多个应用，各自独立的 VM 实例、独立 RMS 存档、独立图标。
5. **可卸载**：菜单里「删除」应用，连带清掉它的存档（可选保留）。
6. **每应用存档隔离**：`RecordStore` 名映射到应用命名空间，迁移现有 localStorage 数据。

### 非目标（明确不做）

| 不做 | 原因 |
| --- | --- |
| 真正的 Symbian `.sis` / `.sisx` 安装包 | 那是 ARM 原生二进制，无法在 JS 里执行 |
| Symbian 原生 C++ 应用、AVKON 控件库 | 与 J2ME 运行时无关，工作量等同重写系统 |
| 系统级 API（通讯录、短信、拍照、蓝牙） | 需要真实设备能力；MIDP 层也只做了形状 |
| 多窗口/真分屏 | S60 v3 本身就是单前台 + 任务列表，不做伪多窗口 |
| 完整的 S60 主题引擎 | 只做一套 S60 默认外观 + 复用现有主题切换 |

### 与现有实现的关系

**不重写模拟器**。J2ME 内核（`packages/j2me`）、MIDP（`packages/midp`）保持不动，
只在它们之上加一层 **OS 外壳（AMS = Application Management Software）**。
`useEmulator` 从「唯一的运行入口」降级为「OS 调用的一个运行时服务」。

## 2. 现状盘点（可以复用什么）

| 现有资产 | 复用方式 |
| --- | --- |
| `Suite.fromJar` + `Jar` | 安装时解析清单：`MIDlet-Name`/`Vendor`/`Version`/`MIDlet-1..n`/`MIDlet-Icon` |
| `decodePng` / `decodeGif` | 解出应用图标直接当菜单图标 |
| `Runtime` + `Interpreter` + `DisplayHost` | 每个应用一套实例，天然隔离 |
| `DisplayHost.onServiceRepaints` / `onDestroy` | 已有钩子，正好做生命周期接入 |
| `apps/web/src/library.ts`（IndexedDB） | 升级成「系统存储」：应用库 + 文件系统 + 每应用 RMS |
| `keymap.ts` / `SvgButtons` | 键位映射复用；OS 层再加「软键」语义 |
| `layouts/` 主题 | 新增第三个主题 `symbian`，与其他主题并列 |
| `diagnostics` | OS 层事件也走它，便于排查 |

关键约束：**`DisplayHost(width, height)` 已经是参数化的**，所以「应用区比整屏小」
这件事不需要改内核。当前唯一硬编码在 `useEmulator` 里的常量是
`SCREEN_WIDTH/SCREEN_HEIGHT = 240/320`，方案里把它上提为「屏幕尺寸（恒定 240×320）」
与「应用区尺寸（272 或 320，取决于全屏模式）」两个概念：

```ts
// packages/symbian/src/types.ts / layout/chrome.ts
export const STATUS_BAR_HEIGHT = 24;
export const SOFTKEY_BAR_HEIGHT = 24;
// appArea(fullscreen, size) 与 layout*() 只产出几何，不碰像素。
```

`osShell = off` 时直接 `DisplayHost(240, 320)`（今天的行为，全屏跑）；
`osShell = on` 时 `DisplayHost(240, 272)`，应用调 `setFullScreenMode(true)` 后
切到 `240×320` 并由 OS 撤回两栏。

## 3. 总体架构

```
┌──────────────────────────────────────────────────────────┐
│  宿主 apps/web（薄，只做 I/O）                              │
│  ├ 挂载 canvas、驱动 rAF、转发按键与点击意图                │
│  ├ 应用帧 LCD 滤镜、字体模式、设备档案与缩放                 │
│  ├ IndexedDB 适配（OsStorage 的浏览器实现）+ 拖放接管        │
│  └ 机身 DOM/SVG（手机壳、按键、命中区，沿用现有 SvgButtons）  │
└───────────────┬──────────────────────────────────────────┘
                │ 只读快照 / 语义意图 / OsStorage / 键事件
┌───────────────┴──────────────────────────────────────────┐
│  packages/symbian-ui（浏览器渲染器）                       │
│  ├ zrender Canvas 场景（常驻对象增量更新）                  │
│  ├ 状态栏 / 软键栏 / 应用帧 Image / OS 界面点击命中          │
│  └ 字体渲染、图标最近邻缩放、应用帧 LCD 滤镜                 │
└───────────────┬──────────────────────────────────────────┘
                │ ShellSnapshot + 纯布局
┌───────────────┴──────────────────────────────────────────┐
│  packages/symbian（OS 层，DOM-free）                       │
│  ├ ams.ts    安装 / 启动 / 切后台 / 卸载                    │
│  ├ store.ts  OsStorage 接口 + 记录类型                     │
│  ├ uid.ts    SHA-1 → 应用身份                              │
│  ├ snapshot.ts 只读界面快照                                 │
│  ├ layout/   各视图纯几何布局                               │
│  ├ shell.ts  状态机与点击语义                               │
│  ├ input.ts  S60 键 ↔ OS 动作 / MIDP 键码                  │
│  └ theme.ts  S60 配色与度量                                │
└───────────────┬──────────────────────────────────────────┘
                │
┌───────────────┴──────────────────────────────────────────┐
│  现有 J2ME 运行时（不改）                                  │
│  packages/j2me  ·  packages/midp  ·  emulator（宿主能力）   │
└──────────────────────────────────────────────────────────┘
```

设计原则：**OS 层与模拟器同属 DOM-free**。安装、生命周期、快照与布局都在 Node 里
跑单测；界面绘制、点击命中和应用帧合成由浏览器专用的 zrender 渲染器负责，视觉与
点击回归交给真实浏览器 e2e（ADR-0028）。

## 4. 需要决策的点（每条对应一个 ADR 草案）

### D1. 目标机型与屏幕

选 **S60 3rd Edition（240×320 QVGA）**，且**只做这一种分辨率**：

| 方案 | 结论 |
| --- | --- |
| **S60v3 240×320** | 采用。与现有 canvas 尺寸完全一致 |
| S60v1/v2 176×208 | **否决**：不为 N-Gage 维护第二套分辨率。N-Gage 主题仍按 240×320 屏幕工作，只是机身图不同 |
| 320×240 横屏 | 否决：与 `layouts` 的竖屏假设冲突 |

> 注意：`240×272` **不是**第二套分辨率，而是 240×320 屏幕里扣掉状态栏与软键栏后的
> 应用区高度。整屏恒为 240×320，只有应用区高度在两种模式下变化。

布局分配（S60v3 真实行为）：

- **普通模式**：应用区 `240×272`，顶部 24px 状态栏、底部 24px 软键栏由 OS 绘制；
- **全屏模式**（应用调用 `setFullScreenMode(true)`）：应用区 `240×320`，OS 隐藏两栏，
  软键栏半透明覆盖 —— 现有 `Canvas.setFullScreenMode` 已实现，只需让 `DisplayHost`
  能改尺寸并通知 `sizeChanged`。

### D2. 安装模型

拖入 JAR 后**不再立即运行**，而是走安装流程：

```
拖放 → 校验（能解析、有 MIDlet-1） → 「安装 应用名?」确认框
     → 进度条（读资源 / 解图标） → 「已安装」提示 → 图标出现在菜单
```

- **应用身份 UID**：`sha1(jar 字节)` 的前 8 字节十六进制，保证同一 JAR 重复安装是「覆盖升级」而不是新增；
- **版本比较**：同 UID 且 `MIDlet-Version` 更高 → 提示「升级」；更低 → 拒绝并说明；
- **失败场景**（都要有 S60 风格提示，不能静默）：
  不是 ZIP / 无 `MIDlet-1` / 类版本超出 CLDC 1.1 / 缺 `MicroEdition-Configuration`；
- **保留快速通道**：设置里可开「拖入即运行」（就是现在的行为），默认关闭。

### D3. 应用存储与文件系统

把 `library.ts` 升级为系统存储（IndexedDB，库名 `symbian-fs`）：

| store | 内容 |
| --- | --- |
| `apps` | 应用元数据（uid、名称、厂商、版本、midlets、图标、安装时间、最后启动） |
| `blobs` | JAR 原始字节（与 `apps` 分表，避免列表查询搬运大字节） |
| `rms` | 每应用存档：键 `应用uid/RecordStore名` |
| `settings` | 系统设置（主题、音量、是否「拖入即运行」、语言） |

「文件系统」只做**展示用的路径映射**，不实现真实目录操作：

```
C:\system\apps\<uid>\   → 应用安装目录（元数据 + jar）
C:\system\apps\<uid>\rms\  → 该应用存档
E:\（存储卡）           → 另一个 IndexedDB 库，用于「装到存储卡」的选项
```

这样「应用管理」界面能显示安装位置，符合 S60 观感，但不引入完整 FS 语义。

### D4. 生命周期与多应用

| OS 事件 | MIDP 回调 |
| --- | --- |
| 启动应用 | `newInstance` → `startApp()` |
| 切到后台（来电/打开别的应用） | `pauseApp()`，停止 `runSlice` |
| 切回前台 | `startApp()`（MIDP 规范：resume 也走 `startApp`） |
| 用户退出 / 系统回收 | `destroyApp(true)` → `notifyDestroyed` → 释放 Runtime |
| 应用自己 `notifyDestroyed` | OS 收到 `onDestroy` → 回菜单 |

- **每个应用独立 `Runtime`**：堆、静态字段、RMS 全隔离，符合 J2ME 套件隔离语义；
- **只有前台应用跑 `runSlice`**：后台应用的定时器/线程暂停（真机也是这样），
  Java 堆、线程栈、画面缓冲与独立音频会话原样保留；切回前台走 `startApp` 继续；
- **内存上限**：默认保留 4 个任务 Runtime（`OsHostOptions.maxTasks` 可配置，至少 2），
  超出时按 LRU 销毁最久未用的后台任务（`destroyApp(true)` + 停音频）并回调提示，
  前台任务永不淘汰；
- **回主菜单**：手机模型底部的「主页」导航键只调用 `pauseApp` 挂起当前
  游戏，任务留在任务列表中，可从菜单重新进入或启动其他游戏后再切换回来。
- **底部导航**：手机模型底部有「返回」「主页」「任务列表」三键；「返回」在非待机视图触发当前右软键的返回/取消语义
  （应用内仍透传给应用），「任务列表」支持 OK 切换、左软键清空全部会话并回主菜单、右软键返回。

### D5. 输入映射

S60 的设备键与 MIDP 键码映射：

| S60 物理键 | MIDP 键码 | OS 语义 |
| --- | --- | --- |
| 方向键 | `-1/-2/-3/-4` | 导航 |
| 中键（确认） | `-5` | 确认 / `FIRE` |
| 左软键 | `-6` | 透传给应用（有 `Command` 时由 LCDUI 触发命令菜单/第一项） |
| 右软键 | `-7` | 透传给应用（有 Exit `Command` 时触发，否则 Canvas 收到 `keyPressed(-7)`） |
| 挂断 | 独立 OS 挂断动作 | 切到后台（`pauseApp` 并回菜单，任务保留；真正退出走 `closeApp` / `notifyDestroyed`） |
| 通话 | `-6` | 透传（或切后台） |
| 数字键 | `0-9`、`*`、`#` | 直接透传 |

OS 层在 `app` 状态下**不再拦截任何 MIDP 键码**（含左右软键 -6/-7，全部交给应用），
在 `menu`/`standby` 等系统视图下软键由 OS 使用；挂断键动作 `Shell.hangup()`
只把当前应用切到后台（`pauseApp` 并回菜单，任务与内存状态保留），不再借用
右软键码 `-7`，也不关闭应用；真正退出由应用 `notifyDestroyed` 或宿主 `closeApp()` 负责。
真机语义：右软键是软键 2，Canvas 游戏会收到 `-7` 并自行决定暂停/返回/菜单；
游戏不处理时只是无操作，不会静默退出 MIDlet。

### D6. 外壳与主题解耦（已定）

两个概念**正交**，互不依赖：

| 层 | 管什么 | 取值 |
| --- | --- | --- |
| **主题（theme）** | 机身外观：外壳图、按键形状与命中区、配色 | `classic` / `ngage` /（可选）`symbian` |
| **系统外壳（osShell）** | 屏幕**内容**的层次：待机 → 菜单 → 应用 | `on` / `off` |

- `osShell = off`：就是现在的行为——拖入 JAR 直接全屏运行，退出即结束；
- `osShell = on`：走安装/菜单/启动那一套，**无论当前是哪个主题**；
- 开关放在系统设置里（`settings.osShell`），**默认 `on`**；
- 主题只管机身与按键，不参与「是否启用外壳」的判断。

**解耦带来的一个观感问题**（写在这里备查）：Classic 主题是 Nokia 216
（Series 30+，不是 Symbian），在它上面显示 S60 的九宫格菜单属于时代错位。
处理方式：不强行拦截，但在设置项旁边标注「外壳模拟 S60 界面，与机身年代可能不符」；
若需要，可另加 `symbian` 主题提供一致的机身，但**它不是外壳启用条件**。

## 5. 新增模块与文件

```
packages/symbian/                  @gausszhou/j2me-symbian（新增包，DOM-free）
├── package.json / tsconfig.json
├── src/
│   ├── types.ts      SCREEN、appArea、记录类型、默认设置
│   ├── uid.ts        同步 SHA-1 → uid
│   ├── store.ts      OsStorage / LegacySource 接口
│   ├── memory.ts     MemoryStorage（Node 单测用）
│   ├── migrate.ts    旧库迁移（幂等、失败不标记）
│   ├── screen.ts     240×320 屏幕缓冲、矩形拷贝、合成
│   ├── ams.ts        安装 / 启动 / 切后台 / 卸载        （S1）
│   ├── ui/           状态栏、软键栏、九宫格、列表、对话框（S2）
│   ├── views/        standby / menu / install / app    （S2）
│   ├── input.ts      S60 键映射                        （S2）
│   └── theme.ts      S60 配色与度量                     （S2）
└── test/
    ├── uid.test.ts        NIST 向量、padding 边界
    ├── store.test.ts      内存存储语义、删除级联、存档隔离
    └── migrate.test.ts    幂等、去重、失败不标记

apps/web/src/os/idb.ts            OsStorage 的 IndexedDB 实现 + 旧库读取源
apps/web/src/os/AppCanvas.vue     canvas 上屏（S2）
apps/web/src/layouts/symbian.css  可选机身主题（非启用条件）
```

对现有文件的改动：

| 文件 | 改动 |
| --- | --- |
| `apps/web/src/App.vue` | 按**开关**分流：`settings.osShell === "on"` 走 OS 外壳，否则保持现状。与 `theme` 取值无关 |
| `apps/web/src/library.ts` | 已改为适配层：对外 API 不变，内部走 `OsStorage`，首次运行自动迁移旧库 |
| `apps/web/src/emulator/useEmulator.ts` | 抽出 `RuntimeSession`（单应用运行时封装），供 AMS 复用；`canvasStyle`/缩放移到宿主 |
| `apps/web/src/emulator/rms.ts` | 改为对接 `OsStorage.loadRms/saveRms`，实现每应用隔离 |
| `apps/web/package.json` | 增加依赖 `@gausszhou/j2me-symbian` |

## 6. 关键时序

### 安装

```
用户拖入 game.jar
  → Shell 进入 install 状态（遮罩 + 「正在安装…」）
  → AMS.install():
      1. Jar 解析（失败 → 弹「文件已损坏」）
      2. Suite.fromJar 读清单（失败 → 弹「不是有效的 J2ME 应用」）
      3. uid = sha1(bytes)[0..8]
      4. 查 apps：同 uid 且版本更高 → 走升级；同 uid 同版本 → 提示「已安装」
      5. 解 MIDlet-Icon（PNG/GIF）→ 生成 48×48 菜单图标
      6. 写 blobs + apps，建 rms 命名空间
  → 「已安装」提示 → 回菜单，新图标高亮
```

### 启动 / 退出

```
菜单选中图标 → 确认
  → Shell 进入 app 状态（隐藏菜单）
  → AMS.launch(uid):
      Runtime/Interpreter/DisplayHost(240,272)
      installLcdui + installMedia + Font.setTextPainter
      newInstance(midlet) → startApp()
      rAF 循环：dispatchEvents → runSlice → render → present
  → 应用调 notifyDestroyed / 宿主 closeApp
  → destroyApp(true) → 释放 → 回菜单（图标恢复）
  → 用户按挂断
  → pauseApp() + 音频挂起 → 回菜单（任务保留在后台，可重新进入）
```

## 7. 分阶段里程碑

| 阶段 | 内容 | 验收 |
| --- | --- | --- |
| **S0** ✅ | 存储与迁移：`packages/symbian` 的 `types/store/memory/migrate/uid`；`library.ts` 改适配层，旧数据自动导入 | 已达成：18 个单测（SHA-1 向量、删除级联、存档隔离、迁移幂等/失败重试） |
| **S1** ✅ | 安装链路：`ams.ts` 的 `install/uninstall/listInstalled` + 版本比较 | 已达成：四个真实 JAR 均装出 1 套件 + 1 菜单项 + 图标；重复安装返回 unchanged；降级被拒；31 个单测 |
| **S2** ✅ | 屏幕与视图：`screen.ts` 合成 + 状态栏/软键栏/九宫格/单列列表 + 待机/菜单/选项视图 | 菜单列出已装应用；方向键+确认键可导航；选项页支持卸载与保留存档 |
| **S3** ✅ | 接入运行时：启动应用、`240×272` 应用区、应用帧合成、全屏切换 | 已完成：`RuntimeSession` + `Shell` app 视图 + `DisplayHost` 可变尺寸；浏览器实测「安装 → 启动 → 应用区合成 → 挂断切后台」全链路（`tests/e2e/suites/no-rom/os-shell.mjs`） |
| **S4** ✅ | 安装 UI：拖放→确认→开始→下载进度→安装中→完成/失败提示 | 已完成：`inspectJar` 预览 → S60 确认页 → 安装开始页 → 流式下载进度条 → 安装中进度页 → 成功/失败结果页；应用商店条目带图标（清单/已安装回退）；损坏文件显示可读原因且不写入存储；取消安装无残留 |
| **S5** ✅ | 多应用与生命周期：切后台 `pauseApp`、任务列表、内存上限 | 已完成：任务列表（手机底部导航「任务列表」键，OK 切换、左软键清空全部）与前后台切换，后台 `runSlice` 停止推进，最多保留 2 个 Runtime 并按 LRU 销毁；`pause`/`resume` 支持主线程挂起帧 |
| **S6** ✅ | 卸载 / 升级 / 每应用存档隔离 + 设置页 | 已完成：默认卸载连 RMS 清除、选项页可「卸载并保留存档」、升级失败回滚旧版本、RMS 在会话启动前同步预取、设置页可切换并持久化菜单布局（`custom:menuLayout`） |

每阶段都要有 Node 侧单测（S0/S1/S5 的大部分逻辑不依赖 DOM）。

## 8. 风险与备选方案

| 风险 | 应对 |
| --- | --- |
| 一次保留多个 Runtime 内存暴涨 | 默认上限 4 个（D4，可配置），超出按 LRU 销毁后台任务并提示 |
| `useEmulator` 与 AMS 职责重叠、改动面大 | 先抽 `RuntimeSession`（一个应用的运行时封装），`useEmulator` 改为它的薄封装 |
| 旧 IndexedDB 数据迁移出错 | 迁移时保留旧库不删，失败则回退到旧路径并提示 |
| 外壳与机身年代错位（Classic 是 Series 30+，却显示 S60 菜单） | 不做技术拦截；设置项旁标注提示，另提供可选的 `symbian` 机身主题 |
| 全屏/非全屏切换引起布局抖动 | 应用区尺寸变化走 `DisplayHost` 的 `sizeChanged` 通知，而不是重排 DOM |

**被否决的备选**：

1. **不引入第二套 UI 框架**：OS 界面由浏览器专用的 zrender 渲染器绘制（ADR-0028），
   不用 Vue 组件；游戏画面仍是宿主 canvas 中的 `Image`。理由：OS 状态必须留在
   DOM-free 包中，Vue 模板会把状态、布局与命中判定重新割裂到宿主。
2. **不做真文件系统**：用 IndexedDB + 路径展示即可，引入目录树只会增加复杂度而无对应收益。
3. **不在内核里加「多应用」概念**：`packages/*` 保持「一次一个套件」的纯运行时，
   多应用完全由 AMS 在上层编排。理由：内核越纯，越容易单测与复用（Node 里跑测试就是证明）。

## 9. 验收标准

1. 拖入 4 个样本 JAR（彩虹城堡 1/2/3、仙剑）→ 都出现在主菜单，图标正确；
2. 点图标能启动并进入主页面，退出后回菜单，再次启动正常（无残留状态）；
3. 多个应用来回切换（含回主菜单后启动另一个）不崩、不泄漏；后台应用不执行
   `runSlice`、内存状态保留，默认最多保留 4 个任务，超出按 LRU 提示关闭；
4. 卸载某应用后，其 RMS 与 JAR 字节都从 IndexedDB 移除；
5. 拖入损坏文件 / 非 J2ME ZIP，给出可读提示且系统状态不被破坏；
6. **外壳与主题正交**：在 Classic / N-Gage 两个主题下分别开关外壳，四种组合都正确
   （关=拖入即运行；开=装进菜单再启动），主题外观不受外壳开关影响；
7. `osShell = off` 时，现有两主题行为与今天完全一致，`pnpm test` 全绿。

## 9.5 实施进展

| 阶段 | 状态 | 落点 |
| --- | --- | --- |
| S0 存储与迁移 | 完成 | `packages/symbian/src/{types,uid,store,memory,migrate}.ts`、`apps/web/src/os/idb.ts`、`apps/web/src/library.ts` |
| S1 安装链路 | 完成 | `packages/symbian/src/ams.ts`（`inspectJar` / `install` / `uninstall` / 升级回滚） |
| S2 屏幕与视图 | 完成 | `packages/symbian/src/{screen,theme,input,shell}.ts`、`ui/*`、`views/{standby,menu,options}.ts` |
| S3 运行时接入 | 完成 | `packages/symbian/src/runtime.ts`、`apps/web/src/os/host.ts`、`tests/e2e/suites/no-rom/os-shell.mjs` |
| S4 安装 UI | 完成 | `packages/symbian/src/views/install.ts`、`apps/web/src/os/host.ts`、`apps/web/src/App.vue` |
| S5 任务与生命周期 | 完成 | `packages/symbian/src/views/tasks.ts`、`shell.ts`、`runtime.ts`、`apps/web/src/os/host.ts` |
| S6 卸载/升级/存档/设置 | 完成 | `views/{options,settings}.ts`、`ams.ts`、`store.ts`、`memory.ts`、`apps/web/src/os/idb.ts`、`host.ts` |

S1 实测（四个样本，`MemoryStorage`）：

```
仙剑奇侠传.jar            uid=6d4cf64c4c3c16ae  ver=0.0.1  icon=315B
彩虹城堡1-七彩宝石篇.jar   uid=1c17e4eca9969db4  ver=1.5.0  icon=412B
彩虹城堡2-魔界双星篇.jar   uid=779c6ed6fc7f5cc0  ver=1.2    icon=308B
彩虹城堡3-命运的征程.jar   uid=2fb2551c588f9f60  ver=1.1    icon=1195B
→ 4 套件 / 4 菜单项 / 4 份 JAR
```

两个实现细节：

- `Jar` 对垃圾字节很宽容（会当成空归档），所以「是不是 ZIP」必须自己判签名，
  否则错误会从「不是 JAR」退化成含糊的「没有 MIDlet-1」；
- 安装失败要回滚：`putJar/putPackage/putApp` 任一步抛错都恢复旧版本（新装则
  `deletePackage`），不留半成品。

S4–S6 浏览器实测（真实 IndexedDB + 真实 headless Chrome，共 29 项检查通过）：

- 损坏 JAR 显示可读错误且不写入存储；取消安装无残留；确认/进度/结果页正常；
- 多个应用通过任务列表/回主菜单来回切换，后台不推进且状态保留；超过
  `maxTasks`（默认 4）时按 LRU 销毁最久未用的后台会话并提示；
- 设置页切换「应用列表布局」为宫格并持久化，刷新页面后保持；
- `SaveWriter` 写入的每应用 RMS 落盘；刷新页面后全新会话启动 `SaveReader` 能读到
  旧存档且不新建；「卸载并保留存档」后重装仍可读回；默认卸载连 RMS 一起清除。

## 10. 下一步

1. ~~评审 D1–D6~~ 已完成：D1 定为「仅 240×320」，D6 定为「外壳与主题解耦」；
2. ADR-0015 已落地（`docs/adr/0015-symbian-shell-and-ams.md`）
   （记录两条已定决策及其被否决的备选：设备分辨率绑定、外壳绑定主题）；
3. ~~完成 S0–S6 实施~~ 已完成；验收与浏览器实测结果记录在本文件 §7 / §9.5；
4. 后续可选增强（不属于本次路线图验收项）：D2 的「拖入即运行」设置、D3 的存储卡
   `E:\` 展示、更多系统设置项（主题/音量/语言）。
