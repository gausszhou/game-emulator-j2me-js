# J2ME Emulator (TypeScript)

用 TypeScript 从零手写的 J2ME（CLDC 1.1 + MIDP 2.0）模拟器，核心无 DOM 依赖；Web 宿主使用 Vite + Vue 3，组织为 pnpm workspace。
不依赖 Java、CheerpJ 或 Java→JS 翻译：字节码由自写解释器执行，类库是手写 TS 原生方法。

![内置 hello-canvas 演示](docs/images/demo.png)

> 当前进度：**M0–M5、M7 已完成，M6 真实游戏调试中**。
> 页面默认加载内置 `hello-canvas`（无商业内容），支持拖放 JAR、`?jar=` 远程地址、
> 多 MIDlet 选择、IndexedDB 游戏库、暂停/重置/缩放/截图、RMS 存档。
> 路线图与剩余项见 [ROADMAP.md](./ROADMAP.md)。

本仓库不附带任何商业 JAR。测试用的 JAR 放在 `.tmp/roms/`（已 gitignore），由使用者自行提供。

## 里程碑

| 阶段 | 状态 | 内容 |
|---|---|---|
| M0 | ✅ | 仓库骨架、pnpm workspace、ADR、Vitest、CI |
| M1 | ✅ | JAR/class 解析、字节码解释器、核心类库、LCDUI 绑定、PNG 解码 |
| M2 | ✅ | 线程与协作调度、事件队列、`Thread.sleep`/`callSerially` |
| M3 | ✅ | TextBox / Alert / List / Form / TextField / ChoiceGroup / Gauge / DateField / Ticker |
| M4 | ✅ | `lcdui.game`：GameCanvas、Layer、Sprite、TiledLayer、LayerManager、drawRegion/drawRGB |
| M5 | ✅ | RMS 持久化与枚举、Player 状态机、WAV、TTL 音序 |
| M6 | ✅ | 真实游戏：FlappyPlane 可玩、Shooter 开局、Sudoku 可操作；彩虹城堡卡点已登记 |
| M7 | ✅ | GitHub Pages、内置演示、游戏库、播放控制、移动端、文档与包体预算（JS/CSS gzip 约 88 KB；不再打包机身贴图） |

## 包结构

| 包 | 路径 | 职责 |
|---|---|---|
| `@gausszhou/j2me` | `packages/j2me` | 无头核心：ZIP/JAR、class 文件、字节码解释器、核心类库、线程与调度。**零 DOM 依赖**，可在 Node 中直接实例化 |
| `@gausszhou/midp` | `packages/midp` | MIDP 层：MIDlet 生命周期、LCDUI、`lcdui.game`、RMS、`media`。同样零 DOM，渲染只写 RGBA surface |
| `@gausszhou/j2me-web` | `apps/web` | Vue 3 浏览器宿主：JAR 拖放、手机主题、游戏库、键盘/手柄映射、触屏、Web Audio、localStorage RMS 存档 |

依赖方向只能是 `apps/web → packages/midp → packages/j2me`。

各包的详细说明与 API 示例：

- [`packages/j2me/README.md`](./packages/j2me/README.md)：JAR/class、解释器、核心类库、线程
- [`packages/midp/README.md`](./packages/midp/README.md)：MIDlet、LCDUI、PNG、RMS、media

## 操作方式

| 输入 | 映射 |
|---|---|
| 键盘/手柄 | 工具栏 ⌨ 打开映射面板，可把任意手机按键绑定到键盘按键或手柄按钮；配置自动保存 |
| 默认键盘 | 方向键/WASD、回车/空格确认、`F1` 左软键、`F2` 右软键、`C` 呼叫、`V` 挂断、`P` 暂停 |
| 默认手柄 | 十字键/左摇杆移动，A/Y 确认，X/L1 左软键，B/R1 右软键，LT/RT 呼叫/挂断，Start 暂停 |
| 触屏 | 虚拟方向键、FIRE、左右软键；方向键长按 400ms 后连发 |
| 显示 | 工具栏图片按钮开关机身贴图；虚线方框按钮开关「显示响应区域」，用半透明高亮核对 SVG 命中形状 |
| 移动端 | 流体画布、横屏并排、安全区适配、全屏按钮、禁用双击缩放 |
| 主题 | 默认经典（Nokia 216），可切换 N-Gage；经典按键为 SVG 绝对定位；选择记忆在 localStorage，`?theme=` 可直达 |

## 快速开始

```bash
pnpm install

pnpm dev         # 开发服务器（apps/web）→ http://localhost:1648
pnpm typecheck   # 三个包的类型检查
pnpm test        # 单元测试（Vitest）
pnpm bench       # 解释器基准（五类负载）
pnpm inspect     # 检视 .tmp/roms 里的 JAR（不启动 VM）
pnpm build       # 两个库的类型产物 + web 静态站点
pnpm preview     # 预览 web 构建产物（端口同为 1648）
pnpm build:pages # 构建 GitHub Pages 版本（base = /game-emulator-j2me-js/）
```

开发服务器端口是 **1648**（默认值，可在 `apps/web/vite.config.ts` 修改），两个仓库可以同时开。

把测试 JAR 放进 `.tmp/roms/`（已 gitignore）后，可以用 `pnpm inspect` 查看套件属性、
MIDlet 列表、类版本、StackMap 覆盖率与资源构成——它只解析、不执行字节码。

推送到 `main` 后，[`deploy.yml`](./.github/workflows/deploy.yml) 会自动把 `apps/web`
发布到 GitHub Pages（`https://<user>.github.io/game-emulator-j2me-js/`）。

## 使用

- 拖入 `.jar`，或点击屏幕选择文件；
- 多 MIDlet 时先出现选择列表，方向键 + 回车确认；
- 键盘映射：方向键、回车（FIRE）、数字键、`F1`/`F2` 软键；
- 触屏：方向键 / FIRE / 左右软键，横屏自动并排；
- 地址栏 `?jar=https://…/game.jar` 可直接加载远程套件（需允许 CORS）。

## 目录结构

```
apps/web/                # @gausszhou/j2me-web —— Vue 3 浏览器宿主
├── index.html
├── public/hello-canvas.jar
└── src/
    ├── main.ts          # 入口：createApp(App)
    ├── App.vue          # 工具栏、机身、游戏库、按键事件
    ├── emulator/        # useEmulator / Web Audio / RMS / 占位画面
    ├── layouts/         # 手机主题布局（每个主题一个 CSS，见其中的 README）
    ├── styles/base.css  # 宿主共享样式
    └── style.css        # 主题入口：按顺序 @import

packages/j2me/           # @gausszhou/j2me —— 无头核心
├── src/
│   ├── Jar.ts           # ZIP：EOCD/中央目录/本地头、store+deflate
│   ├── ClassPath.ts     # 套件类索引：名字 → ClassFile（懒解析）
│   ├── ClassFile.ts     # class 解析：常量池/方法/Code/分支校验
│   ├── Interpreter.ts   # 字节码解释器与异常表
│   ├── Scheduler.ts     # 协作调度器
│   ├── Runtime.ts       # 类注册表、堆、字段与原生方法注册表
│   ├── core/            # Object/String/StringBuffer/数学/IO/文本流/日期/异常
│   └── util/            # inflate / CRC32 / 二进制读取
└── test/

packages/midp/           # @gausszhou/midp —— MIDP 层
├── src/
│   ├── Surface.ts       # RGBA 像素内存（宿主只负责缩放）
│   ├── Graphics.ts      # 绘图原语：颜色/裁剪/平移/矩形/直线/三角形/文本/图片/区域
│   ├── Font.ts          # 内置 5×7 点阵字体
│   ├── Image.ts         # 可变图像与 PNG 入口
│   ├── png.ts           # PNG 基线解码与编码
│   ├── Lcdui.ts         # LCDUI 类定义与原生绑定（DisplayHost）
│   ├── Game.ts          # lcdui.game：GameCanvas / Layer / Sprite / TiledLayer / LayerManager
│   ├── Rms.ts           # RecordStore / 持久化 / RecordEnumeration
│   └── Media.ts         # Player / VolumeControl / ToneControl / WAV / TTL
└── test/

docs/                    # 规格速查、ADR 与截图
scripts/                 # 仓库级脚本（测试 JAR、goldens、基准）
```

## 设计要点

- **核心与宿主分离**：核心只认字节、类与 surface；宿主只认 DOM。见 [ADR-0002](./docs/adr/0002-ts-interpreter-native-classlib.md)。
- **解释器显式调用栈 + 协作调度**：Java 方法调用不递归进 JS 栈，线程在字节码预算处切换。见 [ADR-0003](./docs/adr/0003-explicit-stack-cooperative-scheduling.md)。
- **事件线程**：输入与 `callSerially` 统一入队，宿主每拍 `dispatchEvents`，不在绘制中重入 Java。
- **信任 preverified**：不做字节码类型校验，只做结构校验；不支持 `jsr` / `ret`。见 [ADR-0004](./docs/adr/0004-trust-preverified-structural-check.md)。
- **RGBA surface + 内置位图字体**：绘制结果逐像素确定，goldens 才能复现。见 [ADR-0005](./docs/adr/0005-rgba-surface-bitmap-fonts.md)。
- **数值语义**：`int` 32 位回绕；`long` 用 JVM 的 hi/lo 双槽（[ADR-0007](./docs/adr/0007-long-representation-hi-lo.md)）；`float` 单槽 `Math.fround`、`double` 双槽 `DataView` 位模式（[ADR-0008](./docs/adr/0008-float-double-representation.md)）。
- **默认设备档案**：SonyEricsson S700（240×320），首批目标由 KEmulator 以该档案运行。

## 兼容性摘要

已实现并测试覆盖：

- **核心**：`Object` / `String`（含字节区间构造与编码）/ `StringBuffer` / 包装类型 / `Math` / `Random` / `System` / `Date` / `TimeZone` / `Calendar` / 异常族；
- **IO**：`ByteArrayInputStream` / `ByteArrayOutputStream` / `DataInput(Stream)` / `DataOutput(Stream)` / Reader-Writer UTF-8；
- **LCDUI**：`Display`、`Canvas`（按键、动作码、全屏）、`TextBox`、`Alert`、`List`（隐式/显式/多选）、`Form` 与 `StringItem`/`ImageItem`/`TextField`/`ChoiceGroup`/`Gauge`/`DateField`/`Spacer`、`Command` 菜单、`Ticker`；
- **game**：`GameCanvas` 按键位、`Layer`/`Sprite` 帧与碰撞、`TiledLayer`、`LayerManager`、`drawRegion`/`drawRGB`；
- **RMS**：记录读写/删除、`RecordEnumeration`、`RecordStore.listRecordStores`、localStorage 持久化；
- **media**：`Player` 状态机、WAV PCM、TTL 音序（Web Audio 方波）。

未实现/受限：`RecordFilter`/`RecordComparator` 回调、`CustomItem`、`LayerManager` 之外的 `Media` 控制（视频）、部分厂商 API。
详见 [COMPATIBILITY.md](./COMPATIBILITY.md) 与 [ROADMAP.md](./ROADMAP.md)。

## 性能基线

`pnpm bench` 现场生成字节码并测量五类负载（Node 24 / 单线程，数字随机器浮动）：

| 负载 | 吞吐 |
|---|---|
| 整数循环（约 9 条指令/轮） | ≈ 7.0×10⁶ 轮/秒 |
| 对象字段自增（虚方法调用） | ≈ 8.6×10⁵ 次/秒 |
| 数组写入 + 求和 | ≈ 2.9×10⁶ 次/秒 |
| `StringBuffer` 拼接 | ≈ 8.5×10⁵ 次/秒 |
| 异常抛出 / 捕获 | ≈ 6.6×10⁵ 次/秒 |

超过 M2 的 5×10⁶ 条简单字节码/秒目标；脚本同时校验基准代码的返回值。

## 文档

- [路线图 ROADMAP](./ROADMAP.md) · [术语表 CONTEXT](./CONTEXT.md) · [兼容性 COMPATIBILITY](./COMPATIBILITY.md) · [更新日志 CHANGELOG](./CHANGELOG.md)
- [class 文件速查](./docs/ClassFile.md) · [MIDP 速查](./docs/MIDP.md) · [ADR 索引](./docs/adr/README.md)
- 架构决策：[ADR-0001](./docs/adr/0001-scope-cldc11-midp20.md) ～ [ADR-0011](./docs/adr/0011-vue3-web-host.md)

## 参考

- [MIDP 2.0 规范（JSR 118）](https://www.jcp.org/en/jsr/detail?id=118) · [CLDC 1.1（JSR 139）](https://www.jcp.org/en/jsr/detail?id=139)
- [CLDC 1.1 API 文档](https://docs.oracle.com/javame/config/cldc/ref-impl/cldc1.1/jsr139/index.html)
- [CLDC Byte Code Typechecker（preverify / StackMap）](https://docs.oracle.com/javame/8.0/api/cldc/api/doc-files/CLDCtypechecker.html)
- 参考实现（行为对照，不抄代码）：[freej2me](https://github.com/hex007/freej2me)、[KEmulator](https://github.com/shinovon/KEmulator)、
  [J2ME-Loader](https://github.com/nikita36078/J2ME-Loader)、[js2me](https://github.com/szatkus/js2me)、[j2me-web](https://github.com/MyHoldFast/j2me-web)

## License

[Apache-2.0](./LICENSE)。内置的 5×7 点阵字体数据来自 Adafruit GFX Library（BSD-2-Clause），
详见 [NOTICE](./NOTICE)。
