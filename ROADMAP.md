# Roadmap 路线图

本路线图描述 J2ME（CLDC/MIDP）模拟器从工程骨架到「能玩老手机游戏」的分阶段目标。
每个阶段都以「能跑通某类 MIDlet、且有可自动验证的验收物」为标准，避免只堆代码而没有可验证成果。

> 当前进度：**M0–M7 与阶段 5 全部完成**，包边界重构（阶段 0.5）与 Symbian OS 外壳（S0–S6）已落地。
> 四款真实游戏（仙剑 + 彩虹城堡 1/2/3）与 15/15 商店样本（含 JBenchmark 系列）通过端到端验收；
> 同一套 MIDP 实现可跑在浏览器与 Node 两种宿主上。
> v1.1 扩展项中，**M8（MMAPI）、M9（Nokia UI）、M10（M3G 三档）与 M3D 独立模块已落地**；
> 阶段 12 的 WMA、Sprint/Samsung 厂商 API、JSR-75/82/256 与可选 PAL 服务注入（ADR-0023/0024）已接入。
> 决策见 [ADR-0014](docs/adr/0014-extend-scope-optional-packages.md) 与 [ADR-0017](docs/adr/0017-m3g-renderer.md)。

工程约定沿用 [game-emulator-gb-js](https://github.com/gausszhou/game-emulator-gb-js)：

- pnpm workspace，七个包 + 浏览器宿主，依赖方向单向且由测试守卫；
- 核心包 tsconfig **不含 DOM lib**，`document` / `window` / `AudioContext` 一旦出现在库里就编译失败；
- 每个里程碑在 CI 里全自动验收，不靠人工点一遍；
- 文档与代码同批提交（`feat(xxx):` 与 `docs:` 分开），决策写进 `docs/adr/`；
- 图例：`[x]` 已完成 · `[ ]` 待办 · `[~]` 进行中；优先级：**P0** 必须 · **P1** 重要 · **P2** 增强。

---

## 目标与范围

**目标**：在浏览器与 Node 中运行 MIDP 1.0 / MIDP 2.0 的 MIDlet（CLDC 1.0 编译产物 + CLDC 1.1 编译产物），
面向 2000–2010 年的功能机游戏。

**基线**：CLDC 1.1 + MIDP 2.0。MIDP 2.0 向下兼容 MIDP 1.0，因此 1.0 的 MIDlet 必须能直接跑。
CLDC 1.1 相对 1.0 增补了浮点与弱引用（JSR 139），实现按 1.1 的超集做，验收里保留 CLDC 1.0 产物。

> **v1.1 起纳入范围**（[ADR-0014](docs/adr/0014-extend-scope-optional-packages.md)）：
> MMAPI(JSR-135) 补全、Nokia UI 补全、M3G(JSR-184) 分三步实现；
> 另规划 WMA 1.0（JSR-120）、Sprint PCS Media API 与 Samsung API 1.0（阶段 12）。
> 它们排在 M0–M7 之后（M8/M9/M10 与阶段 12），不阻塞 v1 发布。
> 其中 M3G 分「优雅失败 → 软件光栅器子集 → 动画与光照」三档，
> 每档有独立放行标准，不达标就不宣布支持。

**非目标（v1 明确不做）**：

- JSR-75（FileConnection / PIM）、JSR-82（蓝牙）；
- OTA 安装、JAD 下载、MIDlet 签名校验、权限域与 push registry；
- 数字版权、DRM、运营商计费；
- 联机与多设备；
- JVM 堆快照式「即时存档」（存档走 RMS，见阶段 5）；
- 厂商原生 API 的**完整**覆盖：只做命中率最高的 Nokia UI 子集（见阶段 9）；
- 设备真机级字体差异（用宿主注入的 GameHanFont/系统字体，差异记录在 COMPATIBILITY）。

### 首批测试目标（`.tmp/roms`，不进仓库）

用户提供的三款《彩虹城堡》（简乐互动，2006–2010）作为 M6 冒烟与中期自测的主目标：

| 样本 | 大小 | 类数 | 类版本 | KEmulator 运行档案 | 资源 |
|---|---|---|---|---|---|
| 彩虹城堡1-七彩宝石篇 | 262 KB | 36 | 45.3 | SonyEricssonS700 | 101 PNG / 16 MIDI / 82 sce / 59 map |
| 彩虹城堡2-魔界双星篇 | 513 KB | 44 | 48.0 | SonyEricssonS700i | 173 PNG / 19 MIDI / 140 sce / 81 map |
| 彩虹城堡3-命运的征程 | 693 KB | 41 | 48.0 | SonyEricssonW900i | 226 PNG / 21 MIDI / 205 sce / 112 map |

sha256（顺序同上）：`a0d153bc06d8…` / `2d871f9ccb28…` / `f432cba0fa78…`

共同画像：CLDC-1.0 / MIDP-2.0、单 MIDlet（`engine.GameMIDlet`）、已预验证（Code 全带 `StackMap`，无 `jsr`/`ret`）、
无 `float`/`double` 常量、只用 `Canvas` 自绘（不用 Form/List/GameCanvas/Sprite）、用到 RMS 与 media（`audio/midi`、`audio/x-wav`）、
类名混淆成 `a`/`b`/`c` 且在默认包、部分类（2/3）引用 `Connector` 访问 `http://10.0.0.172:80` 等老网关。

这份画像直接决定了下面的优先级；各阶段里标了「首批目标」的条目就是按它排的。

**安全边界**（ADR-0004，网络边界经 ADR-0048/0049 修订）：JAR 视为不可信输入——不解压到文件系统、
不 `eval` / `new Function`、不加载本地原生代码；网络仅在宿主显式注入后端并按套件授权后可用，
未注入时仍不可访问；任何时候给单帧设指令预算，防止死循环卡死宿主。

---

## 包结构（已实施）

早期规划是两个包（`j2me` 全包 + `midp`）。实施过程中为了切断反向依赖，拆成了现在的六个：

| 包 | 路径 | 职责 |
|---|---|---|
| `@gausszhou/j2me-pal` | `packages/pal` | **平台端口**：`RgbaSurface`、`AudioSink`、`RecordStorage`、`Clock`、`LogSink`、`MidiSong`。**零依赖** |
| `@gausszhou/j2me-jvm` | `packages/jvm` | **内核**：`ClassFile` / `Interpreter` / `Runtime` / `Scheduler` / `Diagnostics` / `ClassLibrary` / `ProgramSource`。**零依赖** |
| `@gausszhou/j2me-cldc` | `packages/cldc` | **CLDC 1.1 类库**：`java.lang` / `java.io` / `java.util` + `createRuntime()` |
| `@gausszhou/j2me-midp` | `packages/midp` | **MIDP 2.0 类库**：LCDUI、`lcdui.game`、RMS、media、厂商垫片 |
| `@gausszhou/j2me` | `packages/j2me` | **平台装配**：`Jar` / `Suite` / `Manifest` / `ClassPath` / `DeviceProfile`，并透传全部下层 |
| `@gausszhou/j2me-symbian` | `packages/symbian` | **OS 外壳**：AMS 安装管理、S60 界面、屏幕合成、`RuntimeSession`（DOM-free） |
| `@gausszhou/j2me-web` | `apps/web` | **浏览器宿主**：canvas 上屏、键盘/触屏、Web Audio、IndexedDB |

依赖图（`packages/jvm/test/layering.test.ts` 逐条守卫，含 `package.json` 断言）：

```
symbian ──▶ j2me ──▶ midp ──┬─▶ cldc ──▶ jvm
                            └─▶ pal
apps/web ──▶ { j2me, symbian }

pal   ──▶ （零依赖）
jvm   ──▶ （零依赖）
```

必须守住的边：

1. **`jvm` 不认识任何类库、不认识 JAR**。类库通过 `ClassLibrary` 注入，类源通过 `ProgramSource` 接口进入——
   这两道接缝让「裸 JVM」可以脱离 CLDC/MIDP 单独测试。
2. **`midp` 依赖 `cldc`**：MIDP 是 CLDC 之上的 profile，`installLcdui` 会检查 CLDC 已安装；
   `midp` 同时依赖 `pal` 的接口，不持有平台契约。`AudioSink` / `RecordStorage` / `RgbaSurface`
   都定义在 `pal`，因此同一套 MIDP 实现能同时跑在浏览器和 Node 上
   （见 `packages/j2me/test/pal-node-host.test.ts`，那里断言了 `typeof document === "undefined"`）。
3. **`symbian` 只依赖 `j2me` 一个包**。它是 OS 外壳，不该认识解释器细节；
   装配知识留在 `j2me`，宿主不知道 `Runtime` + `installLcdui` 怎么拼。

包依赖是单向链 `j2me → midp → cldc → jvm`，但运行时控制流不是简单的栈：
本项目仍存在「类库依赖宿主接口」（`installLcdui(runtime, host)` 通过 PAL 注入）与
「宿主反向驱动内核」（`host.dispatchEvents(interpreter)`）两条驱动边。
所以心智模型是**内核 + 三类插件 + 组装根**；上面的链只约束**包依赖方向**（编译期与装配契约），
不描述运行时控制流。详见 [ADR-0018](docs/adr/0018-layer-chain-midp-cldc.md)。

---

## 阶段 0：工程骨架（已完成）

基础架构、模块划分、文档与验收流水线。

- [x] **ADR-0001 范围**：CLDC 1.1 + MIDP 2.0，兼容 MIDP 1.0；M3G/网络/push 明确不做
- [x] **ADR-0002 架构**：自研 TS 字节码解释器 + TS 原生类库；不引入 CheerpJ、不做 Java→JS 转译
- [x] **ADR-0003 线程模型**：解释器维护显式调用栈，不走 JS 递归；协作式调度，字节码预算是切换点
- [x] **ADR-0004 校验与安全**：信任 preverified 产物，只做结构校验（不做类型校验）；JAR 只读、无网络、无 eval
- [x] **ADR-0005 渲染与字体**：核心维护 RGBA surface；宿主注入字体绘制器并负责缩放与合成
- [x] **ADR-0006 long/float 表示**：`long` 用 `BigInt`，`float` 用 `Math.fround` 逐运算舍入（基准覆盖热路径）
- [x] pnpm workspace：根 `package.json`、`pnpm-workspace.yaml`（catalog）、`tsconfig.base.json`、`vitest.config.ts`
- [x] `packages/j2me`：`src/index.ts` 公共出口；`tsconfig` 不含 DOM lib
- [x] `packages/midp`：依赖 `@gausszhou/j2me`；同样无 DOM lib
  （此后 S1–S7 拆成六个包，见下方「阶段 0.5：包边界重构」）
- [x] `apps/web`：Vite 宿主，dev 端口固定为 1648，写进 README
- [x] 骨架类：`Jar` / `ClassFile` / `Interpreter` / `Scheduler` / `Runtime` 与 `Display` / `Canvas` / `Surface` 空实现
- [x] `CONTEXT.md` 术语表：MIDlet / MIDlet 套件（suite）/ JAD / JAR / Displayable / Canvas / GameCanvas / RMS / 设备档案 / 宿主
- [x] `README.md`、`CHANGELOG.md`、`COMPATIBILITY.md`、`docs/ClassFile.md`、`docs/MIDP.md` 骨架
- [x] `scripts/build-test-jars.mjs`：用 `javac --release 8` 编译 `tests/java/**`（对 `javax.microedition` 编译桩），产物进 `tests/fixtures/jars/`
- [x] CI：typecheck + test + build（沿用 gb-js 的 workflow 结构）

**验收**：`pnpm typecheck` / `pnpm test` / `pnpm build` 全绿；两个库都能在 Node 中 `import` 并实例化；
`packages/*` 的 tsconfig 一旦引用 DOM 就编译失败（故意加一行验证一次）。

> 状态：**已完成**（2026-12-11）。`pnpm install` / `typecheck` / `test` / `build` 全绿；
> dev 服务器在 `http://localhost:1648` 正常响应；DOM 边界用 `document.body` 探针验证过
> （编译失败后移除）；10 条单测通过。ADR 0001–0006 见 [docs/adr](./docs/adr/)。

---

## 阶段 0.5：包边界重构（已完成）

早期规划只有两个包（`j2me` 装下一切、`midp` 在它之上）。真实游戏跑起来之后，出现了几处**反向依赖**：
`Runtime` 硬编码 CLDC 类库、`midp` 自己定义 `AudioOutput`/`RecordStorage`、`jvm` 认识 JAR。
这些边让「裸 JVM 单测」「同一套类库跑在 Node 上」都做不到，因此做了拆分。

| 步 | 内容 | 状态 |
|---|---|---|
| S1 | 拆出 `packages/jvm`：ClassFile / Interpreter / Runtime / Scheduler / Diagnostics / util | ✅ |
| S2 | `Runtime` 接受类库注入，`ProgramSource` 切断 `jvm → j2me` 反向边 | ✅ |
| S3 | 拆出 `packages/cldc`：`java.lang`/`io`/`util` 与 `createRuntime()` | ✅ |
| S4 | 拆出 `packages/pal`：`RgbaSurface`/`AudioSink`/`RecordStorage`/`Clock` 上移，`midp` 只依赖接口 | ✅ |
| S5 | `j2me` 收敛为平台装配（类源 + 设备档案 + 透传） | ✅ |
| S6 | 守卫测试 `packages/jvm/test/layering.test.ts`：扫真实 import 图与 `package.json` | ✅ |
| S7 | 纯 Node 宿主验证：`pal-node-host.test.ts` 断言无 DOM 也能跑 MIDlet | ✅ |

**验收**：六包 typecheck 全绿；守卫测试抓到过作者自己的漏配（`j2me → pal` 未登记），
说明它确实在起作用；同一份 MIDP 实现同时通过浏览器与 Node 宿主。

> 决策记录见 [ADR-0012](docs/adr/0012-split-jvm-package.md)（拆 jvm）与
> [ADR-0013](docs/adr/0013-kernel-and-plugins.md)（内核 + 插件，非分层栈）。

---

## 阶段 1：MVP —— 从 JAR 到第一帧（已完成）

目标：拖入一个自写的 `hello-canvas.jar`，屏幕亮起来、按键有响应、能正常退出。

> M1 只做能跑通单帧的最小路径，不追求 API 完整；缺失的类用「Stub 但记录」策略，抛 `UnsupportedOperationException` 并在日志里点名。

### 1.1 JAR / JAD / MIDlet 套件 · P0

- [x] ZIP：EOCD、中央目录、本地头；stored 与 deflate 两种压缩；CRC32 校验；拒绝加密与 zip64（给出可读错误）
- [x] `inflate` 自实现（参照 puff 的算法，不引第三方依赖），单测覆盖固定/动态 Huffman 与距离码
- [x] JAR manifest 解析：RFC 822 续行（行首空格）、UTF-8、大小写不敏感键
- [x] JAD 解析：`MIDlet-Name` / `MIDlet-Version` / `MIDlet-Vendor` / `MIDlet-1..n` / `MicroEdition-Configuration` / `MicroEdition-Profile` / `MIDlet-Icon`；忽略 `KEmu-Platform` 等模拟器私有键
- [x] `META-INF`：只读 `MANIFEST.MF`，签名文件忽略（首批目标未签名）
- [x] 套件模型：解析 `MIDlet-<n>: 名称, 图标, 主类`，暴露 `midlets[]` 供宿主选择；JAD 同名属性覆盖 manifest
- [x] 入口：`new Jar(bytes)` + `Suite.fromJar(jar)`，附 `ClassPath` 类索引（内部名/点分名、懒解析、缓存）

### 1.2 class 文件与类加载 · P0（绝大部分完成）

- [x] 魔数、版本（首批目标为 45.3 与 48.0；接受 45–52，即 preverify 产物与 `javac --release 8` 产物；53+ 拒绝并提示）
- [x] 常量池全 tag：Utf8 / Integer / Float / Long / Double / Class / String / Fieldref / Methodref / InterfaceMethodref / NameAndType（其余 tag 报错）
- [x] `access_flags` / `this_class` / `super_class` / `interfaces` / `fields` / `methods` / `Code` / `exception_table`
- [x] 属性：`ConstantValue`、`Exceptions` 解析（`Code` 已解析；`StackMap` / `StackMapTable` / `LineNumberTable` / `LocalVariableTable` 只跳过）
- [x] 类加载：从套件类索引按二进制名解析；**支持默认包（无包名）与混淆短类名（首批目标全是 `a`/`b`/`c`）**
- [x] `<clinit>` 时机：主动使用才初始化（`invokestatic` / `getstatic` / `putstatic` 触发）
- [x] 结构校验：指令边界、分支目标落在方法内、tableswitch / lookupswitch 范围
- [x] 结构校验补齐：`max_stack` / `max_locals` 使用深度与常量池索引的完整校验（解释器阶段）

### 1.3 解释器最小集合 · P0

- [x] 栈帧：locals / operand stack 用预分配的 `Array`，PC 与方法引用显式保存（ADR-0003）
- [x] 指令：`ldc*` / `const*` / `iload/istore` 家族 / `iadd/isub/imul/idiv/irem/ineg` / `iinc` /
      `ifeq..ifle` / `if_icmp*` / `goto` / `tableswitch` / `lookupswitch` / `return` 家族 /
      `new` / `newarray` / `anewarray` / `arraylength` / 数组读写 / `getfield` / `putfield` / `getstatic` / `putstatic` /
      `invokespecial` / `invokestatic` / `invokevirtual` / `invokeinterface` / `checkcast` / `instanceof` / `athrow`（基础）
- [x] 已实现子集：常量、`iload/istore`、`iadd..irem/ineg`、`iinc`、`if*` / `goto`、
      `tableswitch` / `lookupswitch`、`return` 家族、`getstatic` / `putstatic`、`invokestatic`、
      对象与字段（`new` / `getfield` / `putfield` / `<init>`）、数组（`newarray` / `anewarray` /
      `arraylength` / 数组读写）、`invokespecial` / `invokevirtual` / `invokeinterface`、
      `checkcast` / `instanceof`、`athrow` + 异常表（当前帧与跨帧展开）
- [x] 方法分派：类内方法索引 + 接口分派；构造器 `invokespecial <init>` 与 `this` 传递
- [x] 支持 `jsr` / `jsr_w` / `ret` / `wide ret`：兼容未预验证或保留子程序的老式 JAR
      （CLDC preverify 通常会内联它们，但线上仍有不经过 preverify 的包；ADR-0058）

### 1.4 核心类库最小集合 · P0

> 这些类现在都在 `packages/cldc`（阶段 0.5 的 S3 拆出）；`jvm` 只保留机制，不含任何 `java.*` 实现。

- [x] `java.lang`：`Object`（`equals` / `hashCode` / `toString` / `getClass`）、`String`（构造、`length` / `charAt` / `equals` / `indexOf` / `substring` / `toString` / `concat`）、`StringBuffer`（`append` 全类型 / `toString`）、`Class`（`getName` / `isInstance` / `forName`）、`System`（`currentTimeMillis` / `arraycopy` / `out`）、`Math`（整数部分）、`Integer` / `Long` / `Short` / `Byte` / `Character` / `Boolean`（`parseInt` / `toString` / `valueOf`）、`Throwable` 家族
- [x] `java.io`：`InputStream` / `OutputStream` / `ByteArrayInputStream` / `ByteArrayOutputStream` / `PrintStream`（`System.out` 接到宿主日志）、`DataInputStream` / `DataOutputStream`（含 modified UTF-8 `readUTF` / `writeUTF`）
- [x] `java.util`：`Vector`、`Hashtable`、`Random`（固定种子可复现）
- [x] 原生方法注册表：`(类名, 方法名, 描述符) → TS 函数`；原生方法一律叶子函数，不回调 Java（回调统一走事件队列）
- [x] 起步：`java/lang/Object`（`<init>` / `hashCode` / `equals`）、`java/lang/System.arraycopy`、`java/lang/Math`（`abs` / `max` / `min`）；核心类不占 `classCount`
- [x] 字符串：`ldc` 字符串常量（驻留表）、`String`（`length` / `charAt` / `equals` / `hashCode` / `indexOf` / `substring` / `concat` / `compareTo` / `trim` / `startsWith` / `endsWith` / `valueOf`）、
      `StringBuffer`（`append` 的 String / int / char 重载、`toString` / `length`）、`Integer.parseInt` / `toString`
- [x] 异常与 `Class`：`Throwable` / `Exception` / `RuntimeException` 及常用子类（NPE / AIOOBE / CCE / IAE / ISE / Arithmetic…）、
      `Object.getClass` + `Class.getName`
- [x] `java.io`：`InputStream` / `OutputStream`（抽象）、`ByteArrayInputStream`、`DataInputStream`
      （`readInt` / `readShort` / `readByte` / `readBoolean` / `readFully`）、`IOException`
- [x] `java.util`：`Vector` / `Stack` / `Random`
- [x] `System.currentTimeMillis()`（long，见 ADR-0007）与 `Class.getResourceAsStream`
- [x] 剩余 `java.lang`：`System.out`、`Character` / `Long` / `Short` / `Byte` / `Boolean` 装箱类
- [x] `String.getBytes()`（UTF-8）与 `getBytes(String)`；解释器补 `ifnull` / `ifnonnull`
- [x] 剩余 `java.io` / `java.util`：`Reader` / `Writer`、`Hashtable` / `Enumeration`
- [x] `String` 特殊路径：解释器内联 `String` 常量与拼接的快速路径，避免每次 `new`

### 1.5 LCDUI 最小集合 · P0

- [x] `MIDlet`：构造、`startApp` / `pauseApp` / `destroyApp`（抽象，由子类实现）、`notifyDestroyed`、`getAppProperty`
- [x] `Display`：`getDisplay(midlet)`、`setCurrent`、`getCurrent`、`getWidth` / `getHeight`
- [x] `Displayable` / `Canvas`：尺寸、`paint(Graphics)` 调度、`keyPressed` / `keyReleased`、`repaint`（指针/全屏语义后续补）
- [x] `Graphics`：`setColor` / `getColor` / `fillRect` / `drawRect` / `drawLine` / `drawString` / `clipRect` / `translate` / `setClip`（另有 `fillTriangle`）
- [x] `Command` + `CommandListener`：底部软键栏；单命令直接触发，多命令 F1 展开菜单、方向键选择；右软键优先 Exit 命令，否则 `destroyApp(true)`
- [x] `Image`：`createImage(byte[], int, int)` 与 `createImage(width, height)`；PNG baseline（颜色类型 0/2/3/4/6、8 位、非隔行），
      并作为超集支持 GIF87a/89a 与 JPEG 基线（《浴火银河》等真实资源），
      `Graphics.drawImage` 支持整数位移、裁剪与 alpha 混合；`getGraphics()` 离屏绘制
- [x] `Font`：`getDefaultFont()`、`getHeight()`、`stringWidth()`、`charWidth()`；字形由宿主 `TextPainter` 注入（Web 默认 GameHanFont）
- [x] 宿主：拖放 `.jar` / 点击选择 / `?jar=`、Canvas 渲染、键盘 → 键码、状态栏、错误信息（多个 MIDlet 暂取第一个）

**验收**：`hello-canvas` 能出帧（纯色背景 + 居中文字 + 按键换色），左软键退出；
`pnpm test` 含 JAR 解析、class 解析、`ldc`/算术/分支/调用/数组的语义用例；
`?jar=<站点内路径>` 能直接加载。截图写入 goldens 并逐像素比对（见测试基础设施）。

> 进度（2026-12-11）：**M1 完成**——三个真实 JAR 中有两个已能启动并渲染标题画面
> （240×320，纹理、标题、logo 均正确），第三个卡在空配置解析。1.4 剩余 `System.out`、
> 装箱类和 `Hashtable`；1.5 的 LCDUI / golden / 软键已验证。
> PNG 解码在三个真实 JAR 的 **500 个 PNG** 上全部通过；`pnpm test` 120 条。
> 下一步：M2 的线程调度、浮点与 benchmark（long 已按 ADR-0007 的 hi/lo 双槽实现）。


---

## 阶段 2：字节码与核心类库完整性（规模 XL）

目标：解释器语义与 CLDC 1.1 类库对齐，能跑不依赖 UI 的 Java 程序与逻辑密集的 MIDlet。

### 2.1 指令集完整 · P0

- [x] long 家族：`ldc2_w`、`lload`/`lstore`、算术、位运算、移位、`lcmp`、`l2i`/`i2l`、`lreturn`（ADR-0007）
- [x] 常用整数指令：`iand`/`ior`/`ixor`、`ishl`/`ishr`/`iushr`、`i2b`/`i2c`/`i2s`、`dup*` / `swap`
- [x] 原生方法抛 Java 异常：`JavaException` 携带异常对象，解释器查找异常表并跳转处理
- [x] float/double 家族：常量、load/store、算术、`fcmpl` / `fcmpg` / `dcmpl` / `dcmpg`、
      与 int/long 的转换、`freturn` / `dreturn`（ADR-0008）
- [ ] 剩余 CLDC 字节码：`pop2`、`tableswitch` 边界、`monitorenter` / `monitorexit`
- [ ] 整数语义：32 位回绕、除法截断与 `ArithmeticException`、移位掩码、`char` 16 位、数组越界 / 空指针 / 类型转换异常语义
- [x] `long` 用 hi/lo 双槽（ADR-0007）；`float` 单槽 + `Math.fround`，`double` 用 hi/lo 位模式（ADR-0008）
- [ ] 热点快速路径：`iload|istore` 小索引、`iinc`、`if_icmp*`、`getfield` 槽位缓存；避免每次分派都做字符串查找

### 2.2 异常与回溯 · P0

- [ ] `athrow`、`exception_table` 匹配、`finally` 语义（编译产物已内联）、异常跨方法展开
- [ ] `Throwable`：`getMessage` / `printStackTrace` / `getStackTrace`（栈帧快照）、`initCause` / `getCause`
- [ ] 未捕获异常：打印栈到宿主并让 MIDlet 退出，返回可读错误
- [ ] 常见异常全部有对应原生类（`NullPointerException` / `ArrayIndexOutOfBoundsException` / `ClassCastException` / `IllegalArgumentException` 等）

### 2.3 线程与同步 · P0

- [ ] `Thread`：`start` / `run` / `sleep` / `yield` / `join` / `isAlive` / `interrupt` / `currentThread` / `getName` / `setPriority`（忽略优先级）
- [ ] `synchronized` 方法/块：协作式监视器（owner + 等待队列），`monitorenter` / `monitorexit` 与原生方法互斥
- [ ] `Object.wait` / `notify` / `notifyAll` 的协作实现；`InterruptedException` 语义
- [x] 基础调度器：`Thread.start()` 的 `run()` 进入独立帧栈，`runSlice(budget)` 轮转执行；
      `new Thread(Runnable)` 会转去执行 `runnable.run()`
- [x] 系统事件线程：输入与 `callSerially` 统一入队，`dispatchEvents` 每拍分派（`paint` 由宿主渲染循环驱动）
- [x] 单帧预算：`runSlice` 按字节码预算挂起/让出，宿主每帧推进
- [x] 线程状态：`sleep` 定时唤醒、`isAlive`、`interrupt` 唤醒、`join` 等待目标结束
      （在 `runSlice` 内生效；宿主同步入口里的 join 仍是立即返回的占位）

### 2.4 核心类库完整 · P0

> 本节列的是**内容**，不是位置。阶段 0.5 之后 `java.lang` / `java.io` / `java.util`
> 都在 `packages/cldc`；LCDUI/RMS/media 在 `packages/midp`。
> 归位原则：CLDC 规范里的进 `cldc`，MIDP 规范里的进 `midp`，两者都不认识的内核机制进 `jvm`。

- [x] `String` 全量方法：`toCharArray` / `getChars` / `startsWith` / `endsWith` / `trim` / `toLowerCase` / `toUpperCase` / `compareTo` / `equalsIgnoreCase` / `replace(char, char)` / `intern` / 字节与字符数组构造；**没有 `split` / `replaceAll`**
- [x] `StringBuffer`：`append`（String/int/char/long/float/double/boolean/Object/char[] 及区间）、`insert`、`delete` / `deleteCharAt`、`reverse`、`setCharAt` / `setLength` / `capacity`；`StringBuilder` 不提供（CLDC 没有）
- [x] `java.io`：`Reader` / `Writer` / `InputStreamReader` / `OutputStreamWriter`（UTF-8），`ByteArrayOutputStream` / `DataOutputStream`；**CLDC 没有 `File` 与 `Buffered*`**
- [x] `java.io`：`DataInput` / `DataOutput` 接口（含 `DataInputStream.readLine` 与接口继承关系）
- [x] `java.util`：`Vector` / `Hashtable` / `Stack` / `Random` / `Enumeration` / `Date` / `Calendar` / `TimeZone`
- [x] `java.util` 不提供 `ArrayList` / `HashMap`（不是 CLDC API）
- [ ] `java.lang.ref`：`WeakReference` / `Reference`（先用 JS `WeakRef`，无则退化为强引用并记录）
- [x] 系统属性：`microedition.platform` / `microedition.profiles` / `microedition.configuration` / `microedition.locale` / `microedition.encoding` / `file.separator`

### 2.5 性能基线 · P1

- [x] `scripts/bench.mjs`：算术循环、方法调用、数组、字符串拼接、异常路径五类基准
- [x] 首次测量并写入 README：≈ 7.0×10⁶ 轮整数循环/秒（Node 24、单线程），已超过 5×10⁶ 目标

**验收**：`tests/java` 下的语义套件全部通过（每个用例是一个编译好的小类，覆盖指令、异常、线程、字符串、集合）；
benchmark 有数字且进 CI 记录；两个库仍无 DOM 引用。

---

## 阶段 3：LCDUI 完整与输入模型（规模 XL）

目标：MIDP 的高级 UI（Form/List/Alert）与低级 UI（Canvas/Graphics/Font）像素级可信。

### 3.1 显示模型与事件 · P0

- [ ] `Displayable` 栈：`setCurrent` 切换、`showNotify` / `hideNotify`、`sizeChanged`
- [ ] 重绘合并：`repaint` 合帧、`serviceRepaints` 阻塞到本次 paint 完成、`Display.callSerially`
- [x] `Canvas.getGameAction(int)` 与 `Canvas.UP` / `DOWN` / `LEFT` / `RIGHT` / `FIRE` / `GAME_A..D` / `KEY_NUM0..9` / `KEY_STAR` / `KEY_POUND` 常量（方向键与数字键映射）
- [ ] 输入分发：`keyRepeated`、`Command` 优先级与 `EXIT`/`BACK`/`OK`/`CANCEL`/`HELP`/`ITEM` 类型的完整规则
- [x] 基础 Screen：`TextBox` 文本编辑/最大长度、`Alert` 模态与 FIRE 关闭、`List` 条目增删与方向键选择（宿主直接渲染）
- [x] `Ticker` 挂载、`get/setString` 与顶部文本条渲染（滚动动画留待优化）
- [ ] `Alert` 超时与 `AlertType` 音效（M5 接音）

### 3.2 Screen 组件 · P1（首批目标全部 Canvas 自绘，可顺延）

- [x] 基础 `Form`：`append(String/Item/Image)`、`StringItem` / `ImageItem` / `Spacer` 渲染与上下滚动
- [ ] `Form` 完整布局：`Item` 首选尺寸、`LAYOUT_*` 指令（`LEFT`/`RIGHT`/`CENTER`/`TOP`/`BOTTOM`/`SHRINK`/`EXPAND`/`NEWLINE`/`2`）、换行与滚动
- [x] `TextField`：`ANY`/`EMAILADDR`/`NUMERIC`/`PHONENUMBER`/`URL`/`DECIMAL`、`PASSWORD`/`UNEDITABLE`、最大长度、输入回写
- [x] `ChoiceGroup`：`EXCLUSIVE` / `MULTIPLE` / `POPUP` 常量与 append/insert/delete/选中项/flags
- [x] `Gauge`：交互/非交互、value/maxValue 夹取、进度条渲染
- [x] `DateField`：DATE/TIME/DATE_TIME、get/setDate(Date)、格式化渲染
- [ ] `CustomItem`
- [ ] Items：
      `ChoiceGroup`（`EXCLUSIVE`/`MULTIPLE`/`POPUP`）、`DateField`、`Gauge`（交互式/非交互式）、`Spacer`、`CustomItem`
- [ ] `List`：`IMPLICIT` / `EXCLUSIVE` / `MULTIPLE`、选择回调、`Command` 规则
- [ ] `TextBox`：约束、最大长度、输入法屏蔽（只保留字符串语义）
- [ ] `ItemStateListener` / `ItemCommandListener`

### 3.3 Canvas 与图形精度 · P0

- [ ] `Graphics` 全量：`setStrokeStyle`（`SOLID` / `DOTTED`）、`drawArc` / `fillArc` / `fillTriangle`、`drawRegion`（7 种变换）、
      `drawRGB`、`drawImage(3 参 / 4 参)`、`drawChar` / `drawChars` / `drawSubstring`、`getClipX/Y/Width/Height`、`setFont`
- [ ] 变换与裁剪：`translate` 与 `clipRect` 的叠加语义、颜色 `0xRRGGBB`、PNG 透明图叠加时的 alpha 混合规则
- [ ] `Image` 完整：可变/不可变、`getGraphics`、`getRGB`、`createRGBImage`、PNG alpha 与调色板（MIDP 2.0 强制 PNG 透明）；
      `Image.createImage(String name)` 走 JAR 资源（`Class.getResourceAsStream`），首批目标全部依赖它
- [ ] `Canvas`：`hasPointerEvents` / `pointerPressed` / `pointerDragged` / `pointerReleased`、`setFullScreenMode`、`getGameAction`
- [ ] `Font`：`getFont(face, style, size)`、`FACE_SYSTEM/PROPORTIONAL/MONOSPACE`、`STYLE_BOLD/ITALIC/UNDERLINED`、
      `charWidth` / `charsWidth` / `substringWidth` / `getBaselinePosition`；宿主 `TextPainter` 字体（ADR-0005）

### 3.4 位图字体 · P0

- [ ] 字体资产：ASCII + 常用拉丁扩展，固定度量（不同 size 一套位图），全部进 `packages/midp/assets/fonts`（无 DOM 解码）
- [ ] 文字渲染：抗锯齿关闭、`UNDERLINED` 与 baseline 语义、中文字形按需后补（先记录差异）

**验收**：
`lcd-acid`（图形/裁剪/变换/颜色/alpha）、`image-acid`（PNG 透明与调色板）、`text-acid`（字体度量与基线）、
`input-acid`（键事件序列断言）四个 P0 套件全部通过（`form-acid` 随 3.2 顺延）；
像素类用例与参考实现 goldens 逐像素比对，差异为 0 或写入 COMPATIBILITY；
语义单测覆盖 `Graphics` 的裁剪/变换矩阵与 `Item` 布局规则。

---

## 阶段 4：Game API、资源与套件（规模 L）

目标：能跑真正的动作游戏骨架——Sprite 动画、Tile 地图、碰撞、资源加载、稳定帧率。

### 4.1 `javax.microedition.lcdui.game` · P0

- [x] `GameCanvas`：`getKeyStates` 位掩码、`getGraphics` 离屏绘制、`flushGraphics` 拷贝上屏、`(Z)V` 构造器、`*_PRESSED` 常量
- [x] `LayerManager`：append/insert/remove、getLayerAt、setViewWindow/getView*，按层顺序绘制
- [x] `Sprite`：帧序列、`setFrame` / `nextFrame` / `prevFrame`、`defineReferencePixel` / `setRefPixelPosition`、`setTransform` 常量、`setVisible`
- [x] `Sprite` 碰撞：`collidesWith(Sprite|TiledLayer|Image, boolean)`（包围盒）
- [x] `TiledLayer`：单元格读写、fillCells、动画 tile id、setCell/getCell、按 tileset 绘制
- [x] `Layer` 基础：位置、`move`、可见性、宽高（`paint` 状态隔离）
- [x] `Graphics.drawRegion`（8 变换）与 `drawRGB`；`LayerManager.paint` 按 viewWindow 裁剪

### 4.2 资源与套件 · P0

- [ ] `Class.getResourceAsStream` 全路径与相对路径（M3 已先支持图片资源，这里补任意二进制 `.sce`/`.map`/`.bin`）
- [ ] 资源清单：PNG / 原始二进制；`Image.createImage("/res/x.png")` 走同一加载器
- [ ] 多 MIDlet 选择与套件属性（`MIDlet-Name` / `Vendor` / `Version` / `Icon` / `Description`）
- [ ] 图标（`Image`）在宿主选择列表里显示

### 4.3 时序与帧率 · P0

- [ ] 虚拟时钟：`System.currentTimeMillis` 单调、`Thread.sleep` 精度（±2 ms 目标）、`Timer` 不提供（非 CLDC API，用 `Thread` 主循环）
- [ ] 帧循环：`rAF` 驱动 VM tick，固定预算；游戏主循环 `while (true) { draw(); sleep(33); }` 在 30 FPS 下稳定
- [ ] 暂停/恢复：页面隐藏时挂起，恢复时补时钟，不追帧

### 4.4 设备档案 · P0

- [x] 设备档案（DeviceProfile）：名称、屏幕尺寸、`microedition.platform`、键码表、软键码、字体集（写入系统属性；宿主虚拟键位与字号选择跟随档案，实体键盘/字号仍可手动覆盖）
- [x] 首档 **SonyEricsson S700**（240×320，`microedition.platform` = `SonyEricssonS700`），
      当前设备档案收敛为 S700 / Nokia 6600 两档（ADR-0026 / ADR-0054）
- [x] 低层屏幕尺寸保留 128×160、176×208、176×220、208×208、240×320（最大 240×320，仅竖屏；ADR-0025），
      面向用户的分辨率由设备档案决定，不再单独切换/持久化（ADR-0026）
- [x] 宿主 UI：设备档案选择（浏览器设置面板 + `?device=`，持久化）、缩放档位与等比铺满

**验收**：自写 `mini-game`（Sprite 动画 + TiledLayer 地图 + 碰撞 + 按键移动）稳定 30 FPS；
`game-acid` 通过（帧序列、变换、碰撞、viewWindow 截图比对）；资源加载用例覆盖 `getResourceAsStream`；
帧耗时统计进 CI 日志（预算 ≤ 16.7 ms/帧，目标 ≤ 8 ms）。

---

## 阶段 5：音频与持久化（规模 M）

目标：声音能听、进度能存，刷新页面不丢。

### 5.1 RMS · P0

- [x] `RecordStore` 全 API：`open` / `close` / `addRecord` / `getRecord` / `setRecord` / `deleteRecord` / `getNumRecords` /
      `getSize` / `getSizeAvailable` / `getLastModified` / `listRecordStores` / `deleteRecordStore` / `RecordListener`
- [x] `RecordEnumeration`：numRecords / nextRecord / nextRecordId / hasNextRecord / reset / destroy / rebuild
- [x] `RecordFilter` / `RecordComparator` 回调过滤与排序；`keepUpdated` 自动刷新与 `rebuild` 重新计算
- [x] 语义：record id 从 1 起、不复用；`InvalidRecordIDException` / `RecordStoreFullException`（1MB 容量上限）/
      `RecordStoreNotFoundException` / `RecordStoreNotOpenException`（关闭后操作校验）
- [x] 宿主适配器：内存 / `localStorage`；写后同步落盘（防抖 + IndexedDB 留待优化）
- [x] 存储快照格式（`version` + 记录表），跨版本可迁移

### 5.2 音频 · P0

- [x] `ToneControl.setSequence`：TTL 解码（VERSION/TEMPO/RESOLUTION/BLOCK/PLAY_BLOCK/REPEAT/SET_VOLUME/SILENCE），Web Audio 方波合成
- [x] `WAV`：8/16-bit PCM、单/双声道解码为 Float32；`Manager.createPlayer(InputStream, "audio/x-wav")`
- [x] `Player` 状态机：`UNREALIZED` / `REALIZED` / `PREFETCHED` / `STARTED`；`realize` / `prefetch` / `start` / `stop` / `deallocate` / `close`
- [x] `VolumeControl.setLevel` / `getLevel`（0..100，共享 Player 音量）；宿主用 Web Audio 输出，核心只产 PCM（ADR-0010）
- [x] `PlayerListener` 回调走事件队列，不重入（`STARTED` / `STOPPED` / `END_OF_MEDIA` /
      `VOLUME_CHANGED` / `ERROR` / `CLOSED`；`eventData` 按规范传递）

### 5.3 MIDI · P1

> 首批三个目标各带 16–21 个 `audio/*.mid`（SMF type 1，4–7 轨，division 480），没有 MIDI 就等于全程静音，
> 因此从 P2 升到 P1：不阻塞 M5 验收，但 M6 前必须有。

- [x] SP-MIDI 解析（SMF 0/1，program change 音色选择、通道音量、tempo 变化、SP-MIDI MIP SysEx 跳过、RIFF RMID 封装）
- [x] 最小合成器（振荡器近似，按 GM program 族选择音色），差异记录；编码格式 MP3/AAC/Ogg 等经宿主 `decodeAudioData` 播放

**验收**：`rms-acid`（40+ 条记录语义断言）、`tone-acid`（音序 → 事件序列）、`wav-acid`（WAV 头解析与采样流）；
刷新页面后 RecordStore 数据完整；Player 状态机单测覆盖非法状态迁移；
首批目标至少一个能循环播放 BGM（MIDI，近似音色即可）。

> 状态：✅ 已完成（2026-12-16）。RMS 监听器/过滤/排序/容量与关闭语义、
> PlayerListener 事件队列（含 END_OF_MEDIA）、SP-MIDI 解析与 program 近似音色均已补齐并有单测覆盖。

---

## 阶段 6：真实游戏兼容与设备档案（规模 L）

目标：拿真实的免费 JAR 跑，能进菜单、能开局、不崩。

- [x] 兼容性矩阵：自编译 demo + 5 个公开免费 JAR（FlappyPlane、Shooter、SudokuJ2ME、MaxFPS、HelloME），记录「能进菜单 / 能玩 / 卡在哪」与根因
- [x] 首批冒烟目标：三款《彩虹城堡》（`.tmp/roms`）卡点已记录（RMS 预置存档 / 初始化循环）；3 个免费 JAR 已能进主菜单并完成一次操作
- [x] 厂商扩展垫片（每个单独开关，默认按档案启用）：
      `com.nokia.mid.ui`（`FullCanvas` / `DirectGraphics` / `DirectUtils` / `UI`）、
      `com.nokia.mid.sound`、`com.siemens.mp.*` 与 Motorola 的常见类按遇到再补
- [x] `microedition.platform` 变体：`Nokia...` / `SonyEricsson...` / `Samsung...`，与屏幕尺寸、键码联动
- [x] 设备档案与分辨率：低层支持五套竖屏尺寸（最大 240×320，ADR-0019 / ADR-0020 / ADR-0025）；当前档案收敛为三档且分辨率由档案决定（ADR-0026），Shell、应用区、任务会话、直接运行模式与设置统一同步
- [x] 键位映射：数字键盘、方向、左右软键、`*` `#`、`C` / `Back`；键盘 + 触屏虚拟键盘；长按重复
- [x] 性能与稳定性：调用开销、常量池缓存、对象分配压力、长时间运行（≥30 分钟）内存曲线、崩溃兜底（异常不白屏，显示原因并保留日志）
- [x] `COMPATIBILITY.md`：支持矩阵 + 已知偏差 + 自测清单

**验收**：至少 3 个真实免费 JAR 能进主菜单并完成一次操作；没有未捕获异常；帧率达标；
已知偏差全部登记；`pnpm test` 覆盖「加载真实 JAR 的冒烟测试」（fixture 不进仓库时可跳过）。

---

## 阶段 7：工程化与发布（规模 M）

- [x] GitHub Pages 自动部署：`.github/workflows/deploy.yml`（`build:pages`，base 为仓库名）
- [x] 内置演示 JAR（`pnpm build:demo` 用 TS class 生成器产出，无商业内容）+ `?jar=` 参数
- [x] 游戏库：IndexedDB 多游戏、导入/导出、删除、最近游玩（按 lastPlayed 排序）
- [x] 播放控制：暂停/继续、重置、FPS 面板、0.5×/1×/1.25×/1.5×/2× 缩放、PNG 截图
- [x] 无障碍与移动端：触屏方向键/FIRE/软键、横屏并排布局、`touch-action: none` 与 `pointer` 事件
- [x] 文档完备：README（架构/快速开始/设计要点/截图）、CONTEXT、COMPATIBILITY、CHANGELOG、ADR 索引（`docs/adr/README.md`）
- [x] 包体预算：六包 + 宿主 JS/CSS gzip **约 110 KB**（≤ 800 KB，`apps/web/dist` 实测：
      `index.js` 352.72 KB / gzip 103.25 KB + CSS 4.79 KB + 宿主小模块 1.99 KB）

**验收**：Pages 可玩演示；CI 全绿；新克隆仓库 `pnpm install && pnpm test` 一次通过；
从 README 能独立走通「拖入 JAR → 选 MIDlet → 游戏可操作」。

---

## 阶段 8：MMAPI 补全（JSR-135）· 规模 L · 已完成

> [ADR-0014](docs/adr/0014-extend-scope-optional-packages.md)。MMAPI 不是可选包——
> MIDP 2.0 要求一个子集。目标是「95% 的 2D 游戏声音完整可控」。
> 当前状态：播放器状态机、事件队列、主要控制器、多格式音频、
> `resource://`/`file://`/`capture://` 定位器、协议/类型查询、`VideoControl` 直接视频帧覆盖显示、
> 视频播放生命周期/跳转回调与 `RecordControl` 录制写入均已实现（ADR-0024 / ADR-0029）。

### 8.1 Player 状态机严格化 · P0

- [x] 状态迁移 `UNREALIZED → REALIZED → PREFETCHED → STARTED → CLOSED`；
      `start()` 按规范允许隐式 `realize + prefetch`，`CLOSED` 后的
      `realize` / `prefetch` / `start` / `stop` / `deallocate` 抛 `IllegalStateException`；
- [x] `getState()` 返回 `Player` 常量值，与规范一致；
- [x] `setLoopCount`、`getMediaTime`/`setMediaTime`（关闭后抛 `IllegalStateException`，
      负值跳到结尾，并通知宿主 `videoSeek`）、`getDuration`
      （PCM / MIDI / SP-MIDI / TTL 可离线算时长，视频可经 `MediaBackend.videoDurationMs`
      提供时长，编码格式未知时回 `TIME_UNKNOWN = -1`）。

**验收**：关闭态非法操作与隐式起播已有单测覆盖（`packages/midp/test/media.test.ts`）。

### 8.2 PlayerListener 事件 · P0

- [x] `STARTED` / `STOPPED` / `END_OF_MEDIA` / `VOLUME_CHANGED` / `ERROR` / `CLOSED`；
      `DEVICE_AVAILABLE` / `DEVICE_UNAVAILABLE` / `DURATION_UPDATED` 常量已定义，设备/时长事件尚未触发；
- [x] 标准签名 `playerUpdate(Player, String, Object)`；回调走 `DisplayHost.dispatchEvents`
      事件队列并通过 `invokeNested` 进入 Java 层，不在原生方法中同步重入；
- [x] `VOLUME_CHANGED` 的 `eventData` 传递新音量 `Integer`；
      `END_OF_MEDIA` 按实际播放时长触发；`setLoopCount` 有限/无限循环每次到结尾
      都发 `END_OF_MEDIA`，回到开头补发 `STARTED`，有限循环完成才回到 `PREFETCHED`。

**验收**：播放到结尾触发一次 `END_OF_MEDIA`；`stop()` 触发 `STOPPED`；单测已覆盖。

### 8.3 控制器 · P1

- [x] `MIDIControl`（`setProgram` / `setChannelVolume` / `shortMidiEvent` 等）、
      `PitchControl`、`TempoControl`、`RateControl`；
- [x] `VideoControl`（含 `GUIControl` 显示模式/位置/尺寸/截图与 `USE_DIRECT_VIDEO` 宿主帧覆盖显示）、`RecordControl`（录制流/位置/大小限制/提交写入）。

**验收**：`getControl("MIDIControl")` 返回非 null 且方法可调用（已通过）。

### 8.4 格式与数据源 · P1

- [x] `audio/x-tone-seq`、`audio/midi`、`audio/sp-midi`、`audio/x-wav` / `audio/wav`
      （8/16/24/32-bit PCM、32/64-bit float、G.711 A-law/μ-law、IMA ADPCM、WAVE_FORMAT_EXTENSIBLE）；
- [x] `audio/mpeg` / `audio/aac` / `audio/mp4` / `audio/ogg` / `audio/flac` / `audio/amr` 等
      交给宿主 `decodeAudioData` 解码；宿主不支持时记录诊断并静默降级；
- [x] `Manager.playTone`、`getSupportedContentTypes`、`getSupportedProtocols`（按协议/类型过滤，含 `capture`）；
- [x] `Manager.createPlayer(String locator)`：`resource://`（JAR 内资源）、`file://`（共享虚拟盘）、`device://tone`、`capture://video`（宿主 `captureContentType` 解析）；缺失/不支持资源抛 `IOException`。

**验收**：TTL / WAV / MIDI / SP-MIDI 与 MP3 已有单测覆盖；`resource://` 取 JAR 内资源与 `file://` 共享虚拟盘已有单测覆盖，视频/录制/采集支持 PAL `MediaBackend` 注入（ADR-0024 / ADR-0029）。

---

## 阶段 9：Nokia UI 补全 · 规模 M · 已完成

> [ADR-0014](docs/adr/0014-extend-scope-optional-packages.md)。国产游戏命中率最高的垫片，
> 纯 JS 实现，无新子系统。

### 9.1 `DirectGraphics` 像素运算 · P0

- [x] `drawImage`（基础与旋转 transform）、`setARGBColor` / `getAlphaComponent` / `getNativePixelFormat`；
- [x] `drawPixels`（含 `TYPE_BYTE_*`、`TYPE_USHORT_*`、`TYPE_INT_*` 格式与 90/180/270 旋转/翻转）、
      `getPixels` 回读、`drawPolygon` / `fillPolygon` / `drawTriangle` / `fillTriangle`、
      `setPixel` / `getPixel`、`blend`（`BLEND_SRC_OVER` / `BLEND_SRC`）。

**验收**：`packages/midp/test/vendor.test.ts` 逐像素断言 `setARGBColor` + `drawPixels` 的 alpha 混合、
多边形/三角形与 `getPixels` 回读。

### 9.2 `FullCanvas` 与 `DirectUtils` · P0

- [x] `DirectUtils.createImage(byte[], int, int)` / `createImage(int, int, int)`、`getDirectGraphics(Graphics)`；
- [x] `FullCanvas`：自动请求全屏（应用区回到整屏），切回普通界面时恢复。

**验收**：`Display.setCurrent(FullCanvas)` 触发全屏回调并恢复；`vendor.test.ts` 覆盖。

### 9.3 `DeviceControl` 与 `Sound` · P1

- [x] `com.nokia.mid.sound.Sound`：`FORMAT_TONE` / `FORMAT_WAV`、`play`/`stop`/`release`/循环/增益/状态；
- [x] `DeviceControl`：`setLights` / `flashLights` / `startVibra` / `stopVibra` / `getBatteryLevel`
      → 映射到 PAL `DeviceSink`，宿主不支持时降级为 no-op / 默认电量 100；
- [x] `SoftkeyCodes` 与 `FullCanvas.KEY_*` 常量；`UI` 软键标签可读写。

**验收**：`vendor.test.ts` 覆盖设备 sink 调用、无 sink 降级与软键标签。

---

## 阶段 10：M3G（JSR-184）· 规模 XL · 三档已完成，M3D 独立模块已接入

> [ADR-0014](docs/adr/0014-extend-scope-optional-packages.md)、
> [ADR-0017](docs/adr/0017-m3g-renderer.md)。唯一需要新渲染子系统的项。
> **技术选型：软件光栅器为基准实现，WebGL 作为可选 `M3gRenderBackend` 由浏览器宿主实现并注入（ADR-0031）**
> （Node 无 WebGL，只做 GL 会破坏「浏览器与 Node 都能跑」）。
>
> API 目标为 JSR-184（M3G 1.1，`javax.microedition.m3g.*` 的 30 个类）。
> M3G 2.0（JSR-297）的增补类不在本阶段范围内。M3D（`com.mascotcapsule.micro3d.v3.*`）
> 是另一条厂商 API 路线，复用 LCDUI/共享 3D 基础接入独立模块，不计入 M3G 验收。

### 10.1 M3G-1 优雅失败 · P1（优先做，成本低）

- [x] 类形状齐全：`Graphics3D`/`World`/`Camera`/`Light`/`Mesh`/`Group`/`Transform`/
      `VertexBuffer`/`IndexBuffer`/`Appearance`/`Texture2D`/`Image2D`/`Loader`；
- [x] 方法调用抛可读的 `UnsupportedOperationException`，并记录诊断（兜底保留，已实现方法不再落入桩）。

**验收**：依赖 M3G 的样本给出明确「不支持 M3G」提示，不是白屏或崩溃。

> 状态：✅ 已完成（2026-12-15）。`packages/midp/src/m3g/` 注册 JSR-184 M3G 1.1 全部
> 30 个类、构造器、方法描述符与静态常量；`packages/midp/test/m3g.test.ts` 覆盖类形状、
> 常量、未捕获异常提示与 Java 字节码 catch 降级。

### 10.2 M3G-2 软件光栅器子集 · P2

- [x] 变换管线（模型 → 视 → 投影）、透视相机、z-buffer、近平面裁剪；
- [x] 静态 `Mesh`（无蒙皮）、`Appearance` 单纹理 + 基本材质、`Loader` 解析 `.m3g` 静态场景；
- [x] `Graphics3D.render(World)` / `render(Node, Transform)` / `bindTarget` / `releaseTarget` / `clear`。

**验收**：能加载 `.m3g` 并渲染静态场景；240×320 下不低于 **20 FPS**（`pnpm bench:m3g` 记录）。

> 状态：✅ 已完成（2026-12-16）。静态场景 golden 由 `scripts/m3g-golden.mjs` 生成并由
> `packages/midp/test/m3g-golden.test.ts` 逐像素比对；`pnpm bench:m3g` 门禁（1152 三角形、
> 240×320）本机实测 **66.0 FPS**（Node v24.24.0，≥ 20 FPS）。

### 10.3 M3G-3 动画与光照 · P3

- [x] `KeyframeSequence` 关键帧插值、`SkinnedMesh` 骨骼蒙皮、`MorphingMesh`、`Sprite3D`；
- [x] 平行光 / 环境光 / 点光 / 聚光、材质光照、雾、alpha 混合与纹理参数；
- [x] `Object3D.animate` / `find` / `getReferences`、`Group.pick` / `RayIntersection`、
      `Node.align`、`Object3D.duplicate`。

**验收**：使用 **《狂野飙车3-街头规则》** 与 **《狂野飙车4-亡命都市》** 两款真实 M3G 样本作为端到端测试用例，
均可加载、渲染并从菜单进入游戏画面（不只是能渲染一帧）。

> 状态：✅ 已完成（2026-12-16）。动画/光照/蒙皮/精灵/拾取有确定性单测
> （`m3g-animation` / `m3g-lighting` / `m3g-mesh` / `m3g-sprite` / `m3g-picking` 等）；
> 两款真实样本纳入 `tests/e2e/suites/rom/samples.mjs`，当前 15/15 通过。
> 已知近似：SPLINE 用 Catmull-Rom，SQUAD 暂以 SLERP 近似（见 ADR-0017）。

> **M3D（Mascot Capsule Micro3D v3）独立验收线**：不与 M3G 混用。
> 已以独立模块 `packages/midp/src/m3d/` 接入（定点数数学、布局、纹理与绘制入口）；
> **《浴火银河.jar》**（`com.mascotcapsule.micro3d.v3.*`）已纳入 `tests/e2e/suites/rom/samples.mjs` 并通过；
> 已补 `packages/midp/test/m3d.test.ts` 覆盖数学/布局/纹理/绘制；并已实现 MBAC 模型 /
> MTRA 动作表解析（骨骼链与关键帧插值）、Figure 软件光栅化与 drawCommandList 命令列表图元渲染，
> 支持光照/卡通着色、材质 colorkey/blend、sphere map 近似、`COMMAND_CLIP` 裁剪、
> 线段与点精灵；真实资源的未公开/加密字段仍安全降级（ADR-0029）。

---

## 阶段 11：Symbian OS 外壳 · 规模 L · S0–S6 已完成

> [ADR-0015](docs/adr/0015-symbian-shell-and-ams.md)；
> 渲染边界见 [ADR-0028](docs/adr/0028-zrender-symbian-ui.md)；
> 详细方案见 [symbian-os-plan.md](docs/symbian-os-plan.md)。
> 目标：把「拖入 JAR 就直接全屏跑一个 MIDlet」改成「拖入 JAR 会**安装**进一个 S60 系统，
> 出现在菜单里，点图标才启动；退出回菜单」。
>
> 归属：OS 状态机/快照/布局在 `packages/symbian`（DOM-free）；zrender DOM 渲染在
> `packages/symbian-ui`；`apps/web` 负责挂载 canvas、驱动 rAF 与 I/O。

| 步 | 内容 | 状态 |
|---|---|---|
| S0 | 包与系统存储：`OsStorage` 接口、IndexedDB/内存两种实现、旧库迁移、uid | ✅ |
| S1 | 安装链路：解析清单、uid 去重、图标、版本升降级判定 | ✅ |
| S2 | 屏幕合成与 S60 界面：待机、九宫格主菜单、状态栏、软键栏、主题 | ✅ |
| S3 | 接入运行时：`RuntimeSession`、240×272 应用区、应用帧合成、全屏切换 | ✅ |
| S4 | 安装 UI：确认 → 开始 → 流式下载进度 → 安装中 → 完成/失败；商店条目图标 | ✅ |
| S5 | 多应用与生命周期：切后台 `pauseApp`、任务列表、LRU 内存上限（默认 4，可配置） | ✅ |
| S6 | 卸载 / 升级 / 每应用存档隔离 + 设置页（列表/宫格布局持久化） | ✅ |

**后续（暂缓，ADR-0028）**：

- [ ] **MIDlet 触屏**：实现 MIDP 2.0 `Canvas`/`GameCanvas` 的
  `pointerPressed` / `pointerDragged` / `pointerReleased` 与
  `hasPointerEvents` / `hasPointerMotionEvents`，以及 `List` / `Form` / `TextBox` /
  `Alert` 的单击命中（坐标映射、事件队列与 LCDUI 控件布局）。本次重构只实现
  Symbian OS 界面的 zrender 点击；MIDlet 应用区域点击忽略、MIDP 指针能力保持现状。

**关键实现约束**（后续阶段要遵守）：

- `DisplayHost.setSize` 换缓冲后必须重置 `graphicsHandle`，否则 Java 侧 `Graphics`
  仍指向旧 surface，表现为「尺寸变了但画面不更新」；
- 全屏尺寸策略（320 vs 272）留在平台层，`DisplayHost` 只转发 `onFullScreenChange` 意图；
- 按键归属：应用视图下左右软键（-6/-7）透传给 MIDlet（有 Command 时走 Command 语义）；
  挂断键是独立 OS 动作，调用 `pauseApp()` 并回菜单、任务保留后台，真正退出走
  `closeApp()` 或 `notifyDestroyed()`；
- 后台任务保留内存状态与独立音频，不执行 `runSlice`；切回前台 `startApp` 并恢复音频。

**验收**：浏览器实测「待机 → 菜单 → 安装（含图标/下载进度）→ 启动 → 应用区合成 →
挂断切后台 → 多任务切换」全链路，控制台零错误（`tests/e2e/suites/no-rom/os-shell.mjs`）。

---

## 阶段 12：可选包与厂商 API 路线图 · 基础能力已接入

> 按命中率与实现成本排序；每项都有独立可验证的验收物，不注册空类冒充支持。
> ADR 见 [ADR-0014](docs/adr/0014-extend-scope-optional-packages.md)。
> 状态：JSR-120/205 本地回环 WMA 与 PAL `MessagingGateway`、Sprint/Samsung 最小 API、
> JSR-75 FileConnection 虚拟盘宿主持久化（ADR-0021）、PIM 联系人/事件/待办字段、vCard/vCalendar 与
> `PimStorage` 宿主持久化（ADR-0022/0023/0027）、JSR-82 无无线电降级与 PAL `BluetoothBackend`、
> JSR-256 无硬件降级与 PAL `SensorProvider`、MMAPI Video/Record 的 PAL `MediaBackend`
> 窗口与 `capture://` 采集、WMA `sms://`/`mms://`/`cbs://` 地址端口路由与 MultipartMessage
> 透传、虚拟盘目录元数据均已实现（ADR-0024）；Web 宿主默认映射浏览器传感器、摄像头采集与已授权 Web Bluetooth 设备。

### 12.1 WMA 1.0（JSR-120，Wireless Messaging API）· 规模 M · 基础实现完成

- **目标**：让依赖短信收发的 MIDlet 能通过 `javax.microedition.io.Connector` 打开
  `sms://` 连接、创建 `MessageConnection`、收发 `TextMessage` / `BinaryMessage`（以及按需 `MultipartMessage`）。
- **范围**：
  - `javax.wireless.messaging.MessageConnection`、`Message`、`TextMessage`、`BinaryMessage`；
  - `Connector.open("sms://...")` 的协议分派与 URI/端口解析；
  - `MessageListener` 回调走事件队列，不重入解释器；
  - 权限/网络边界：不访问真实运营商网络，默认走可注入的 PAL `MessagingGateway`
    （浏览器/Node 均可注入假实现；未配置时发送失败或投递到本地回环收件箱）。
- **状态**：✅ 实现完成（`packages/midp/src/WirelessMessaging.ts`）：`sms://`/`mms://`/`cbs://` 连接与地址/端口/通配路由、
  文本/二进制/多部分消息、MMS 仅 multipart、CBS 只接收、编码感知分片、`MessageListener` 事件队列、
  本地回环队列与 PAL `MessagingGateway`（含 protocol/port）注入（ADR-0024）；单测 `wma.test.ts` / `jsr75.test.ts` / `host-services.test.ts` 覆盖。
- **验收**：
  - 单测覆盖 URI 解析、文本/二进制消息往返、分片、`MessageListener` 回调顺序；
  - 至少一个发送/接收短信的 MIDlet 样本能在 Node 与浏览器宿主中跑通本地回环；
  - `microedition.wireless.messaging.sms` 等系统属性与 `Connector` 支持列表一致。

### 12.2 Sprint 1.0（Sprint PCS Media API）· 规模 S · 基础实现完成

- **目标**：补齐 Sprint 老机型常用的 `com.sprintpcs.media` 媒体接口，
  让调用其 `Player` / `Clip` 的 MIDlet 不再因缺类退出。
- **范围**：
  - `com.sprintpcs.media.Player`、`Clip`（构造、播放/停止、音量、循环、状态查询）；
  - 复用现有 MIDI / WAV / TTL 解码与 `AudioSink`，不新造音频后端；
  - 缺失能力（如未知格式）返回可读错误并写诊断，不抛未捕获异常。
- **状态**：✅ 基础实现完成（`packages/midp/src/LegacyVendor.ts`）：`Clip`/`Player` 复用 WAV/MIDI 解码与 PAL 音频。
- **验收**：
  - 类形状与 API 描述符测试齐全；
  - 构造一个最小 Sprint MIDlet 样本，确认 `Clip`/`Player` 播放会触达 PAL 音频调用且不打断宿主声道。

### 12.3 Samsung API 1.0 · 规模 S · 基础实现完成

- **目标**：补齐 Samsung 功能机常见的 `com.samsung.util.*` 厂商 API：
  `AudioClip`、`Vibration`、`LCDLight`、`SMS`、`SM`。
- **范围**：
  - `AudioClip`（TONE/MMF/WAV 等格式，复用现有音频解码与 `AudioSink`）；
  - `Vibration`、`LCDLight` 映射到 PAL 可选能力（浏览器无振动/背光时静默降级并记录诊断）；
  - `SMS` / `SM` 复用 WMA 的消息网关抽象，避免第二套消息系统；
  - 按设备档案或配置开关启用，不影响标准 MIDP 类加载。
- **状态**：✅ 基础实现完成（`packages/midp/src/LegacyVendor.ts`）：`AudioClip`、`Vibration`、`LCDLight`、
  `SM`/`SMS`；`SMS.isSupported()` 为 false、`send` 抛 IOException。
- **验收**：
  - 每个类的构造器、方法描述符与常量都有形状测试；
  - 提供最小样本验证 `AudioClip` 播放、振动/背光灯降级路径与无异常退出；
  - 在 COMPATIBILITY 中登记 Samsung API 1.0 已支持方法与已知偏差。

---

## 可选扩展（v2+，不进 v1 验收）

| 方向 | 内容 | 前置 |
|---|---|---|
| 网络 | 阶段 0–3 已实现：GCF 接口形状、JVM 原生异步等待/恢复（ADR-0047）、PAL `NetworkBackend` 与 MIDP HTTP/HTTPS 状态机（ADR-0048）、浏览器适配器/代理、按套件授权与管理、资源限制与清理（ADR-0049）；TCP/UDP 类网游（`socket://`/`ssl://`/`datagram://`）不在支持范围（ADR-0052，改用 PC 端模拟器）；待推进流式传输、其余 HTTP 类 GCF 能力、`HttpsConnection.getSecurityInfo` 证书信息与本地 HTTP 人工验收 | M6 |
| 存档快照 | JVM 对象图序列化（暂停/恢复），替代 RMS-only | M5 |
| 性能 | 热路径 AOT 到 Wasm，或字节码 → 闭包编译（不用 eval） | M2 基准不达标时 |
| 文件 | JSR-75 FileConnection 映射到宿主虚拟盘（已实现：PAL `FileStorage` + 浏览器 localStorage 适配器，见 ADR-0021） | M6 |
| 多机型 | 设备档案切换 UI、按游戏记忆机型 | M4 |

---

## 里程碑总览

| 里程碑 | 内容 | 规模 | 关键验收物 | 状态 |
|---|---|---|---|---|
| M0 | 工程骨架 | S | typecheck/test/build 绿；核心可实例化 | ✅ 完成 |
| M1 | MVP：JAR → 第一帧 | L | 真实 JAR 标题画面 + `hello-canvas` 键事件 | ✅ |
| M2 | 字节码与核心类库 | XL | 语义套件 + benchmark 数字 | ✅ |
| M3 | LCDUI 与输入 | XL | lcd/image/text/input 四个 P0 套件通过（form-acid 顺延） | ✅ |
| M4 | Game API / 资源 / 套件 | L | `mini-game` 30 FPS | ✅ |
| M5 | 音频与 RMS | M | `rms-acid` / `tone-acid` / 刷新恢复 | ✅ |
| M6 | 真实游戏兼容 | L | 3 个免费 JAR 可玩 + 彩虹城堡卡点登记 | ✅ |
| M7 | 工程化与发布 | M | Pages 演示 + 文档完备 | ✅ |
| M-OS | Symbian OS 外壳 | L | 安装 UI/图标、多任务、卸载/设置、挂断切后台（S0–S6 完成） | ✅ 完成 |
| M8 | MMAPI 补全（JSR-135） | L | 事件队列 + 控制器 + 多格式音频 + 资源/文件定位器 + Video/Record 形状 | ✅ 完成 |
| M9 | Nokia UI 补全 | M | DirectGraphics 像素运算/多边形/alpha、FullCanvas 自动全屏、DeviceControl、SoftkeyCodes | ✅ 完成 |
| M10-1 | M3G 优雅失败 | S | 依赖 3D 的样本给出明确提示 | ✅ 完成 |
| M10-2 | M3G 静态场景 | XL | 静态场景 golden + `pnpm bench:m3g` ≥ 20 FPS（实测 66.0 FPS） | ✅ 完成 |
| M10-3 | M3G 动画与光照 | XL | 动画/光照/蒙皮单测 + 《狂野飙车3/4》真实样本 e2e | ✅ 完成 |
| M-3D | Mascot Capsule Micro3D v3 | L | 《浴火银河》e2e；MBAC/MTRA 动画骨骼、光照/材质/裁剪/线段/点精灵已实现，未公开/加密字段降级 | ✅ 完成 |

**关键路径**：M1 → M2 → M3 串行（M3 依赖 M2 的类库与线程）；M4 与 M5 可在 M3 后半段并行；
M6 依赖真实 JAR 反馈，最后做；M7 收尾。

**OS 外壳（M-OS）**：独立于 M1–M7，S0–S6 分步实施，不阻塞主线；
它复用 `j2me` 的平台装配能力，因此必须排在阶段 0.5（包拆分）之后。

**v1.1 扩展（M8–M10，不阻塞 v1）**：M10 三档与 M3D 已接入（MBAC/MTRA、骨骼动画、
光照/卡通/材质混合、裁剪、线段/点精灵与软件光栅化）；M8 定位器、协议查询与 Video/Record
已完成并支持 PAL `MediaBackend`（源尺寸/截图/生命周期/跳转/采集/录制写入）；
M9 的 DirectGraphics 像素运算、FullCanvas 自动全屏与 DeviceControl/SoftkeyCodes 均已完成。

---

## 后续规划：调试信息展示（参考 KEmulator，暂不实现）

> 状态：仅规划，未排期；**不在当前会话实现**。先落地可复制的运行错误弹窗，
> 更完整的调试界面留待后续单独 ADR 与评审后实施。

目标：借鉴 KEmulator 桌面版把运行状态、日志和排查信息集中呈现的思路，在 Web 宿主提供
**移动端可用、默认零开销、可按需开启**的调试信息面板；核心包仍保持 DOM-free。

- [ ] **入口与响应式面板**：桌面顶部工具栏/快捷键与移动端可收纳抽屉或悬浮按钮共用一套调试面板；
      支持 `?debug=1` 强制开启；移动端不遮挡游戏画面，可一键展开/收起，触控目标 ≥ 44px；
      仅调试信息面板的 UI 与状态放在 `apps/web`，不进入 `jvm`/`cldc`/`midp`/`symbian` 核心接口。
- [ ] **日志与诊断流**：复用 `diagnostics` 环形缓冲，提供按级别（info/warn/error）与分类
      （jvm/midp/lcdui/resource/m3g/m3d 等）过滤、暂停自动滚动、清空、复制/导出；
      错误弹窗增加「查看调试信息」跳转并保留当前错误上下文。
- [ ] **设备与系统信息**：首屏展示设备档案、分辨率/缩放、平台串、CLDC/MIDP 版本、
      渲染器/字体/音频配置、当前 MIDlet 与启动参数（`?device=` / `?renderer=` / `?m3d=` 等），
      以及示例化的系统属性查询。
- [ ] **运行状态与性能**：FPS/帧耗时、解释器线程概览、指令/事件吞吐、M3G/Micro3D 后端统计
      （复用 `__j2me` / `__j2meDiag` 已有只读观测钩子）与渲染后端切换记录；默认关闭时仅保留
      原有轻量计数，不新增逐帧分配。
- [ ] **错误报告联动**：错误弹窗与调试面板共享同一错误报告格式（时间、场景、页面、UA、堆栈、
      最近诊断），支持移动端一键复制与非安全上下文/老浏览器回退；导出前做长度上限与截断标记。
- [ ] **验收与边界**：Node/单测覆盖报告格式化、过滤与脱敏；浏览器端验证桌面与窄屏（含软键盘收起后
      高度变化）交互；不记录用户隐私输入、不默认输出到远端、不给游戏线程引入调试同步开销。

---

## 决策记录

| ADR | 决策 | 状态 |
|---|---|---|
| [0001](docs/adr/0001-scope-cldc11-midp20.md) | 范围：CLDC 1.1 + MIDP 2.0，兼容 1.0；不做网络/push | ✅ 已记录（M3G 部分被 0014 修订） |
| [0002](docs/adr/0002-ts-interpreter-native-classlib.md) | 架构：自研 TS 解释器 + 原生类库，不引入 CheerpJ、不做 Java→JS 转译 | ✅ 已记录 |
| [0003](docs/adr/0003-explicit-stack-cooperative-scheduling.md) | 线程：显式调用栈 + 协作调度，字节码预算是切换点 | ✅ 已记录 |
| [0004](docs/adr/0004-trust-preverified-structural-check.md) | 校验与安全：信任 preverified，只做结构校验；JAR 只读、无网络、无 eval | ✅ 已记录 |
| [0005](docs/adr/0005-rgba-surface-bitmap-fonts.md) | 渲染与字体：核心 RGBA surface + 宿主注入字体 | ✅ 已记录 |
| [0006](docs/adr/0006-numeric-semantics.md) | 数值：`long` = BigInt，`float` = `Math.fround` 逐运算 | ✅ 已记录 |
| [0007](docs/adr/0007-long-representation-hi-lo.md) | long 改为 hi/lo 双槽，覆盖 0006 的 BigInt 方案 | ✅ 已接受 |
| [0008](docs/adr/0008-float-double-representation.md) | float 单槽 fround；double 双槽 IEEE 位模式 | ✅ 已接受 |
| [0009](docs/adr/0009-rms-persistence.md) | RMS 持久化交给宿主存储适配器 | ✅ 已接受 |
| [0010](docs/adr/0010-media-audio-output.md) | media 解码在核心，播放交给宿主 | ✅ 已接受 |
| [0011](docs/adr/0011-vue3-web-host.md) | Web 宿主用 Vue 3，核心保持 DOM-free | ✅ 已接受 |
| [0012](docs/adr/0012-split-jvm-package.md) | 拆出 `jvm` 包，`Runtime` 接受类库注入 | ✅ 已实施（依赖链由 0018 修订） |
| [0013](docs/adr/0013-kernel-and-plugins.md) | 架构形态：内核 + 三类插件 + 组装根，不是分层栈 | ✅ 已实施（类库依赖由 0018 修订） |
| [0014](docs/adr/0014-extend-scope-optional-packages.md) | 范围扩展：补全 MMAPI(JSR-135)、Nokia UI、M3G(JSR-184) 三档 | ✅ 已接受（M8/M9/M10 已完成） |
| [0015](docs/adr/0015-symbian-shell-and-ams.md) | OS 层作为 DOM-free 包（`packages/symbian`），canvas 合成渲染；外壳与主题解耦、仅 240×320 | ✅ 已接受（渲染边界由 0028 修订） |
| [0016](docs/adr/0016-audio-channels.md) | 音频分成音乐与音效两条独立声道；`stopMusic`/`stopTone`/`playBeep`；MIDI 按整轮排布 | ✅ 已接受 |
| [0017](docs/adr/0017-m3g-renderer.md) | M3G（JSR-184）渲染架构：midp 内 DOM-free 软件光栅器为基准，WebGL 可选；三档交付 | ✅ 已接受 |
| [0018](docs/adr/0018-layer-chain-midp-cldc.md) | 包依赖主链：`j2me → midp → cldc → jvm`；MIDP 运行时依赖 CLDC | ✅ 已实施 |
| [0019](docs/adr/0019-screen-resolution-profiles.md) | 屏幕分辨率档案：多尺寸可切换并持久化 | ✅ 已实施（尺寸集合由 0025 修订，独立切换/持久化由 0026 修订） |
| [0020](docs/adr/0020-device-profiles-and-extended-screens.md) | 设备档案与扩展屏幕尺寸：平台串/键码表/软键码/字体集、宿主选择与 `?device=` | ✅ 已实施（尺寸/档案集合由 0025/0026 修订） |
| [0021](docs/adr/0021-virtual-file-storage.md) | JSR-75 虚拟盘通过 PAL `FileStorage` 按命名空间持久化 | ✅ 已实施 |
| [0022](docs/adr/0022-pim-contact-storage.md) | JSR-75 PIM：联系人有值存储、属性/类别/枚举/监听器与 vCard | ✅ 已实施（事件/待办由 0027 扩展） |
| [0023](docs/adr/0023-pim-host-persistence.md) | PIM 联系人通过 PAL `PimStorage` 按命名空间持久化 | ✅ 已实施（事件/待办由 0027 扩展） |
| [0024](docs/adr/0024-optional-host-services.md) | 蓝牙/传感器/WMA/MMAPI 通过 PAL `HostServices` 注入；M3D 解析 MBAC/MTRA 与命令列表 | ✅ 已实施（部分由 0029 修订） |
| [0025](docs/adr/0025-screen-scope-portrait-240x320.md) | 屏幕档案收敛为最大 240×320 竖屏，移除 320×240/360×640 | ✅ 已实施（档案集合由 0026 收敛为三档） |
| [0026](docs/adr/0026-profile-resolution-settings-panel.md) | 分辨率由设备档案决定，设备档案收敛为三档，设置面板分组/缩放迁移与截图目标修正 | ✅ 已实施 |
| [0027](docs/adr/0027-pim-calendar-events-todos.md) | JSR-75 PIM 增加 EVENT_LIST / TODO_LIST、vCalendar 串行格式与事件/待办持久化 | ✅ 已实施 |
| [0028](docs/adr/0028-zrender-symbian-ui.md) | Symbian UI 用 zrender 重绘：OS 层只留快照与纯布局，新增浏览器渲染包；OS 界面点击、MIDlet 触屏暂缓 | ✅ 已实施 |
| [0029](docs/adr/0029-browser-host-services-and-service-details.md) | 浏览器默认硬件映射；MMAPI 采集/视频生命周期、WMA 端口/MMS/CBS、M3D 光照/材质/裁剪/点精灵 | ✅ 已实施（修订 0024） |
| [0030](docs/adr/0030-webgl-frame-presenter.md) | Web 宿主可选 WebGL 呈现器：零拷贝上传、shader LCD 滤镜、2D 回落（默认选择由 0032 修订） | ✅ 已实施 |
| [0031](docs/adr/0031-m3g-optional-webgl-backend.md) | M3G 可选 WebGL2 后端：MIDP 接口 + 浏览器实现，CPU 顶点语义 + GPU 光栅化，失败整帧回落软件 | ✅ 已实施 |
| [0032](docs/adr/0032-default-canvas2d-presenter.md) | Web 宿主默认 Canvas2D 呈现器：设置缺省 2D、presenter 默认不探测 WebGL，WebGL/M3G GPU 显式开启 | ✅ 已实施 |
| [0033](docs/adr/0033-gpu-overlay-and-host-owned-canvas.md) | GPU 透明叠加层标记、M3G 后端热切换槽、context lost 回落与宿主 canvas 归属 | ✅ 已实施 |
| [0034](docs/adr/0034-webgl-m3g-vertex-shader-and-vbo-cache.md) | M3G WebGL2 顶点着色器变换/光照、静态几何 VBO/IBO 缓存与 revision 失效 | ✅ 已实施 |
| [0043](docs/adr/0043-webgl1-shared-context-and-pixel-source.md) | WebGL1 共享上下文 GPU 后端（GLSL ES 1.00 变体/打包 uniform/VAO 回退）、直接合成与像素权威源直传 | ✅ 已实施 |
| [0044](docs/adr/0044-webgl2-rendering-pipeline-optimizations.md) | WebGL2 渲染管线分阶段优化：overlay 跳过/不可变纹理、M3G 合并投影与状态/变体缓存、Micro3D 单次 VBO 与懒同步 | ✅ 已实施 |

---

## 测试与验收基础设施

J2ME 没有 blargg 那样的公开「硬件行为测试包」，所以验收资产必须自己造，分四层：

### 1. 语义套件（自写 Java + 自造字节码）

包拆分后测试按**被测层**就近放置，不再集中在一处：

| 目录 | 覆盖 | 形态 |
|---|---|---|
| `packages/jvm/test/` | 解释器指令、异常、线程调度、ClassFile 解析、**分层守卫** | 构造字节码（`helpers/classfile.ts`）+ 自写 Java 类 |
| `packages/cldc/test/` | `java.lang`/`io`/`util` 原生方法逐条往返 | 直接调 native + 构造字节码 |
| `packages/midp/test/` | LCDUI、`lcdui.game`、RMS、media、PNG/GIF/JPEG 解码、Canvas/Display 规范用例 | 构造字节码 + 像素断言 |
| `packages/symbian/test/` | AMS 安装、屏幕合成、`RuntimeSession`、OS 外壳端到端 | 假应用 + 构造 JAR |
| `packages/j2me/test/` | 套件装配、设备档案、真实 JAR 冒烟、黄金图、**纯 Node 宿主** | 完整 JAR |

- 字节码构造 helper 统一在 `packages/jvm/test/helpers/`（最底层），其余包相对引用；
- `scripts/build-test-jars.mjs` 编译 `tests/java/**`，产物进 `tests/fixtures/jars/` 并生成 `sha256` 清单；
- 覆盖率用 `@vitest/coverage-v8` 度量（`pnpm vitest run --coverage`），核心三包为 `jvm`/`cldc`/`midp`。

### 2. Acid 套件（逐像素 / 逐事件）

仿 gb-js 的 `dmg-acid2`：每个 MIDlet 画固定图案或走固定事件序列，输出与 goldens 比对。

| 套件 | 验收方式 |
|---|---|
| `lcd-acid` | Canvas + Graphics 全图元（线段/圆弧/三角形/裁剪/变换/颜色），PNG 逐像素比对 |
| `image-acid` | PNG 透明、调色板、`drawRegion` 7 种变换，逐像素 |
| `text-acid` | 字体度量 + 基线 + 下划线，逐像素 + `stringWidth` 断言 |
| `form-acid` | Form/List/Alert 布局截图，逐像素 |
| `input-acid` | 键事件序列与 `gameAction` 断言 |
| `game-acid` | Sprite/TiledLayer/碰撞/viewWindow 截图 |
| `rms-acid` | 记录语义断言（非像素） |
| `tone-acid` | 音序 → 事件流断言 |

goldens 的来源与版本写进 `tests/goldens/README.md`：由固定版本的参考实现（FreeJ2ME，Docker 固定镜像）渲染生成，
脚本 `scripts/render-goldens.mjs` 可重跑；goldens 提交进仓库，CI 只比对、不联网。

### 3. 真实 JAR 冒烟

- 本地可选：`J2ME_SMOKE_JAR=/path/a.jar pnpm test`，跑「装载 → 启动 → 30 帧不抛异常」，无 JAR 时 skip
- 样本放 `.tmp/roms/`（已 gitignore）；首批三款《彩虹城堡》只作本地冒烟，不进仓库
- 首批已知行为：开局会尝试访问 `http://10.0.0.172:80`（移动 WAP 网关）与 `3gnpc.com`，
  `Connector.open` 必须**立即失败**（抛 `IOException`）而不是挂起或阻塞事件线程
- 不把商业 JAR 提交进仓库，`COMPATIBILITY.md` 只写测试方法与结果

### 4. 基准与预算

- `scripts/bench.mjs`：指令吞吐、调用、字符串、异常、帧耗时
- CI 记录数字；帧耗时预算 16.7 ms（目标 8 ms）

---

## 风险与对策

| 风险 | 影响 | 对策 |
|---|---|---|
| 解释器速度不够，动作游戏掉帧 | 高 | 先基准后优化（槽位缓存、快速路径、对象池）；仍不够再评估 Wasm/闭包编译（ADR 另立） |
| Form/List 布局与真机差异大 | 中 | 像素 goldens 对齐；布局规则按 MIDP 规范实现，差异进 COMPATIBILITY |
| 线程/事件模型复杂，与游戏主循环打架 | 高 | 显式调用栈 + 协作调度（ADR-0003）；先单线程跑通，再加多线程；线程切换点集中在一个模块 |
| 厂商 API 碎片化（Nokia/SE/Moto） | 中 | 垫片按游戏反馈增量补；默认按设备档案启用；每个垫片有开关与测试 |
| 字体/屏幕与真机不一致 | 中 | 宿主字体绘制器 + 设备档案；`microedition.platform` 可切；差异记录 |
| MIDI 合成不像原曲 | 中 | tone/WAV 先行；MIDI 已从 P2 提到 P1（首批目标全程静音不可接受），音色近似并记录差异 |
| 长时间运行内存增长 | 中 | 帧缓冲复用、对象池、压力测试；异常兜底不白屏 |
| 许可与规范整理 | 中 | 只按公开规范自研；不移植 phoneME/J2ME-Loader 的 GPL 代码（仅作行为对照）；测试素材自产自测 |

---

## 参考与资料

- [MIDP 2.0 规范（JSR 118）](https://www.jcp.org/en/jsr/detail?id=118) · [CLDC 1.1（JSR 139）](https://www.jcp.org/en/jsr/detail?id=139)
- [CLDC 1.1 API 文档](https://docs.oracle.com/javame/config/cldc/ref-impl/cldc1.1/jsr139/index.html)
- [CLDC Byte Code Typechecker（preverify / StackMap）](https://docs.oracle.com/javame/8.0/api/cldc/api/doc-files/CLDCtypechecker.html)
- [MIDP 2.0 API 文档](https://docs.oracle.com/javame/config/cldc/ref-impl/midp2.0/jsr118/index.html)
- 参考实现（行为对照，不抄代码）：[freej2me](https://github.com/hex007/freej2me)、[KEmulator](https://github.com/shinovon/KEmulator)、
  [J2ME-Loader](https://github.com/nikita36078/J2ME-Loader)、[js2me](https://github.com/szatkus/js2me)、
  [j2me-web](https://github.com/MyHoldFast/j2me-web)、[SquirrelJME](https://github.com/SquirrelJME/SquirrelJME)、
  [phoneME](https://github.com/magicus/phoneME)、[nano_j2me](https://github.com/lucinhu/nano_j2me)
  （C99 可移植运行时；其 `docs/COMPATIBILITY_MATRIX.md` 作为异常与兼容性对照）

---

## 已知偏差（占位，随阶段回填 COMPATIBILITY.md）

1. 字体字形由宿主 `TextPainter` 提供，字形与真机不同（度量对齐，字形可能不一致）。
2. `long` 早期用 `BigInt`，已改为 hi/lo 双槽（[ADR-0007](docs/adr/0007-long-representation-hi-lo.md)）；
   极端密集的 long 运算仍比真机慢，但不再有 `BigInt` 的分配开销。
3. 音频合成与设备声音芯片不同，MIDI 音色为近似。
4. 屏幕尺寸按设备档案，游戏自绘分辨率不做像素级「真机自适应」。
5. JSR-75/82/120/135/256 的离线基础能力已实现（阶段 8 与 12，ADR-0021～0024）；
   GCF 接口与 HTTP 常量/方法形状已补齐，JVM 原生异步等待与 MIDP HTTP/HTTPS 状态机已接入
   PAL `NetworkBackend`（ADR-0047/0048 阶段 1–2）；浏览器宿主已默认接入网络适配器与按套件
   授权（ADR-0049），未注入后端的宿主或 `network: false` 时 `Connector` 仍抛 `ConnectionNotFoundException`；
   PIM 的完整时区/重复规则与扩展字段、Web Bluetooth GATT 通知同步流与 M3D 未公开资源字段仍未实现。
6. 不做 OTA 安装、签名校验与权限域；所有套件按 untrusted 处理。
7. GC 语义由 JS 引擎决定：`finalize()` 不调用；`WeakReference` 直接用 JS `WeakRef`（宿主没有时退化为强引用，会延长对象寿命）。
8. 首批目标会访问已失效的移动网关（`http://10.0.0.172:80`、`3gnpc.com`）；浏览器宿主默认接入网络
   并按套件授权（ADR-0049），但未注入网络的宿主仍立即抛异常，且这些旧网关本身多在离线环境不可达，
   排行榜/联网类功能仍可能失败。
