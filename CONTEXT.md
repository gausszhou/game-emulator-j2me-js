# J2ME 模拟器

用 TypeScript 从零实现的 J2ME（CLDC + MIDP）模拟器，组织为 pnpm workspace：无头核心 + MIDP 层 + 浏览器宿主。

## 语言

### 平台与格式

**J2ME**:
Java 2 Platform, Micro Edition 的旧称（现在官方叫 Java ME）。本项目特指 CLDC + MIDP 这套面向功能机的组合。
_避免使用_: Java 手机版、Java 小应用（后者指 Applet）

**CLDC（Connected Limited Device Configuration）**:
面向低端设备的配置，规定 JVM 子集与核心类库。本项目以 **CLDC 1.1** 为基线，同时兼容 1.0 编译产物。
_避免使用_: 虚拟机、VM（那是实现层的东西）

**MIDP（Mobile Information Device Profile）**:
CLDC 之上的 profile，规定 MIDlet 生命周期、LCDUI、RMS、media 等 API。基线是 **MIDP 2.0**，向下兼容 1.0。
_避免使用_: 手机框架、UI 库

**MIDlet**:
MIDP 应用，入口是 `javax.microedition.midlet.MIDlet` 的子类（`startApp` / `pauseApp` / `destroyApp`）。
_避免使用_: 应用、APP、程序

**MIDlet 套件（MIDlet suite）**:
一个 JAR 里打包的若干 MIDlet 与资源，由 `MIDlet-1..n` 声明。本项目一次运行套件里的一个 MIDlet。
_避免使用_: 包、bundle

**JAR**:
套件的容器（ZIP），内含 class 文件、资源与 `META-INF/MANIFEST.MF`。本项目不附带任何商业 JAR。
_避免使用_: 安装包

**JAD**:
描述套件的文本文件（`MIDlet-Name`、`MIDlet-1`、`MicroEdition-Profile` 等）。同名属性覆盖 manifest 里的值。
_避免使用_: 配置文件、描述文件

**类版本（class version）**:
class 文件的 major.minor。J2ME 预验证产物常见 45.3，较新的构建也有 48.0；本项目接受 45–52。
_避免使用_: 字节码版本号（说到「字节码」时指指令，不指版本）

**预验证（preverification）**:
CLDC 的离线校验：内联 `jsr` / `ret`、给方法加 `StackMap` 属性。本项目信任预验证产物，不做运行时类型校验。
_避免使用_: 编译、混淆

### 运行期

**宿主（host）**:
浏览器或 Node 里驱动模拟器的那一层：接收 JAR、把 surface 贴到 canvas、把键事件翻译成 MIDP 事件。
_避免使用_: 前端、外壳（外壳指 UI 造型）

**无头核心（headless core）**:
不依赖 DOM、可在 Node 中直接实例化的部分（`@gausszhou/j2me` 与 `@gausszhou/j2me-midp`）。
_避免使用_: 引擎、backend

**surface**:
核心与 MIDP 层共享的 RGBA 像素内存。绘制只写这里，宿主只负责缩放后上屏。
_避免使用_: 画布、canvas（canvas 指页面元素）

**视图快照（ShellSnapshot）**:
Symbian OS 状态机对当前界面的只读描述：视图种类、条目、选中项、状态栏与软键文案。渲染器只消费它，不反向修改状态。
_避免使用_: 场景图、界面状态

**视图布局（layout）**:
系统界面各元素的纯几何描述：矩形、可见行、文字锚点与点击区域，不含绘制对象或颜色。
_避免使用_: 绘制指令、坐标表

**OS 界面点击**:
用户在 Symbian OS 绘制的待机、菜单、软键或对话框上单击/轻点，转成语义意图后再由状态机生效。它与 MIDlet 应用画面内的指针事件是两回事。
_避免使用_: MIDlet 触屏（专指应用内的指针事件）

**设备档案（DeviceProfile）**:
一组设备参数：屏幕尺寸、字体集、`microedition.platform` 字符串、键码与软键映射。默认 S700（240×320）。
_避免使用_: 机型配置、profile（与 MIDP profile 混淆）

**帧预算（instruction budget）**:
调度器每拍允许解释器执行的字节码条数上限；耗尽即让出，防止死循环卡死宿主。
_避免使用_: 时间片、超时

**显式调用栈**:
解释器自己维护的 Java 帧栈（method / pc / locals / stack），Java 方法调用不递归进 JS 调用栈。
_避免使用_: 调用链、栈帧（后者指单帧）

**协作调度**:
同一时刻只有一个 Java 线程在跑，切换点固定在字节码预算、阻塞调用与系统事件处。
_避免使用_: 协程、green thread（实现方式不同）

### 测试

**语义套件**:
用 `javac --release 8` 编译的小型 Java 测试类，逐条验证指令、异常、线程与类库语义。
_避免使用_: 单元测试（那指 TypeScript 侧）

**acid 套件**:
画固定图案或走固定事件序列的测试 MIDlet，输出与 goldens 比对（仿 gb-js 的 `dmg-acid2`）。
_避免使用_: 截图测试、回归测试

**goldens**:
参考实现渲染出的基准图/事件流，提交进仓库；CI 只比对，不联网。
_避免使用_: 基准图、快照（快照另指存档）

**冒烟目标**:
本地 `.tmp/roms` 里的真实商业 JAR，只用于 M6 的手动/半自动验证，不进仓库。
_避免使用_: 测试 ROM、样例 JAR
