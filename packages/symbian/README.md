# @gausszhou/j2me-symbian

J2ME 模拟器的 **Symbian S60 OS 外壳**：待机界面、应用网格、软键栏、应用安装管理（AMS）。

它模拟的是一台「诺基亚 S60 手机的开机后状态」——用户看到的是待机屏，
点开菜单能看到装过的游戏，启动游戏后前台切到 MIDP 画面。
**不依赖 DOM**：只往一块 240×320 的 RGBA 缓冲上画，像素由宿主搬到页面。

## 能力

| 模块 | 内容 |
|---|---|
| 待机界面 | `renderStandby`：信号/电量/时钟状态栏、运营商名、左右软键 |
| 应用网格 | `drawGrid` / `visibleRows`：图标 + 名称的 3×4 网格，支持选中与翻页 |
| 软键栏 | `drawSoftkeyBar`：S60 的左/右软键文案（选中/选项/返回/退出） |
| 输入映射 | `KEY` / `keyToAction` / `actionToKey`：S60 设备键 ↔ OS 动作（上/下/左/右/选择/左右软键/退出） |
| 应用身份 | `appUid(jar)`：`sha1(jar)` 的前 8 字节，16 位十六进制，用作稳定 UID |
| AMS | 安装 / 卸载 / 枚举：校验 ZIP、解析 JAD 清单、检查 MIDlet 类是否存在、拒绝版本降级 |
| 会话 | `RuntimeSession`：给一个已安装应用建 `DisplayHost`、推进 `runSlice`、处理按键与全屏切换 |
| 迁移 | `migrateLegacy`：把旧版宿主（浏览器 IndexedDB）里的游戏搬进新的 OS 存储 |
| 主题 | `S60` / `METRICS`：配色与度量常量 |

## 快速使用

```ts
import { Shell, RuntimeSession } from "@gausszhou/j2me-symbian";

// OS 外壳：状态机 + 一块 240×320 的屏幕
const shell = new Shell({ onSelect: (index) => launch(index) });
shell.handleKey(KEY.select);        // 选中应用（返回 true 表示已消费）
shell.launch(app);                  // 前台切到应用
shell.render();                     // 得到一块 240×320 的 Screen

// 应用会话：创建 MIDP 环境并推进
const session = new RuntimeSession({ record, app, jar, storage });
session.start();
session.keyPressed(-5);             // FIRE
session.keyReleased(-5);
session.step();                     // 每帧调用，返回是否仍需继续推进
```

安装侧不碰运行时，所以在 Node 里就能跑：

```ts
import { install, listInstalled } from "@gausszhou/j2me-symbian";

const result = await install(storage, bytes);   // 校验 ZIP / 清单 / MIDlet 类，登记到存储
const apps = await listInstalled(storage);
```

## 目录

```
src/
├── screen.ts     # 240×320 的 OS 屏幕缓冲、mix()、blit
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
├── ui/           # statusBar / softkeyBar / grid / icon
└── views/        # standby / menu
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

- 只模拟 S60 3rd 的一屏 240×320，没有多分辨率与主题切换；
- 网格固定 3 列 × 4 行，没有文件夹与长按菜单；
- 输入映射覆盖 S60 的常用键，缺少拨号盘长按、音量键等次要按键；
- 没有进程管理：同一时刻只有一个应用在前台（符合 MIDP 的约定）。

## 相关文档

- [ADR-0015](../../docs/adr/0015-symbian-shell-and-ams.md)：OS 外壳与 AMS 的设计
- [ADR-0014](../../docs/adr/0014-extend-scope-optional-packages.md)：可选包的范围
