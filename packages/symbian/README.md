# @gausszhou/j2me-symbian

J2ME 模拟器的 **Symbian S60 OS 外壳**：待机界面、应用网格、软键栏、应用安装管理（AMS）。

它模拟的是一台「诺基亚 S60 手机的开机后状态」——用户看到的是待机屏，
点开菜单能看到装过的游戏，启动游戏后前台切到 MIDP 画面。
**不依赖 DOM**：只往一块 RGBA 缓冲（默认 240×320，支持 128×160、176×208、176×220、208×208、
240×320 切换；最大 240×320，仅竖屏）上画，像素由宿主搬到页面。

## 能力

| 模块 | 内容 |
|---|---|
| 待机界面 | `renderStandby`：信号/电量/时钟状态栏、运营商名、左右软键 |
| 应用菜单 | `renderMenu`：单列列表（默认）与宫格两种布局（240 宽 3 列 / 176 宽 2 列），支持选中、翻页与最近启动排序 |
| 软键栏 | `drawSoftkeyBar`：S60 的左/右软键文案（选中/选项/返回/退出） |
| 输入映射 | `KEY` / `keyToAction` / `actionToKey`：S60 设备键 ↔ OS 动作（上/下/左/右/选择/左右软键/退出） |
| 应用身份 | `appUid(jar)`：`sha1(jar)` 的前 8 字节，16 位十六进制，用作稳定 UID |
| AMS | 安装 / 卸载 / 枚举：校验 ZIP、解析 JAD 清单、检查 MIDlet 类是否存在、拒绝版本降级、升级失败回滚、卸载可保留存档 |
| 安装 UI | `renderInstall`：确认 → 开始 → 下载进度（流式）→ 安装中 → 完成/失败的结果页状态 |
| 应用商店 | `renderStore`：条目图标 + 安装状态；清单图标与已安装图标自动回退 |
| 会话 | `RuntimeSession`：给一个已安装应用建 `DisplayHost`、推进 `runSlice`、处理按键与全屏切换、`pauseApp`/`startApp` 生命周期 |
| 多任务 | `renderTasks` + `Shell`：任务列表、前后台切换与暂停（OK 切换、左软键清空全部、右软键取消）；宿主默认保留 4 个 Runtime（`maxTasks` 可配置，超出按 LRU 销毁并提示） |
| 设置 | `renderSettings`：应用列表布局等可持久化设置项（分辨率由设备档案决定，不再提供独立切换） |
| 迁移 | `migrateLegacy`：把旧版宿主（浏览器 IndexedDB）里的游戏搬进新的 OS 存储 |
| 主题 | `S60` / `METRICS`：配色与度量常量 |

## 快速使用

```ts
import { Shell, RuntimeSession } from "@gausszhou/j2me-symbian";

// OS 外壳：状态机 + 一块 RGBA 屏幕（默认 240×320，可传 screenSize: "176x208"）
const shell = new Shell({ onSelect: (index) => launch(index), screenSize: "240x320" });
shell.handleKey(KEY.select);        // 选中应用（返回 true 表示已消费）
shell.launch(app);                  // 前台切到应用
shell.render();                     // 得到当前尺寸（如 240×320）的 Screen

shell.beginInstall("Demo", "1.0");  // 安装确认页；宿主再调用 installProgress/finishInstall
shell.openTasks(cells, "Demo");     // 打开任务列表
shell.openSettings([{ key: "menuLayout", label: "应用列表布局", value: "列表" }]);

// 应用会话：创建 MIDP 环境并推进
const session = new RuntimeSession({
  record,
  app,
  jar,
  storage,
  platform: "SonyEricssonS700", // 写入 microedition.platform
});
session.start();
session.keyPressed(-5);             // FIRE
session.keyReleased(-5);
session.step();                     // 每帧调用，返回是否仍需继续推进
```

安装侧不碰运行时，所以在 Node 里就能跑：

```ts
import { inspectJar, install, listInstalled, uninstall } from "@gausszhou/j2me-symbian";

const preview = inspectJar(bytes);              // 只校验并返回名称/厂商/版本，不写存储
const result = await install(storage, bytes);   // 校验 ZIP / 清单 / MIDlet 类，登记到存储
const apps = await listInstalled(storage);
await uninstall(storage, result.uid, { keepRms: true }); // 保留每应用存档
```

## 目录

```
src/
├── screen.ts     # 可重建尺寸的 OS 屏幕缓冲、mix()、blit
├── theme.ts      # S60 观感的配色与度量
├── types.ts      # PackageRecord / AppRecord / 屏幕分区
├── uid.ts        # sha1 + appUid
├── input.ts      # 设备键 ↔ OS 动作
├── shell.ts      # 状态机：standby ↔ menu ↔ app
├── ams.ts        # 安装/卸载/枚举（纯 Node 可跑）
├── runtime.ts    # RuntimeSession：把 MIDP 会话接进 OS
├── store.ts      # OsStorage / LegacySource 接口
├── memory.ts     # 内存实现，供测试与无持久化场景
├── migrate.ts    # 旧宿主数据迁移
├── ui/           # statusBar / softkeyBar / grid / list / icon
└── views/        # standby / menu / options / install / tasks / settings
```

## 设计约束

`symbian` 只依赖 `@gausszhou/j2me`（平台入口），**不认识任何类库/内核包**，
也不认识 DOM。它把 MIDP 会话当成一个「渲染到 `Screen` 的黑盒」：

```
Shell（状态机）  ──▶  RuntimeSession  ──▶  j2me / midp
      │                                        │
      └────────── Screen（RGBA 缓冲） ◀─────────┘
```

这条边界由 `packages/jvm/test/layering.test.ts` 守卫。好处是 OS 外壳可以在
Node 里完整测试——`packages/symbian/test/` 里有 9 个测试文件，全部无浏览器依赖。

## 约定

- **界面只在 `render()` 里画**，状态机（`handleKey`）不碰像素；
- **安装与运行分离**：`ams.ts` 只做校验与登记，启动应用是会话层的事，
  所以整个安装路径能脱离浏览器测试；
- **挂断切后台**：`Shell.hangup()` 调 `pauseApp()` 并回主菜单，任务保留在后台，
  不销毁会话；真正退出走 `closeApp()` 或应用自身的 `notifyDestroyed()`；
- 图标解码复用了 MIDP 的 PNG/GIF 解码器（`decodePng` / `decodeGif`），
  不另写一份。

## 开发

```bash
pnpm --filter @gausszhou/j2me-symbian typecheck
pnpm --filter @gausszhou/j2me-symbian build
pnpm vitest run packages/symbian
```

浏览器里的验收脚本是 `scripts/os-shell-e2e.mjs`（全链路：安装 → 菜单 → 启动 → 按键）。

## 已知限制

- 低层支持五套竖屏分辨率档案（ADR-0019 / ADR-0020 / ADR-0025，最大 240×320，主题切换尚未支持）；
  设备档案（Sony Ericsson S700 / Nokia N-Gage / Nokia 6600，平台串、keymap、软键码、字体集与分辨率）
  由宿主传入，分辨率不再作为用户独立设置（ADR-0026）；
- 菜单没有文件夹与长按菜单；
- 输入映射覆盖 S60 的常用键，缺少拨号盘长按、音量键等次要按键；
- 同一时刻只有一个应用在前台；后台默认最多保留 3 个暂停的 Runtime（总数
  `maxTasks` 默认 4，可配置），超出按 LRU 销毁最久未用的后台任务并提示；
- 设置页目前提供应用列表布局（`custom:menuLayout`）等少量可持久化项；分辨率由设备档案决定
  （旧 `custom:screenSize` 忽略）。

## 相关文档

- [ADR-0015](../../docs/adr/0015-symbian-shell-and-ams.md)：OS 外壳与 AMS 的设计
- [ADR-0019](../../docs/adr/0019-screen-resolution-profiles.md)：分辨率档案
- [ADR-0020](../../docs/adr/0020-device-profiles-and-extended-screens.md)：设备档案与扩展屏幕尺寸
- [ADR-0026](../../docs/adr/0026-profile-resolution-settings-panel.md)：分辨率由设备档案决定，设置面板与档案收敛
- [ADR-0014](../../docs/adr/0014-extend-scope-optional-packages.md)：可选包的范围
