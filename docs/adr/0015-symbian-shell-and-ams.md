# ADR-0015：OS 层作为 DOM-free 包，用 canvas 合成渲染

- 状态：接受（§4 仅 240×320 的结论由 [ADR-0019](./0019-screen-resolution-profiles.md)
  修订；渲染边界由 [ADR-0028](./0028-zrender-symbian-ui.md) 修订）
- 日期：2026-12-14
- 关联：[方案](../symbian-os-plan.md) · ADR-0002（TS 解释器 + 原生类库）·
  ADR-0005（RGBA surface + 位图字体）· ADR-0011（Vue 3 Web 宿主）

## 背景

> 后续修订：本 ADR 关于「OS 层直接产出像素 / 渲染器放在 OS 包」的结论已由
> [ADR-0028](./0028-zrender-symbian-ui.md) 改写。OS 层仍保持 DOM-free，但只负责
> 状态机、快照与纯布局；zrender 渲染器位于浏览器专用的 `packages/symbian-ui`。

当前 Web 宿主只有一个入口：拖入 JAR → 直接全屏运行第一个 MIDlet → 退出即结束。
目标形态是「像一台 Symbian S60 手机」：拖入 JAR 是**安装**，装好的应用出现在主菜单，
点图标才启动，退出回菜单，多应用共存、可卸载、各自独立存档。

初版方案把 OS 外壳放在 `apps/web/src/os/`，用 Vue 组件画待机、菜单、对话框。
评审时提出两个问题：**OS 层能否进 `packages/`？渲染层能否用 canvas？** 两者都成立，
而且比初版更符合本仓库的既有取向。

## 决策

### 1. OS 层是 `packages/symbian`，DOM-free

```
packages/j2me        字节码解释器（不改）
packages/midp        MIDP 类库 + Surface/Graphics（不改）
packages/symbian     ← 新增：OS 层，零 DOM 依赖
apps/web             宿主：canvas 呈现、输入桥、IndexedDB、音频、拖放
```

`packages/symbian` 内含：

| 模块 | 职责 |
| --- | --- |
| `ams.ts` | 安装 / 启动 / 切后台 / 卸载；编排 `Runtime`+`Interpreter`+`DisplayHost` |
| `store.ts` | `OsStorage` 接口与记录类型（与 IndexedDB 无耦合） |
| `uid.ts` | 同步 SHA-1，`uid = sha1(jar)[0..8]` 作为应用身份 |
| `screen.ts` | 240×320 屏幕缓冲、合成、矩形拷贝 |
| `ui/` | 状态栏、软键栏、九宫格、列表、对话框、进度条等绘制件 |
| `views/` | standby / menu / install / app 四个视图的绘制与按键处理 |
| `input.ts` | S60 键 ↔ OS 动作 / MIDP 键码 |
| `theme.ts` | S60 配色与度量常量 |

判断标准同 ADR-0002：**能用像素回答的问题不要用 DOM 回答**。于是安装、启动、
生命周期、界面布局、命中判定全都能在 Node 里跑，且用 golden 像素比对回归——
和 `packages/midp/test/goldens.test.ts` 已有做法一致。

### 2. 渲染走 canvas：一块 240×320 屏幕缓冲，合成后整帧上屏

```
Surface(240×320) ← Screen
  ├ 状态栏      y = 0..23
  ├ 应用区      y = 24..295（菜单内容，或后台应用的一帧）
  └ 软键栏      y = 296..319
        ↓ 整帧一次 drawImage
<canvas>（由宿主缩放呈现）
```

- OS 只往 `Surface` 写像素，和 MIDP 一样；宿主只负责把 `pixels` 放上 canvas；
- 应用视图把 `DisplayHost` 的 surface **按行拷贝**到应用区，不重复实现渲染；
- 应用调用 `setFullScreenMode(true)` 时应用区变为 `240×320` 并撤掉两栏
  （全屏底色直接覆盖，符合 S60 行为）；
- 文字用 `Graphics.drawString`，因此**中文应用名能正常显示**：宿主通过既有的
  `Font.setTextPainter()` 注入 Canvas2D 画笔，核心依旧不碰 DOM；
  没有画笔时（Node 测试）只保留占位度量，不绘制文字（核心不再内置字形）。

机身外观（外壳图、按键、命中区）**继续留在 DOM/SVG**：那是「手机壳」，不是屏幕内容，
现有的 `SvgButtons*` 与缩放逻辑一行不用改。于是画布只承担屏幕，职责单一。

### 3. 外壳与主题完全解耦

| 层 | 职责 | 取值 |
| --- | --- | --- |
| 主题 `theme` | 机身外观：外壳图、按键形状与命中区、配色 | `classic` / `ngage`（可扩展） |
| 外壳 `osShell` | 屏幕内容的层次：待机 → 菜单 → 应用 | `on` / `off` |

- 开关持久化在 `settings.osShell`，**默认 `on`**；
- 宿主按开关分流，与 `theme` 取值无关；
- `osShell = off` 保持今天的行为（拖入即运行），用于快速试玩与回归对比；
- 可选 `symbian` 机身主题只是外观，**不是**启用外壳的条件。

### 4. 只支持 240×320 一种分辨率

- 不为 N-Gage 保留 176×208；N-Gage 主题继续在 240×320 屏上工作，只是机身图不同；
- `240×272` **不是**第二套分辨率，而是扣掉状态栏（24）与软键栏（24）后的应用区高度。

### 5. 存储用接口隔离 IndexedDB

- 浏览器实现 `symbian-fs`（`packages`/`blobs`/`apps`/`rms`/`settings` 五张表）；
- 接口 `OsStorage` 之外再给一份内存实现，供 Node 单测；
  **不为跑测试引入 `fake-indexeddb` 依赖**；
- 旧库 `j2me-library` 首次打开自动导入，**成功才标记已迁移**，失败回退旧读取路径，不删旧库；
- 应用身份 `uid = sha1(jar)[0..8]`，同一 JAR 重复安装即为升级。

## 后果

### 正面

- OS 与模拟器同属 DOM-free 层，两层都能在 Node 里测；宿主只剩 I/O，薄且难出错；
- 只有一套坐标系统（像素），命中判定、布局、缩放都在同一空间；
- 截图即验收：OS 任意界面都能 `encodePng` 出图做 golden；
- 内核保持纯粹，外壳出问题不波及解释器；
- 主题与外壳正交，四个组合（2 主题 × 开关）可独立验收。

### 负面 / 代价

- 需要自建一套轻量控件（列表、九宫格、对话框、进度条），比写 Vue 模板费事；
  换来的是可测与像素可控；
- canvas 内没有文本选中、无障碍语义与原生滚动，需要自己处理；
- 多应用意味着多个 `Runtime` 并存：默认上限 **4 个**（前台 + 最多 3 个后台暂停会话，
  `OsHostOptions.maxTasks` 可配置，至少 2），超出按 LRU `destroyApp` 并提示；
- 历史数据要迁移，多一条长期维护的兼容路径。

### 被否决的备选

| 备选 | 否决理由 |
| --- | --- |
| OS 用 Vue 组件 + CSS 绘制 | 会引入第二套 UI 与坐标系统，命中判定分裂在 DOM 与画布之间，且无法用像素回归 |
| OS 留在 `apps/web/src/os/` | 逻辑本身与 DOM 无关，放宿主层就无法在 Node 里测，也违背「核心 DOM-free」 |
| 外壳绑定主题 | 两个正交概念被强行耦合，换主题就丢功能，验收组合无法拆开 |
| 为 N-Gage 维护 176×208 | 整套 `layouts` 坐标双份维护，收益只是还原一块停产屏幕的像素数 |
| 在内核里加「多应用」 | 内核会从纯运行时变成半个 OS，Node 侧单测与复用都变难 |
| 用 `fake-indexeddb` 跑测试 | 多一个依赖且测的是别人的实现；接口 + 内存实现更直接 |
| 真文件系统（目录树） | 只需展示「安装位置」，引入 FS 语义没有对应收益 |
| 支持 `.sis` / `.sisx` | 那是 ARM 原生二进制，JS 无法执行 |

## 实施顺序

S0 存储与迁移 → S1 安装链路 → S2 屏幕与视图绘制 → S3 接入运行时 →
S4 安装 UI → S5 多应用与生命周期 → S6 卸载/升级/存档隔离。

每阶段都必须有 Node 侧单测；`packages/symbian` 全程不引入 DOM 依赖。
