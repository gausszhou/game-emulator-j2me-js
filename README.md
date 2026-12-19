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

## 包结构

| 包 | 路径 | 职责 |
|---|---|---|
| `@gausszhou/j2me-pal` | `packages/pal` | 平台端口：`RgbaSurface`、`AudioSink`、`RecordStorage`、`Clock`、`LogSink`。**零依赖**，只有接口 |
| `@gausszhou/j2me-jvm` | `packages/jvm` | 内核：`ClassFile` / `Interpreter` / `Runtime` / `Scheduler` / `Diagnostics`。**零依赖**，不认识任何 `java.*` 具体类，也不认识 JAR |
| `@gausszhou/j2me-cldc` | `packages/cldc` | CLDC 1.1 类库：`java.lang` / `java.io` / `java.util` / `java.lang.ref`，并提供 `createRuntime()` |
| `@gausszhou/j2me-midp` | `packages/midp` | MIDP 2.0 类库：MIDlet、LCDUI、`lcdui.game`、RMS、media、厂商垫片 |
| `@gausszhou/j2me` | `packages/j2me` | 平台装配：`Jar` / `Suite` / `Manifest` / `ClassPath` / `DeviceProfile`，并透传下层 |
| `@gausszhou/j2me-symbian` | `packages/symbian` | OS 外壳：AMS 安装管理、S60 状态机、只读界面快照、纯布局、`RuntimeSession`（DOM-free） |
| `@gausszhou/j2me-symbian-ui` | `packages/symbian-ui` | Symbian 浏览器渲染器：zrender 场景、应用帧合成与 OS 界面点击 |
| `@gausszhou/j2me-web` | `apps/web` | Vue 3 浏览器宿主：canvas 上屏、键盘/触屏/手柄、Web Audio、IndexedDB 游戏库 |
| `@gausszhou/j2me-gateway` | `apps/gateway` | 独立 TCP/TLS 网关：WebSocket 到游戏服务器，白名单/Origin/限制/TLS 校验；默认不部署，模拟器 `socket://` 接入待后续 |

依赖方向（由 `packages/jvm/test/layering.test.ts` 逐条守卫，含 `package.json` 断言）：

```
symbian-ui ──▶ symbian ──▶ j2me ──▶ midp ──┬─▶ cldc ──▶ jvm
                                           └─▶ pal
apps/web ──▶ { j2me, symbian, symbian-ui }

pal / jvm ──▶ （零依赖）
```

`apps/gateway` 是独立部署的 Node 服务，不参与上述依赖链，也不被核心反向依赖。

主链是 `j2me → midp → cldc → jvm`，`midp` 另有一条指向平台端口 `pal` 的旁路边。
`midp` 依赖 `cldc` 是因为 MIDP 是 CLDC 之上的 profile：MIDP 的类继承 CLDC 的 `java.lang.Object`、
抛 CLDC 异常；`installLcdui` 会在安装前检查 CLDC 是否已装入 `Runtime`。
下层 API 由各层逐级再导出，因此宿主和 `j2me` 不需要直接依赖 `jvm`/`cldc`。

必须守住的边：`jvm` 不认识任何类库与 JAR（靠 `ClassLibrary` / `ProgramSource` 注入）；
`midp → cldc → jvm` 单向依赖（`midp` 不直接依赖 `jvm` 包）；
`midp` 不持有平台契约（一律从 `pal` 引入）；`symbian` 只依赖 `j2me`；
`symbian-ui` 只依赖 `symbian`（浏览器专用的 zrender 渲染层，ADR-0028）。

各包的详细说明与 API 示例：

- [`packages/jvm/README.md`](./packages/jvm/README.md)：class 文件、解释器、对象堆、线程调度
- [`packages/cldc/README.md`](./packages/cldc/README.md)：CLDC 1.1 类库与规范用例
- [`packages/midp/README.md`](./packages/midp/README.md)：MIDlet、LCDUI、PNG、RMS、media
- [`packages/pal/README.md`](./packages/pal/README.md)：宿主必须实现的平台接口
- [`packages/symbian/README.md`](./packages/symbian/README.md)：OS 外壳与 AMS
- [`packages/symbian-ui/README.md`](./packages/symbian-ui/README.md)：zrender 渲染器与 OS 界面点击
- [`packages/j2me/README.md`](./packages/j2me/README.md)：JAR/class、套件装配
- [`apps/web/README.md`](./apps/web/README.md)：浏览器宿主的结构、运行链路与 URL 参数
- [`apps/gateway/README.md`](./apps/gateway/README.md)：TCP/TLS 网关协议、配置与 nginx 部署

## 操作方式

| 输入 | 映射 |
|---|---|
| 键盘/手柄 | 工具栏 ⚙ 打开设置面板 → 按键映射，可把任意手机按键绑定到键盘按键或手柄按钮；配置自动保存 |
| 默认键盘 | 方向键（A/S/D 移动）、回车/空格确认、`Q` 左软键、`W` 右软键、`C` 呼叫、`V` 挂断、`P` 暂停 |
| 默认手柄 | 十字键/左摇杆移动，A/Y 确认，X/L1 左软键，B/R1 右软键，LT/RT 呼叫/挂断，Start 暂停 |
| 触屏 | 虚拟方向键、FIRE、左右软键；方向键长按 400ms 后连发 |
| 设置 | 工具栏 ⚙ 打开设置面板，收拢运行模式（OS 模式默认 / 直接模式，切换后重载）、音效风格、渲染器（Canvas2D 默认 / WebGL 可选）、屏幕滤镜（LCD）、游戏速度（1× 默认 / 2× 倍速）、逻辑帧率（10–60 Hz 档位，默认 60 Hz）、字体渲染（默认点阵字体，可切换浏览器字体）、按键映射与「显示按键响应区域」（用半透明高亮核对 SVG 命中形状） |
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
pnpm build:demo  # 从 test/java/HelloCanvas.java 编译内置演示 JAR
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

端到端验收统一由 `e2e/` 下的 CLI 驱动：
`pnpm e2e:no-rom` 跑不依赖商业 ROM 的部分（受控 MIDlet 存档/读档、OS 外壳与直接模式浏览器验收），
会自动构建 Web 产物、启动本地服务与无头 Chrome，CI 里跑这一组；
`pnpm e2e:rom` 跑需要 `.tmp/roms/` 的真实 ROM 套件（缺 ROM 默认跳过，`--strict` 视为失败）；
`pnpm e2e` 一键按 no-rom → rom 顺序跑全部。产物与汇总在 `.tmp/e2e/REPORT.md`。

推送到 `main` 后，[`deploy.yml`](./.github/workflows/deploy.yml) 会自动把 `apps/web`
发布到 GitHub Pages（`https://<user>.github.io/game-emulator-j2me-js/`）。

## 使用

- 拖入 `.jar`、点击工具栏「选择 JAR 文件」按钮，或直接模式未运行时点击屏幕选择文件；
- 游戏运行报错/异常退出会弹出错误提示，可一键复制完整错误报告（含堆栈与最近诊断日志；移动端可长按文本手动复制）；
- 多 MIDlet 时先出现选择列表，方向键 + 回车确认；
- 键盘映射：方向键、回车（FIRE）、数字键、`Q`/`W` 软键；
- 触屏：方向键 / FIRE / 左右软键，横屏自动并排；
- 地址栏 `?jar=https://…/game.jar` 可直接加载远程套件（需允许 CORS）。
- 设置面板可切换设备档案（Sony Ericsson S700 240×320、Nokia N-Gage 176×208、Nokia 6600 176×220），
  分辨率由档案决定，不再单独提供分辨率切换；地址栏 `?device=nokia-6600` 可直接以指定机型启动。
  缩放、字体设置（字体渲染 / 字号）、屏幕滤镜与截图都在设置面板/工具栏中；
  详见 [ADR-0020](./docs/adr/0020-device-profiles-and-extended-screens.md)、[ADR-0025](./docs/adr/0025-screen-scope-portrait-240x320.md)
  与 [ADR-0026](./docs/adr/0026-profile-resolution-settings-panel.md)。

## 设计要点

- **核心与宿主分离**：核心只认字节、类与 surface；宿主只认 DOM。见 [ADR-0002](./docs/adr/0002-ts-interpreter-native-classlib.md)。
- **解释器显式调用栈 + 协作调度**：Java 方法调用不递归进 JS 栈，线程在字节码预算处切换。见 [ADR-0003](./docs/adr/0003-explicit-stack-cooperative-scheduling.md)。
- **事件线程**：输入与 `callSerially` 统一入队，宿主每拍 `dispatchEvents`，不在绘制中重入 Java。
- **信任 preverified**：不做字节码类型校验，只做结构校验；不支持 `jsr` / `ret`。见 [ADR-0004](./docs/adr/0004-trust-preverified-structural-check.md)。
- **RGBA surface + 宿主字体绘制器**：绘制结果逐像素确定；Web 宿主注入 Ark Pixel / 系统字体绘制器，核心包不内置字形数据。见 [ADR-0005](./docs/adr/0005-rgba-surface-bitmap-fonts.md)。
- **Web 宿主默认 Canvas2D 上屏，WebGL 可选加速**：核心仍写 RGBA surface，浏览器宿主默认用 2D Canvas 直接上屏；显式选择 WebGL 时用 WebGL2/WebGL1 上传纹理并在 shader 中做 LCD 滤镜，不可用时回落 2D Canvas；软件光栅器写入像素时直接上传原始 RGBA 缓冲，不再经隐藏 canvas 整帧往返。M3G / Micro3D 另有可选 WebGL 后端，WebGL1 与 WebGL2 都与呈现器共享上下文直接合成纹理、同步正常帧不 `readPixels`；WebGL2 呈现器跳过空/未变化 overlay 上传并用不可变纹理，M3G 合并视图投影、按值缓存 uniform/纹理状态并懒编译高频 shader 变体，Micro3D 单次 VBO 上传并复用批次缓冲。默认 Canvas2D 下 M3G 走软件光栅器，失败/不支持时整帧回落软件光栅器，见 [ADR-0030](./docs/adr/0030-webgl-frame-presenter.md)、[ADR-0032](./docs/adr/0032-default-canvas2d-presenter.md)、[ADR-0043](./docs/adr/0043-webgl1-shared-context-and-pixel-source.md) 与 [ADR-0044](./docs/adr/0044-webgl2-rendering-pipeline-optimizations.md)。
- **数值语义**：`int` 32 位回绕；`long` 用 JVM 的 hi/lo 双槽（[ADR-0007](./docs/adr/0007-long-representation-hi-lo.md)）；`float` 单槽 `Math.fround`、`double` 双槽 `DataView` 位模式（[ADR-0008](./docs/adr/0008-float-double-representation.md)）。
- **设备档案**：默认 SonyEricsson S700（240×320），另含 Nokia N-Gage（176×208）、Nokia 6600（176×220）；
  平台串与分辨率都由档案决定并写入系统属性，设置面板与 `?device=` 可切换（ADR-0026）。

## 兼容性摘要

已实现并测试覆盖：

- **核心**：`Object` / `String`（含 `regionMatches`）/ `StringBuffer` / `StringBuilder` / 包装类型（含 `equals`·`hashCode`）/ `Math`（含 `round`）/ `Random`（与 Java 逐位一致的 48 位 LCG）/ `System` / `Date` / `TimeZone` / `Calendar` / `Timer` / 异常族；
- **IO**：`ByteArrayInputStream` / `ByteArrayOutputStream` / `DataInput(Stream)` / `DataOutput(Stream)` / Reader-Writer UTF-8 / 修改版 UTF-8 的 `readUTF`·`writeUTF`；
- **引用**：`java.lang.ref.Reference` / `WeakReference`（CLDC 1.1 增补，不主动清除）；
- **线程**：`Thread`（`start` / `sleep` / `join` / `interrupt` / `currentThread` 按线程身份）、`Runnable`；
- **LCDUI**：`Display`、`Canvas`（按键、动作码、全屏）、`TextBox`、`Alert`、`List`（隐式/显式/多选）、`Form` 与 `StringItem`/`ImageItem`/`TextField`/`ChoiceGroup`/`Gauge`/`DateField`/`Spacer`、`Command` 菜单、`Ticker`；
- **game**：`GameCanvas` 按键位、`Layer`/`Sprite` 帧与碰撞、`TiledLayer`、`LayerManager`、`drawRegion`/`drawRGB`；
- **RMS**：记录读写/删除、`RecordEnumeration`（含 `RecordFilter` / `RecordComparator` 回调）、`RecordStore.listRecordStores`、localStorage 持久化；
- **media**：`Player` 状态机、WAV（PCM 8/16/24/32-bit、float、A-law/μ-law、IMA ADPCM）、MIDI、TTL 音序、`Tempo/Pitch/Rate/MIDIControl`，以及经宿主解码的 MP3/AAC/Ogg 等编码音频；`VideoControl` 支持宿主帧实时覆盖显示与截图、`RecordControl` 支持录制写入；
- **厂商垫片**：`com.nokia.mid.ui`（`FullCanvas` / `DirectGraphics` / `DirectUtils` / `DeviceControl`）、`com.nokia.mid.sound.Sound`（TTL/WAV 播放）、Sprint `Clip`/`Player`、Samsung `AudioClip`/`Vibration`/`LCDLight`/`SM`/`SMS` 等。
- **网络**：MIDP `Connector` 的 HTTP/HTTPS、原生异步等待/取消（ADR-0047）、PAL `NetworkBackend` 与按套件授权（ADR-0048/0049）；Web 宿主默认接入浏览器适配器并**直连**（跨域由游戏服务端通过 CORS 处理），仅当显式配置代理时才经代理转发；按套件、按 origin 询问授权，并在设置页管理/撤销持久授权。

未实现/受限：未注入 `HostServices.network` 的宿主（或显式 `network: false`）仍保持默认关闭、`Connector` 立即失败；`HttpsConnection.getSecurityInfo` 暂无证书信息，流式传输、`socket://`/`ssl://`/`datagram://`/`comm:` 与 cookie jar 未实现；浏览器直连跨源受 CORS 限制，需按 [docs/network-proxy.md](./docs/network-proxy.md) 配置代理。其余受限项：PIM 完整时区/重复规则与扩展字段、Nokia `CanvasItem`/手势/帧动画、视频编解码（控制面已支持宿主 `MediaBackend` 注入）、部分厂商 API。
详见 [COMPATIBILITY.md](./COMPATIBILITY.md) 与 [ROADMAP.md](./ROADMAP.md)。

## 规范用例

除了按功能组织的单测，各 JSR 都有**按规范条目逐条对照**的用例：

| 规范 | 位置 | 说明 |
|---|---|---|
| CLDC 1.1（JSR-139，基线 JSR-30） | [`packages/cldc/test/spec/`](./packages/cldc/test/spec/SPEC-cldc11.md) | 53 条，含 1.1 相对 1.0 的增补项（浮点、`WeakReference`、`Math` 扩充） |
| MIDP 2.0（JSR-118） | [`packages/midp/test/spec/`](./packages/midp/test/spec/SPEC-canvas-display.md) | Canvas / Display / Alert 的行为与时机 |
| MIDP 2.0 · Graphics 与游戏 API | [`graphics.test.ts`](./packages/midp/test/graphics.test.ts)、[`graphics-extended.test.ts`](./packages/midp/test/graphics-extended.test.ts)、[`graphics-game-extra.test.ts`](./packages/midp/test/graphics-game-extra.test.ts)、[`graphics-alpha-list.test.ts`](./packages/midp/test/graphics-alpha-list.test.ts)、[`font.test.ts`](./packages/midp/test/font.test.ts)、[`canvas-paint-state.test.ts`](./packages/midp/test/canvas-paint-state.test.ts)、[`game-full.test.ts`](./packages/midp/test/game-full.test.ts)、[`gamecanvas.test.ts`](./packages/midp/test/gamecanvas.test.ts)、[`drawregion.test.ts`](./packages/midp/test/drawregion.test.ts) | 绘制、颜色/灰度、裁剪、描边、锚点、`drawRegion`、Sprite/TiledLayer 等语义与边界 |
| MIDP 2.0 · LCDUI 高层组件 | [`lcdui-highlevel-api.test.ts`](./packages/midp/test/lcdui-highlevel-api.test.ts)、[`lcdui-components.test.ts`](./packages/midp/test/lcdui-components.test.ts)、[`lcdui-robustness.test.ts`](./packages/midp/test/lcdui-robustness.test.ts)、[`highlevel.test.ts`](./packages/midp/test/highlevel.test.ts)、[`form-item-listener.test.ts`](./packages/midp/test/form-item-listener.test.ts)、[`compat-exceptions.test.ts`](./packages/midp/test/compat-exceptions.test.ts) | Form/List/Alert/TextBox/Item 等构造、常量、约束与异常语义 |
| MIDP 2.0 · RMS | [`rms-full.test.ts`](./packages/midp/test/rms-full.test.ts)、[`rms.test.ts`](./packages/midp/test/rms.test.ts) | 记录语义、枚举/过滤/排序、区间校验、关闭与容量异常（`MIDP-RMS-010..013`） |
| MMAPI（JSR-135） | [`media.test.ts`](./packages/midp/test/media.test.ts)、[`media-host.test.ts`](./packages/midp/test/media-host.test.ts)、[`midi.test.ts`](./packages/midp/test/midi.test.ts)、[`host-services.test.ts`](./packages/midp/test/host-services.test.ts) | 播放器状态机、控制器、PlayerListener 事件队列、TTL/WAV/MIDI、定位器与 Video/Record（`MIDP-MEDIA-001..007`、`MIDP-MIDI-001`） |
| M3G（JSR-184） | [`m3g.test.ts`](./packages/midp/test/m3g.test.ts)、[`m3g-render.test.ts`](./packages/midp/test/m3g-render.test.ts)、[`m3g-animation.test.ts`](./packages/midp/test/m3g-animation.test.ts)、[`m3g-lighting.test.ts`](./packages/midp/test/m3g-lighting.test.ts)、[`m3g-mesh.test.ts`](./packages/midp/test/m3g-mesh.test.ts)、[`m3g-picking.test.ts`](./packages/midp/test/m3g-picking.test.ts)、[`m3g-sprite.test.ts`](./packages/midp/test/m3g-sprite.test.ts)、[`m3g-loader.test.ts`](./packages/midp/test/m3g-loader.test.ts)、[`m3g-scene.test.ts`](./packages/midp/test/m3g-scene.test.ts)、[`m3g-golden.test.ts`](./packages/midp/test/m3g-golden.test.ts) | 类形状、软件光栅器、动画/蒙皮、光照、拾取、Loader 与 golden 比对 |
| JSR-75 FileConnection / PIM | [`jsr75.test.ts`](./packages/midp/test/jsr75.test.ts)、[`pim-values.test.ts`](./packages/midp/test/pim-values.test.ts)、[`pim-calendar.test.ts`](./packages/midp/test/pim-calendar.test.ts)、[`file-storage.test.ts`](./packages/midp/test/file-storage.test.ts)、[`pim-storage.test.ts`](./packages/midp/test/pim-storage.test.ts) | 虚拟盘、目录元数据、PIM 联系人/事件/待办与 vCard/vCalendar、宿主存储持久化 |
| JSR-82 蓝牙 / JSR-256 传感器 | [`jsr75.test.ts`](./packages/midp/test/jsr75.test.ts)、[`host-services.test.ts`](./packages/midp/test/host-services.test.ts) | 无硬件降级、PAL `BluetoothBackend`/`SensorProvider` 注入与事件队列 |
| JSR-120/205 WMA | [`wma.test.ts`](./packages/midp/test/wma.test.ts)、[`jsr75.test.ts`](./packages/midp/test/jsr75.test.ts)、[`host-services.test.ts`](./packages/midp/test/host-services.test.ts) | `sms://`/`mms://`/`cbs://`、地址/端口路由、分片、MultipartMessage 与 `MessagingGateway` |

写法约定：用例是对规范要求的**改写**（不引用原文），只断言规范明确要求的行为；
「实现自由」的部分（随机分布、垃圾回收时机、线程调度顺序）不断言，单列在文档里。

这套用例抓出过多个真实缺陷，例如 `System.arraycopy` 抛宿主 `Error`（MIDlet 的
`catch` 接不住）、`Timer.schedule` 的 long 参数只取高 32 位导致**周期任务永不重复**、
`Random` 的 long 种子恒按 0 初始化。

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

- [路线图 ROADMAP](./ROADMAP.md) · [术语表 CONTEXT](./CONTEXT.md) · [兼容性 COMPATIBILITY](./COMPATIBILITY.md) · [更新日志 CHANGELOG](./CHANGELOG.md)
- [class 文件速查](./docs/ClassFile.md) · [MIDP 速查](./docs/MIDP.md) · [ADR 索引](./docs/adr/README.md)
- 架构决策：[ADR-0001](./docs/adr/0001-scope-cldc11-midp20.md) ～ [ADR-0049](./docs/adr/0049-browser-network-adapter-and-grants.md)

## 参考规范

- [MIDP 2.0 规范（JSR 118）](https://www.jcp.org/en/jsr/detail?id=118) · [CLDC 1.1（JSR 139）](https://www.jcp.org/en/jsr/detail?id=139) · [CLDC 1.0（JSR 30）](https://www.jcp.org/en/jsr/detail?id=30)
- [MMAPI（JSR 135）](https://www.jcp.org/en/jsr/detail?id=135) · [M3G 1.1（JSR 184）](https://www.jcp.org/en/jsr/detail?id=184)
- [FileConnection / PIM（JSR 75）](https://www.jcp.org/en/jsr/detail?id=75) · [蓝牙（JSR 82）](https://www.jcp.org/en/jsr/detail?id=82) · [Mobile Sensor API（JSR 256）](https://www.jcp.org/en/jsr/detail?id=256)
- [WMA 1.0（JSR 120）](https://www.jcp.org/en/jsr/detail?id=120) · [WMA 2.0（JSR 205）](https://www.jcp.org/en/jsr/detail?id=205)
- [CLDC 1.1 API 文档](https://docs.oracle.com/javame/config/cldc/ref-impl/cldc1.1/jsr139/index.html) · [MIDP 2.0 API 文档](https://docs.oracle.com/javame/config/cldc/ref-impl/midp2.0/jsr118/index.html)
- [CLDC Byte Code Typechecker（preverify / StackMap）](https://docs.oracle.com/javame/8.0/api/cldc/api/doc-files/CLDCtypechecker.html)

## 参考实现

仅作行为对照，不抄代码：

- [freej2me](https://github.com/hex007/freej2me)
- [KEmulator](https://github.com/shinovon/KEmulator)
- [J2ME-Loader](https://github.com/nikita36078/J2ME-Loader)
- [js2me](https://github.com/szatkus/js2me)
- [j2me-web](https://github.com/MyHoldFast/j2me-web)
- [SquirrelJME](https://github.com/SquirrelJME/SquirrelJME)
- [phoneME](https://github.com/magicus/phoneME)
- [nano_j2me](https://github.com/lucinhu/nano_j2me)（C99 可移植运行时；其 `docs/COMPATIBILITY_MATRIX.md` 作为异常与兼容性对照）

## 参考开源样本

以下三个 MIT 开源 J2ME 项目仅作为本地兼容性冒烟样本，JAR 不进仓库（按需放到 `.tmp/`）：

- [Ghasan/FlappyPlaneJM](https://github.com/Ghasan/FlappyPlaneJM)（MIT）：本地路径 `.tmp/flappy/flappy-plane.jar`；测试版按 `COMPATIBILITY.md` 打了最小冒烟补丁
- [RehanSaeed/Shooter](https://github.com/RehanSaeed/Shooter)（MIT）：本地路径 `.tmp/roms/free/shooter-fixed.jar`；原 JAR 无 MIDlet 清单，本地补入清单
- [woodie/Sudoku-J2ME](https://github.com/woodie/Sudoku-J2ME)（MIT）：本地路径 `.tmp/roms/free/sudoku.jar`；使用上游 `dist/SudokuJ2ME-0.1.jar`

## License

[Apache-2.0](./LICENSE)。Web 端点阵字体渲染使用的 10/12/16px 中文字体来自 Ark Pixel Font（OFL-1.1），详见 [NOTICE](./NOTICE)。
