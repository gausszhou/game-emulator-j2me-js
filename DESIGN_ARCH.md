# 设计与包结构

## 设计要点

- **核心与宿主分离**：核心只认字节、类与 surface；宿主只认 DOM。见 [ADR-0002](./docs/adr/0002-ts-interpreter-native-classlib.md)。
- **解释器显式调用栈 + 协作调度**：Java 方法调用不递归进 JS 栈，线程在字节码预算处切换。见 [ADR-0003](./docs/adr/0003-explicit-stack-cooperative-scheduling.md)。
- **事件线程**：输入与 `callSerially` 统一入队，宿主每拍 `dispatchEvents`，不在绘制中重入 Java。
- **信任 preverified**：不做字节码类型校验，只做结构校验；不支持 `jsr` / `ret`。见 [ADR-0004](./docs/adr/0004-trust-preverified-structural-check.md)。
- **RGBA surface + 宿主字体绘制器**：绘制结果逐像素确定；Web 宿主注入 GameHanFont / 系统字体绘制器，核心包不内置字形数据。见 [ADR-0005](./docs/adr/0005-rgba-surface-bitmap-fonts.md)、[ADR-0057](./docs/adr/0057-pixel-font-gamehanfont.md)。
- **Web 宿主默认 Canvas2D 上屏，WebGL 可选加速**：核心仍写 RGBA surface，浏览器宿主默认用 2D Canvas 直接上屏；显式选择 WebGL 时用 WebGL2/WebGL1 上传纹理并在 shader 中做 LCD 滤镜，不可用时回落 2D Canvas；软件光栅器写入像素时直接上传原始 RGBA 缓冲，不再经隐藏 canvas 整帧往返。M3G / Micro3D 另有可选 WebGL 后端，WebGL1 与 WebGL2 都与呈现器共享上下文直接合成纹理、同步正常帧不 `readPixels`；WebGL2 呈现器跳过空/未变化 overlay 上传并用不可变纹理，M3G 合并视图投影、按值缓存 uniform/纹理状态并懒编译高频 shader 变体，Micro3D 单次 VBO 上传并复用批次缓冲。默认 Canvas2D 下 M3G 走软件光栅器，失败/不支持时整帧回落软件光栅器，见 [ADR-0030](./docs/adr/0030-webgl-frame-presenter.md)、[ADR-0032](./docs/adr/0032-default-canvas2d-presenter.md)、[ADR-0043](./docs/adr/0043-webgl1-shared-context-and-pixel-source.md) 与 [ADR-0044](./docs/adr/0044-webgl2-rendering-pipeline-optimizations.md)。
- **数值语义**：`int` 32 位回绕；`long` 用 JVM 的 hi/lo 双槽（[ADR-0007](./docs/adr/0007-long-representation-hi-lo.md)）；`float` 单槽 `Math.fround`、`double` 双槽 `DataView` 位模式（[ADR-0008](./docs/adr/0008-float-double-representation.md)）。
- **设备档案**：默认 SonyEricsson S700（240×320），另含 Nokia 6600（176×220）；
  平台串与分辨率都由档案决定并写入系统属性，设置面板与 `?device=` 可切换（ADR-0026）。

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

依赖方向（由 `packages/jvm/test/layering.test.ts` 逐条守卫，含 `package.json` 断言）：

```
symbian-ui ──▶ symbian ──▶ j2me ──▶ midp ──┬─▶ cldc ──▶ jvm
                                           └─▶ pal
apps/web ──▶ { j2me, symbian, symbian-ui }

pal / jvm ──▶ （零依赖）
```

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
