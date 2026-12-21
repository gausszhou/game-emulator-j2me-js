# @gausszhou/j2me-symbian

J2ME 模拟器的 **Symbian S60 OS 层**：应用安装管理（AMS）、系统状态机、只读界面快照与纯几何布局。

它模拟的是一台「诺基亚 S60 手机的开机后状态」——待机屏、主菜单、应用商店、安装确认、
任务列表、选项页与设置。OS 层**不依赖 DOM，也不依赖 zrender**：它只描述“当前是什么视图、
有哪些条目、选中哪一项、每个元素应该在哪儿”，由浏览器专用的
[`@gausszhou/j2me-symbian-ui`](../symbian-ui/README.md) 用 zrender 把快照画出来。

支持五种竖屏尺寸档案（128×160、176×208、176×220、208×208、240×320，最大 240×320）；
设备档案决定实际可用尺寸（ADR-0019 / ADR-0020 / ADR-0025 / ADR-0026）。

## 能力

| 模块 | 内容 |
|---|---|
| 状态机 | `Shell`：待机 / 菜单 / 应用 / 选项 / 安装 / 任务 / 设置 / 商店，接收按键与点击意图；支持安装确认、下载/安装进度、结果页与商店安装状态；主菜单应用选项提供打开/导出/卸载/卸载并保留存档/取消 |
| 只读快照 | `Shell.snapshot()`：当前视图、屏幕、状态栏、软键文案与各视图数据来源；渲染器只读消费，不修改 Shell |
| 纯布局 | `layout/*`：状态栏、软键、标题、列表/宫格、安装框、任务/设置/商店/选项行、主菜单滚动；系统栏固定 10/12/16px 紧凑字号 |
| 点击 | `Shell.activate(target, index)` 与 `perform()`：把渲染器的语义意图变成状态变更；`target` 覆盖菜单 / 选项 / 任务 / 设置 / 商店 |
| 输入映射 | `KEY` / `keyToAction` / `actionToKey`：S60 设备键 ↔ OS 动作（数字键 / `*` / `#` 也保留） |
| 应用身份 | `appUid(jar)`：`sha1(jar)` 的前 8 字节，16 位十六进制，用作稳定 UID |
| AMS | 安装 / 卸载 / 枚举：校验 ZIP 与 JAR 清单、检查 MIDlet 主类存在、拒绝版本降级、同版本返回 `unchanged`、升级失败回滚旧包与菜单项；卸载可保留 RMS 存档；class 主版本超过 Java 8 拒绝；`sortApps` 按最近启动时间或名称（中文按拼音、英文忽略大小写）稳定排序菜单项 |
| 商店 | 商店视图数据、安装状态（`安装` / `安装中…` / `已安装`）、空态与消息；已安装条目左软键为“选项”，复用打开/卸载/卸载并保留存档/取消；中心键直接启动 |
| 会话 | `RuntimeSession`：给一个已安装应用建独立 `DisplayHost`/`Runtime`，通过共用 `runFrameSlices` 推进切片、处理按键、全屏切换、`pauseApp`/`startApp` 生命周期、设备档案/屏幕尺寸更新；可注入运行时时钟（宿主用虚拟时钟实现 2× 倍速与 10 / 15 / 30 / 60 Hz 逻辑帧率档位，ADR-0045 / ADR-0046 / ADR-0055）；`cachedRecordStorage` 把异步存储桥接成同步 `RecordStorage` |
| 多任务 | `Shell` 的任务列表（左右软键切换/关闭选中任务、取消返回）+ 宿主管理 `RuntimeSession`；宿主默认最多保留 4 个任务（可按 LRU 淘汰），挂断切后台保留会话；任务列表页清空全部由宿主处理 |
| 迁移 | `migrateLegacy`：把旧版宿主（浏览器 IndexedDB）里的游戏搬进新的 OS 存储，按 uid 幂等、失败不标记、不删旧库 |
| 主题/度量 | `S60` / `METRICS`：配色与布局常量；`types.ts` 管五种竖屏尺寸档案（最大 240×320） |

## 快速使用

```ts
import { Shell, KEY, RuntimeSession } from "@gausszhou/j2me-symbian";

// OS 状态机：默认逻辑屏 240×320，可传 screenSize: "176x208"。
const shell = new Shell({ onSelect: (index) => launch(index), screenSize: "240x320" });
shell.handleKey(KEY.select);        // 选中应用（返回 true 表示已消费）
shell.launch(app);                  // 前台切到应用
const snapshot = shell.snapshot();  // 只读快照；渲染器只消费它

// 渲染器发来的点击意图最终落到状态机：
shell.activate("menu", 0);          // 选中并激活第 1 个菜单项
shell.perform("soft-left");         // 执行左软键

shell.beginInstall("Demo", "1.0");  // 安装确认页；宿主再调用 installProgress/finishInstall
shell.startInstall("Demo");         // 开始/下载阶段：startInstall / downloadInstall
shell.openTasks(cells, "Demo");     // 打开任务列表
shell.openSettings([{ key: "menuLayout", label: "应用列表布局", value: "列表" }]);

// 应用会话：创建 MIDP 环境并推进
const session = new RuntimeSession({
  record,
  app,
  jar,
  storage,
  deviceProfile,                    // 注入平台串、键码表与字体集系统属性
  screenSize: "240x320",
});
session.start();
session.keyPressed(-5);             // FIRE
session.keyReleased(-5);
session.step();                     // 每帧调用，返回是否仍需继续推进
```

安装侧不碰运行时，所以在 Node 里就能跑：

```ts
import { inspectJar, install, listInstalled, uninstall } from "@gausszhou/j2me-symbian";

const preview = inspectJar(bytes);
const result = await install(storage, bytes);
const apps = await listInstalled(storage);
await uninstall(storage, result.uid, { keepRms: true });
```

## 目录

```
src/
├── layout/
│   ├── chrome.ts      # 状态栏、软键栏、标题带、内容区
│   ├── primitives.ts  # Rect / TextLayout / 字体角色等布局原语
│   ├── typography.ts  # 外壳固定紧凑字号与行高
│   ├── menu.ts        # 列表/宫格、列数、可见行数、滚动修正
│   ├── standby.ts     # 待机界面
│   ├── options.ts     # 选项页
│   ├── install.ts     # 安装确认/进度/结果
│   ├── tasks.ts       # 任务列表
│   ├── settings.ts    # 设置页
│   └── store.ts       # 应用商店
├── snapshot.ts        # ShellSnapshot 与各视图数据类型
├── shell.ts           # 状态机、点击语义、快照生产
├── icon.ts            # PNG/GIF 应用图标解码
├── theme.ts           # S60 观感配色与度量
├── types.ts           # PackageRecord / AppRecord / 屏幕分区
├── uid.ts             # sha1 + appUid
├── input.ts           # 设备键 ↔ OS 动作
├── ams.ts             # 安装/卸载/枚举（纯 Node 可跑）
├── runtime.ts         # RuntimeSession：把 MIDP 会话接进 OS
├── store.ts           # OsStorage / LegacySource 接口
├── memory.ts          # 内存实现，供测试与无持久化场景
└── migrate.ts         # 旧宿主数据迁移
```

## 设计约束

`symbian` 只依赖 `@gausszhou/j2me`（平台入口），**不认识任何类库/内核包，也不认识 DOM**。
它把 MIDP 会话当成黑盒，把界面呈现当成快照：

```
宿主 apps/web ──▶ symbian-ui（zrender） ──▶ 只读 ShellSnapshot
      │                                            │
      └──────────── OsStorage / 键事件 ───────────▶ symbian（状态机 + 纯布局）
                                                       │
                                                       └──▶ RuntimeSession ──▶ j2me / midp
```

这条边界由 `packages/jvm/test/layering.test.ts` 守卫。好处是状态机、布局与 AMS 可以在
Node 里完整测试；视觉与点击由真实浏览器 e2e 覆盖（ADR-0028）。

## 约定

- **状态机不碰像素**：`handleKey` / `activate` / `perform` 只改状态并触发回调；
  界面由 `snapshot()` 描述，布局由 `layout/*` 描述；
- **安装与运行分离**：`ams.ts` 只做校验与登记，启动应用是会话层的事；
- `show()` 在离开安装页时清掉对话框状态，避免下一次安装沿用旧应用名；
- **挂断切后台**：`Shell.hangup()` 调 `pauseApp()` 并回主菜单，任务保留在后台，
  不销毁会话；真正退出走 `closeApp()` 或应用自身的 `notifyDestroyed()`；
- **商店可缺席**：`storeEnabled` 默认关闭，`setStoreItems` / `setStoreMessage` 由宿主注入目录与状态；
  空目录显示不可用提示，不影响菜单/运行；
- **图标解码**复用 MIDP 的 PNG/GIF 解码器（`decodePng` / `decodeGif`），不另写一份。

## 开发

```bash
pnpm --filter @gausszhou/j2me-symbian typecheck
pnpm --filter @gausszhou/j2me-symbian build
pnpm vitest run packages/symbian
```

浏览器里的验收脚本是 `tests/e2e/suites/no-rom/os-shell.mjs`（全链路：安装 → 菜单 → 启动 → 按键；
并覆盖 zrender 画布点击与商店“选项”流程）。

## 已知限制

- 低层支持五套竖屏分辨率档案（128×160、176×208、176×220、208×208、240×320），
  设备档案决定实际两档（Sony Ericsson S700 240×320、Nokia 6600 176×220）；
  分辨率不再是独立的用户设置（ADR-0026 / ADR-0054）；
- 菜单没有文件夹与长按菜单；
- 输入映射覆盖 S60 的常用键，缺少拨号盘长按、音量键等次要按键；
- 同一时刻只有一个应用在前台；后台默认最多保留 3 个暂停的 Runtime（总数
  `maxTasks` 默认 4，可配置），超出按 LRU 销毁最久未用的后台任务并提示；
- MIDP 的触屏指针事件（`Canvas`/`GameCanvas` 的 `pointer*` 与高级屏幕点击命中）尚未在 OS 外壳接入，
  已列入 `ROADMAP.md`。

## 相关文档

- [ADR-0015](../../docs/adr/0015-symbian-shell-and-ams.md) / [ADR-0028](../../docs/adr/0028-zrender-symbian-ui.md)：OS 外壳与渲染边界
- [ADR-0019](../../docs/adr/0019-screen-resolution-profiles.md) / [ADR-0020](../../docs/adr/0020-device-profiles-and-extended-screens.md) / [ADR-0026](../../docs/adr/0026-profile-resolution-settings-panel.md)：屏幕档案与设备档案
- [ADR-0038](../../docs/adr/0038-rendering-pipeline-optimizations.md)：OS 按脏标记上屏
