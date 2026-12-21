# J2ME Emulator (TypeScript)

用 TypeScript 从零手写的 J2ME（CLDC 1.1 + MIDP 2.0）模拟器，核心无 DOM 依赖；Web 宿主使用 Vite + Vue 3，组织为 pnpm workspace。
不依赖 Java、CheerpJ 或 Java→JS 翻译：字节码由自写解释器执行，类库是手写 TS 原生方法。

![Symbian 外壳欢迎页（待机界面）](docs/images/demo.png)

> 当前进度：**真实游戏已能玩**——三款《彩虹城堡》都能进入标题画面并按键进入游戏
> （一路推进到地图 / 剧情对话）。包结构拆成六个：内核、CLDC、MIDP、平台装配、
> OS 外壳、浏览器宿主。
> 页面默认加载内置 `hello-canvas`（无商业内容），支持拖放 JAR、`?jar=` 远程地址、
> 多 MIDlet 选择、IndexedDB 游戏库、暂停/重置/缩放/截图、RMS 存档、S60 OS 模式。
> 路线图与剩余项见 [ROADMAP.md](./ROADMAP.md)。

本仓库不附带任何商业 JAR。测试用的 JAR 放在 `.tmp/roms/`（已 gitignore），由使用者自行提供。

设计要点与包结构见 [DESIGN_ARCH.md](./DESIGN_ARCH.md)。

## 使用

- 拖入 `.jar`、点击工具栏「选择 JAR 文件」按钮，或直接模式未运行时点击屏幕选择文件；
- 游戏运行报错/异常退出会弹出错误提示，可一键复制完整错误报告（含堆栈与最近诊断日志；移动端可长按文本手动复制）；
- 多 MIDlet 时先出现选择列表，方向键 + 回车确认；
- 键盘映射：方向键、回车（FIRE）、数字键、`Q`/`W` 软键；
- 触屏：方向键 / FIRE / 左右软键，横屏自动并排；
- 地址栏 `?jar=https://…/game.jar` 可直接加载远程套件（需允许 CORS）。
- 生产构建支持 Service Worker 离线应用外壳：首次在线访问后，断网仍可打开页面并运行
  已安装/导入的游戏；远程示例 JAR 仍需联网。`?sw=0` 可注销并清理外壳缓存（[ADR-0059](./docs/adr/0059-service-worker-offline-shell.md)）。
- 设置面板可切换设备档案（Sony Ericsson S700 240×320、Nokia 6600 176×220），
  分辨率由档案决定，不再单独提供分辨率切换；地址栏 `?device=nokia-6600` 可直接以指定机型启动。
  缩放、字体设置（字体渲染 / 字号）、屏幕滤镜与截图都在设置面板/工具栏中；
  详见 [ADR-0020](./docs/adr/0020-device-profiles-and-extended-screens.md)、[ADR-0025](./docs/adr/0025-screen-scope-portrait-240x320.md)
  与 [ADR-0026](./docs/adr/0026-profile-resolution-settings-panel.md)。

## 操作方式

| 输入 | 映射 |
|---|---|
| 键盘/手柄 | 工具栏 ⚙ 打开设置面板 → 按键映射，可把任意手机按键绑定到键盘按键或手柄按钮；配置自动保存 |
| 默认键盘 | 方向键（A/S/D 移动）、回车/空格确认、`Q` 左软键、`W` 右软键、`C` 呼叫、`V` 挂断、`P` 暂停 |
| 默认手柄 | 十字键/左摇杆移动，A/Y 确认，X/L1 左软键，B/R1 右软键，LT/RT 呼叫/挂断，Start 暂停 |
| 触屏 | 虚拟方向键、FIRE、左右软键；方向键长按 400ms 后连发；机身右侧电源键切换熄屏/点亮，音量键逐档调节音量 |
| 设置 | 工具栏 ⚙ 打开设置面板，收拢运行模式（OS 模式默认 / 直接模式，切换后重载）、游戏设置（游戏速度 1× 默认 / 2× 倍速、逻辑帧率 10 / 15 / 30 / 60 Hz 档位默认 60 Hz）、音效风格（现代 / 复古 / 8Bit / NES / GBA）、渲染器（Canvas2D 默认 / WebGL 可选）、屏幕滤镜（LCD）、字体渲染（默认点阵字体，可切换浏览器字体）、机身位置（居上默认 / 居中 / 居下）、按键映射、「显示数字键盘」（默认开启）与「显示按键响应区域」（用半透明高亮核对 SVG 命中形状）；「调试设置」中可按需开启 vConsole（默认关闭） |
| 移动端 | 流体画布、横屏并排、安全区适配、全屏按钮、禁用双击缩放 |
| 主题 | 目前只有经典（Nokia 216，位图机身）；1× 即真实 240×320，视口不够高时按机身比例自动缩小。N-Gage 主题暂从下拉列表下线，仍可用 `?theme=ngage` 直达 |
| OS 模式 | 切换到 S60 外壳后是「一台手机」：待机屏、应用网格、应用安装/卸载、底部返回/主页/任务列表导航，游戏在前台运行；主页键挂起当前任务回主菜单，任务列表支持 OK 切换、左软键关闭选中任务、主页键清空全部任务 |

## 快速开始

```bash
pnpm install

pnpm dev         # 开发服务器（apps/web）→ http://localhost:1648
pnpm typecheck   # 七个包的类型检查
pnpm test        # 单元测试（Vitest，含 CLDC/MIDP 规范用例）
pnpm bench       # 解释器基准（五类负载）
pnpm inspect     # 检视 .tmp/roms 里的 JAR（不启动 VM）
pnpm build       # 六个库的类型产物 + web 静态站点
pnpm build:demo  # 从 tests/java/HelloCanvas.java 编译内置演示 JAR
pnpm goldens     # 重新生成 hello-canvas 的 golden 图
pnpm preview     # 预览 web 构建产物（端口同为 1648）
pnpm build:pages # 构建 GitHub Pages 版本（base = /game-emulator-j2me-js/）
```

开发服务器端口是 **1648**（默认值，可在 `apps/web/vite.config.ts` 修改），两个仓库可以同时开。

把测试 JAR 放进 `.tmp/roms/`（已 gitignore）后，可以用 `pnpm inspect` 查看套件属性、
MIDlet 列表、类版本、StackMap 覆盖率与资源构成——它只解析、不执行字节码。

仓库级脚本都在 [`scripts/`](./scripts)：验收与取证（`e2e-*.mjs`）、字节码反汇编
（`disasm.mjs`）、goldens 与基准，以及两个互补的 API 缺口扫描：

| 脚本 | 视角 |
|---|---|
| `api-gap.mjs` | 样本游戏**实际调用了**哪些 API，我们有没有 |
| `api-spec-gap.mjs` | 对着 JSR-139 / JSR-118 的 Javadoc，逐类比对**规范定义了**哪些方法 |

后者能发现「规范里有、游戏没调用、我们也没实现」的方法（`Integer.toHexString`、
`Vector.firstElement` 都是这么找出来的）。它依赖 docs.oracle.com 的可用性，
没有接进 CI；要当守卫用，把 `pnpm api:spec-gap` 加进流水线即可
（退出码：0 无缺口、1 有缺口、2 文档没抓到）。

端到端验收统一由 `tests/e2e/` 下的 CLI 驱动：
`pnpm e2e:no-rom` 跑不依赖商业 ROM 的部分（受控 MIDlet 存档/读档、OS 外壳、直接模式与 Service Worker 离线外壳浏览器验收），
会自动构建 Web 产物、启动本地服务与无头 Chrome，CI 里跑这一组；
`pnpm e2e:rom` 跑需要 `.tmp/roms/` 的真实 ROM 套件（缺 ROM 默认跳过，`--strict` 视为失败）；
`pnpm e2e` 一键按 no-rom → rom 顺序跑全部。产物与汇总在 `.tmp/e2e/REPORT.md`。

推送到 `main` 后，[`deploy.yml`](./.github/workflows/deploy.yml) 会自动把 `apps/web`
发布到 GitHub Pages（`https://<user>.github.io/game-emulator-j2me-js/`）。

## 兼容性与规范用例

兼容性覆盖与限制见 [COMPATIBILITY.md](./COMPATIBILITY.md)，按 JSR 规范条目逐条对照的用例见 [docs/spec-tests.md](./docs/spec-tests.md)。

## 性能基线

`pnpm bench` 现场生成字节码并测量五类负载（Node 24 / 单线程，数字随机器浮动）：

| 负载 | 吞吐 |
|---|---|
| 整数循环（约 9 条指令/轮） | ≈ 1.4×10⁷ 轮/秒 |
| 对象字段自增（虚方法调用） | ≈ 1.8×10⁶ 次/秒 |
| 数组写入 + 求和 | ≈ 8.0×10⁶ 次/秒 |
| `StringBuffer` 拼接 | ≈ 9.0×10⁵ 次/秒 |
| 异常抛出 / 捕获 | ≈ 9.0×10⁵ 次/秒 |

简单字节码吞吐已超过 5×10⁶ 条/秒；脚本同时校验基准代码的返回值。

## 文档

- [设计 DESIGN_ARCH](./DESIGN_ARCH.md) · [路线图 ROADMAP](./ROADMAP.md) · [术语表 CONTEXT](./CONTEXT.md) · [兼容性 COMPATIBILITY](./COMPATIBILITY.md) · [规范用例](./docs/spec-tests.md) · [更新日志 CHANGELOG](./CHANGELOG.md)
- [class 文件速查](./docs/ClassFile.md) · [MIDP 速查](./docs/MIDP.md) · [ADR 索引](./docs/adr/README.md)
- 架构决策：[ADR-0001](./docs/adr/0001-scope-cldc11-midp20.md) ～ [ADR-0059](./docs/adr/0059-service-worker-offline-shell.md)

## 参考规范

- [MIDP 2.0 规范（JSR 118）](https://www.jcp.org/en/jsr/detail?id=118) · [CLDC 1.1（JSR 139）](https://www.jcp.org/en/jsr/detail?id=139) · [CLDC 1.0（JSR 30）](https://www.jcp.org/en/jsr/detail?id=30)
- [MMAPI（JSR 135）](https://www.jcp.org/en/jsr/detail?id=135) · [M3G 1.1（JSR 184）](https://www.jcp.org/en/jsr/detail?id=184)
- [FileConnection / PIM（JSR 75）](https://www.jcp.org/en/jsr/detail?id=75) · [蓝牙（JSR 82）](https://www.jcp.org/en/jsr/detail?id=82) · [Mobile Sensor API（JSR 256）](https://www.jcp.org/en/jsr/detail?id=256)
- [WMA 1.0（JSR 120）](https://www.jcp.org/en/jsr/detail?id=120) · [WMA 2.0（JSR 205）](https://www.jcp.org/en/jsr/detail?id=205)
- [CLDC 1.1 API 文档](https://docs.oracle.com/javame/config/cldc/ref-impl/cldc1.1/jsr139/index.html) · [MIDP 2.0 API 文档](https://docs.oracle.com/javame/config/cldc/ref-impl/midp2.0/jsr118/index.html)
- [CLDC Byte Code Typechecker（preverify / StackMap）](https://docs.oracle.com/javame/8.0/api/cldc/api/doc-files/CLDCtypechecker.html)

## 参考实现

仅作行为对照，不抄代码：

| 项目 | 协议 | 基本技术栈介绍 |
|---|---|---|
| <https://github.com/hex007/freej2me> | GPL-3.0 | Java（AWT / SDL2 / libretro 前端）+ C/C++ 本地层，Ant 构建 |
| <https://github.com/shinovon/KEmulator> | 未声明 | Java + OpenGL/LWJGL；基于反编译的 KEmulator 1.0.3，跨平台桌面实现 |
| <https://github.com/nikita36078/J2ME-Loader> | Apache-2.0 | Android 应用，Java + C/C++（JNI），Gradle 构建 |
| <https://github.com/szatkus/js2me> | MIT | 纯 JavaScript，面向 Firefox OS 的浏览器端 JVM/MIDP 实现 |
| <https://github.com/MyHoldFast/j2me-web> | Apache-2.0 | 浏览器端 JavaScript（fork 自 pluotsorbet）+ Python 代理服务 + WebAssembly（C/C++ 3D 引擎） |
| <https://github.com/SquirrelJME/SquirrelJME> | MPL-2.0 | Java 运行时库 + C 实现的 NanoCoat 执行引擎，支持嵌入式与 libretro |
| <https://github.com/Rosabis/J2meJS> | GPL-2.0 | 纯 JavaScript，浏览器端，提供普通版与 KaiOS 版 |
| <https://github.com/magicus/phoneME> | GPL-2.0 | Java + C/C++，Sun phoneME 源码归档（CLDC/MIDP 与可选 JSR 模块） |
| <https://github.com/lucinhu/nano_j2me> | MIT（内含 Apache-2.0 / OFL-1.1 数据） | C99（零外部依赖、CMake），提供 PC / Android / WebAssembly / ESP32 / libretro 端口 |

`nano_j2me` 的 `docs/COMPATIBILITY_MATRIX.md` 作为异常与兼容性对照。

## 参考开源样本

以下三个 MIT 开源 J2ME 项目使用 fork 仓库，仅作为本地兼容性冒烟样本，JAR 不进仓库（按需放到 `.tmp/roms/`）：

- [gausszhou/FlappyPlaneJM](https://github.com/gausszhou/FlappyPlaneJM)（fork 自 Ghasan/FlappyPlaneJM，MIT）：本地路径 `.tmp/roms/flappy-plane.jar`；测试版按 `COMPATIBILITY.md` 打了最小冒烟补丁
- [gausszhou/Shooter](https://github.com/gausszhou/Shooter)（fork 自 RehanSaeed/Shooter，MIT）：本地路径 `.tmp/roms/shooter-fixed.jar`；原 JAR 无 MIDlet 清单，本地补入清单
- [gausszhou/Sudoku-J2ME](https://github.com/gausszhou/Sudoku-J2ME)（fork 自 woodie/Sudoku-J2ME，MIT）：本地路径 `.tmp/roms/sudoku.jar`；使用上游 `dist/SudokuJ2ME-0.1.jar`

## 点阵字体

Web 宿主默认的「点阵字体」渲染模式与 Symbian 外壳字体使用 GameHanFont（复古游戏汉化中文点阵字库）的
10 / 12 / 14 / 16px 中文字体，覆盖外壳紧凑档与应用 12 / 14 / 16px 档位，许可为 SIL Open Font License 1.1（OFL-1.1）。
字体文件、来源、上游版权与授权全文见 [NOTICE](./NOTICE) 及
[`apps/web/public/fonts/gamehanfont-OFL.txt`](./apps/web/public/fonts/gamehanfont-OFL.txt)。

## License

[Apache-2.0](./LICENSE)。
