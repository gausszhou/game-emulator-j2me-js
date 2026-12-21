# 兼容性清单

本文件记录「哪些 MIDlet 能跑、哪些差异是已知的」。

> 本仓库**不附带任何商业 JAR**。首批验证目标由使用者在本地放到 `.tmp/roms/`（已 gitignore），
> 自动化测试（`pnpm test`）覆盖的是 VM 与类库语义，不代表具体游戏一定正常。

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
- **网络**：MIDP `Connector` 的 HTTP/HTTPS、原生异步等待/取消（ADR-0047）、PAL `NetworkBackend` 与浏览器适配器（ADR-0048/0049）；Web 宿主默认接入浏览器适配器并**直连**（跨域由游戏服务端通过 CORS 处理），仅当显式配置代理时才经代理转发；默认允许所有应用联网，不再逐站点询问或管理持久授权（ADR-0056）。

未实现/受限：未注入 `HostServices.network` 的宿主（或显式 `network: false`）仍保持默认关闭、`Connector` 立即失败；`HttpsConnection.getSecurityInfo` 暂无证书信息，流式传输、`comm:` 与 cookie jar 未实现；`socket://`/`ssl://`/`datagram://` 等 TCP/UDP 类网游不在支持范围（ADR-0052，请改用 PC 端模拟器）；浏览器直连跨源受 CORS 限制，需按 [docs/network-proxy.md](./docs/network-proxy.md) 配置代理。其余受限项：PIM 完整时区/重复规则与扩展字段、Nokia `CanvasItem`/手势/帧动画、视频编解码（控制面已支持宿主 `MediaBackend` 注入）、部分厂商 API。
更细的缺口与已知偏差见下文，路线图见 [ROADMAP.md](./ROADMAP.md)。

## 支持范围

**结论：本地样本用到的 API 已 100% 覆盖**（`scripts/audit-api.mjs` 可复现），
但距离「完整 MIDP 2.0」仍有差距，缺口在本地样本尚未触及的功能上。

新增了两个工具来避免「跑一个游戏报一次错」：

- `scripts/audit-api.mjs`：扫描所有本地 JAR 的常量池，把引用的外部符号与实现做差集，
  按引用次数排序输出缺口清单；
- `packages/midp/test/api-surface.test.ts`：把「缺口为 0」固化成回归测试。

### 已实现

| 包 | 覆盖 |
|---|---|
| `lcdui` 核心 | `Display` / `Displayable` / `Canvas` / `Graphics` / `Image` / `Font` / `Ticker` / `Command` / `CommandListener` |
| `lcdui` 表单 | `Form` / `List` / `Alert` / `TextBox` / `TextField` / `ChoiceGroup` / `ImageItem` / `StringItem` / `Gauge` / `DateField` / `Spacer` / `Item` / `Choice` |
| `lcdui.game` | `GameCanvas` / `Layer` / `LayerManager` / `Sprite` / `TiledLayer`（碰撞为包围盒） |
| `rms` | `RecordStore` / `RecordEnumeration` / `RecordFilter` / `RecordComparator` / `RecordListener` |
| `media` | `Manager` / `Player` / `PlayerListener` 事件队列 / `ToneControl` / `VolumeControl` / `TempoControl` / `PitchControl` / `RateControl` / `MIDIControl`；支持 TTL、WAV（多编码）、MIDI/SP-MIDI，以及宿主解码的 MP3/AAC/Ogg 等 |
| `midlet` | `MIDlet` |
| 图像解码 | PNG 基线 + **GIF87a/89a** + **JPEG 基线顺序**（超出规范，为真实游戏资源做的超集；JPEG 覆盖 8 位 1/3 分量、常见色度下采样与重启标记） |

### 当前未实现（能力缺失，不是语义缺失）

| 缺失项 | 影响 | 为什么不补 |
|---|---|---|
| `Connector` / `HttpConnection` 的其余网络能力 | 浏览器宿主已默认接入 HTTP/HTTPS（ADR-0047～0049）：所有应用默认允许联网（ADR-0056），GET/POST/HEAD、请求/响应头、整包缓冲、8 MiB 响应 / 1 MiB 请求体 / 4 每套件并发 / 16 全局并发 / 30s 超时上限，会话关闭取消在途请求；可配置受控 CORS 代理（`?netProxy=` / `VITE_NETWORK_PROXY`，见 [docs/network-proxy.md](./docs/network-proxy.md)）。未注入 `HostServices.network` 或 `network: false` 时 `open` 立即抛 `ConnectionNotFoundException`；`HttpsConnection.getSecurityInfo` 无证书信息，流式传输与 cookie jar 未实现；`socket://`/`ssl://`/`datagram://`/`comm:` 等非 HTTP 协议不在支持范围（ADR-0052，TCP/UDP 类网游改用 PC 端模拟器） | 传输仍由宿主 `HostServices.network` 提供，核心只做 MIDP 语义与 PAL 契约；浏览器不提供原始 TCP/UDP，TCP/UDP 类网游已放弃（ADR-0052）；浏览器限制（CORS 头裁剪、跨源重定向不可读、禁止头、无法读取 TLS 证书）见 ADR-0049 |
| 视频解码/录制输出 | `VideoControl` 通过 PAL `MediaBackend` 支持源尺寸、PNG/宿主截图、`videoDurationMs` 时长与 `USE_DIRECT_VIDEO` 实时帧覆盖绘制（按位置/尺寸/全屏）；`videoStart`/`videoStop`/`videoSeek` 生命周期与跳转回调；`capture://` 采集定位器与 `Manager.getSupportedProtocols`/`getSupportedContentTypes` 按协议过滤；`Player.setLoopCount` 按次数触发 `END_OF_MEDIA` / 再次 `STARTED`；`RecordControl` 支持宿主录制或播放器源数据回退，并写入输出流/`file://` 虚拟盘与大小限制；不内置视频编解码器 | 编解码仍由宿主或样本资源负责，见 ADR-0024；浏览器默认适配器支持摄像头采集取帧与 `MediaRecorder` 尽力录制 |
| Nokia UI | 已补齐 `DirectGraphics` 像素/多边形/三角形/alpha 混合、`FullCanvas` 自动全屏、`DeviceControl` 与 `SoftkeyCodes`；`CanvasItem`/手势/帧动画仍未实现 | 按 ADR-0014 只补高频子集 |
| M3G（JSR-184）/ OpenGL ES | M3G 1.1 三档已实现：类形状、静态场景软件光栅器（基线）、关键帧动画/蒙皮/光照/拾取，以及可选的浏览器 WebGL1/WebGL2 渲染后端（共享呈现器上下文直接合成、正常帧无 `readPixels`；WebGL2 合并视图投影、uniform/状态缓存与懒编译 shader 变体；默认 Canvas2D 下不启用，失败回落软件；ADR-0017/0031/0033/0043/0044） | OpenGL ES 不在范围 |
| `pki`（`Certificate` 等） | `Certificate` / `CertificateException` 与 `SecurityInfo` 的接口形状已补齐（ADR-0048 阶段 0），尚无 X.509 解析与证书链校验 | 当前只供 HTTPS 类型与异常形状使用；证书校验在真实 HTTPS 阶段接入 |
| JSR-75 / JSR-82 / JSR-256 | `FileConnection` 虚拟盘读写与 `FileStorage` 持久化（ADR-0021）、目录隐藏/只读/修改时间元数据、`FileSystemRegistry`（含 `FileSystemListener.rootChanged(int,String)` 签名）、PIM 联系人/事件/待办字段、属性/类别/vCard/vCalendar 与 `PimStorage` 持久化（ADR-0022/0023）；蓝牙/传感器/WMA/MMAPI 支持 PAL `HostServices` 注入（ADR-0024），未注入时保持离线安全降级 | 真实硬件/运营商能力由宿主按需注入，核心不伪造 |
| JSR-120/205 WMA、Sprint/Samsung | 已补本地回环消息与 `MessagingGateway` 宿主网关（MultipartMessage 的 subject/contentType/parts 与头部完整透传）；`sms://`/`mms://`/`cbs://` URI 与 `address:port`/服务器 `:port`/通配 `*` 路由、MMS 仅 multipart、CBS 只接收、编码感知的分片计数、网关 protocol/port 透传；Sprint Clip/Player 音频与 Samsung AudioClip/Vibration/LCDLight/SM/SMS 基础面 | 不访问真实运营商网络；`SMS.send` 按规范抛 IOException；CBS `send` 抛 IOException |
| `lcdui.game` 碰撞只算矩形（含 `defineCollisionRectangle` 自定义矩形） | 像素级精确碰撞的游戏手感略有差异 | 规范即为矩形碰撞；真机也不做像素级 |
| MIDP 触屏指针事件 | `Canvas`/`GameCanvas` 的 `pointerPressed`/`pointerDragged`/`pointerReleased` 为空实现，`hasPointerEvents`/`hasPointerMotionEvents` 固定返回 false；`List`/`Form` 等高级屏幕也没有点击命中 | 已列入 ROADMAP 暂缓（ADR-0028）；本次只实现 Symbian OS 界面的点击 |

### 已补齐的语义（此前登记为限制）

- **老式 Java 字节码**：`jsr` / `jsr_w` / `ret` / `wide ret` 子程序（ADR-0058）、数组隐式
  `clone()`、`invokespecial` 的 `ACC_SUPER` 查找规则，以及 class 文件常量池的
  modified UTF-8 解码（`\u0000`、代理对/增补平面字符）
- `RecordEnumeration` 现在**真的**执行 `RecordFilter.matches()` 与
  `RecordComparator.compare()`，`rebuild()` / `keepUpdated()` 也生效
- `Font.getFont(face, style, size)` 按参数返回不同字体（同参数复用），
  `SMALL`/`MEDIUM`/`LARGE` 行高按比例变化，粗体/斜体/等宽 face 会传给宿主渲染器
- PNG 支持 16 位色深（取高字节）与 Adam7 隔行，以及 1/2/4 位灰度与调色板
- `Canvas` 的 `keyRepeated` / `isDoubleBuffered` / `getWidth` / `getHeight`
- `ItemStateListener` / `ItemCommandListener` / `CustomItem`、
  `Form.setItemStateListener`、`Item.setItemCommandListener`
- `AlertType`（含 5 个预定义单例）与 `Alert(..., AlertType)` 构造器
- `MIDletStateChangeException`、`InterruptedException`、`Controllable`
- `Graphics` 的 `drawSubstring`、`drawArc`/`fillArc`、
  `drawRoundRect`/`fillRoundRect`、`setStrokeStyle`/`getStrokeStyle`、
  `setAlpha`/`getAlpha`、`getRed/Green/BlueComponent`
- `InputStream` 的 `read([B)` / `read([BII)` / `skip` / `available`，
  `OutputStream` 的 `write([B)` / `write([BII)` / `flush` 默认实现
- `ByteArrayOutputStream(int)`、`DataInputStream.readUnsignedShort`、
  `Vector.removeElement(Object)`、`PrintStream.println(Object)`
- 对照 [nano_j2me 兼容矩阵](https://github.com/lucinhu/nano_j2me/blob/main/docs/COMPATIBILITY_MATRIX.md)
  （2026-12-16 抓取：2,484 行、50 种被截断的异常单元）补齐的异常语义：
  - `Image.createImage(0, 0)` / `Image.createRGBImage` 非法尺寸与参数抛
    `IllegalArgumentException`（此前是宿主 `RangeError`）；尺寸过大抛 `OutOfMemoryError`；
  - `Manager.createPlayer(InputStream, String)` 对 null 流、null 类型与不支持的内容类型抛
    `IllegalArgumentException`；`VolumeControl.setLevel` 超出 0–100 抛
    `IllegalArgumentException`（此前静默夹取）；
  - `Canvas.getGameAction` / `getKeyCode` / `getKeyName` 改为规范声明的 `static`，
    兼容旧字节码的实例调用；未知键名返回 `"-"`；`getKeyCode` 收到非法游戏动作抛
    `IllegalArgumentException`；
  - JVM 级 `NoSuchMethodError`、`IncompatibleClassChangeError`、`StackOverflowError`
    已注册并可直接被 MIDlet 的 `catch` 接住；`ConnectionNotFoundException` /
    `BluetoothStateException` 可按规范构造。

## 参考 nano_j2me 兼容矩阵的异常梳理（2026-12-16）

[nano_j2me 的 COMPATIBILITY_MATRIX](https://github.com/lucinhu/nano_j2me/blob/main/docs/COMPATIBILITY_MATRIX.md)
记录了 2,484 个 JAR 的 headless 跑测结果；`exceptions` 列是每行出现过的前 4 个异常类
（按 32 字符截断，可能只有前缀），`uncaught` 单列未捕获数量。去掉列宽截断并归并后，
矩阵涉及以下异常族，本仓库逐项核对如下：

| 矩阵中的异常族 | 本仓库状态 |
|---|---|
| `java/lang/NullPointerException`、`ArrayIndexOutOfBoundsException`、`StringIndexOutOfBoundsException`、`IndexOutOfBoundsException`、`ClassCastException`、`ArithmeticException`、`NumberFormatException`、`IllegalArgumentException`、`IllegalStateException`、`IllegalMonitorStateException`、`NegativeArraySizeException`、`ArrayStoreException`、`RuntimeException` | ✅ 已定义并由解释器/类库按 Java 异常抛出 |
| `java/io/IOException`、`EOFException`、`UTFDataFormatException` | ✅ 已定义；流尾部、畸形 UTF 与 UTF 长度越界均抛对应 Java 异常 |
| `java/util/NoSuchElementException`、`EmptyStackException` | ✅ `Vector` / `Stack` 语义已覆盖 |
| `java/lang/ClassNotFoundException`、`NoClassDefFoundError`、`OutOfMemoryError` | ✅ `Class.forName` 与字节码缺类解析分别抛可捕获的 `ClassNotFoundException` / `NoClassDefFoundError`；图像尺寸过大抛 `OutOfMemoryError`。JS 堆本身不设固定上限，常规运行不会因 Java 堆配额触发 OOM |
| `java/lang/NoSuchMethodError`、`IncompatibleClassChangeError`、`StackOverflowError` | ✅ **本次修复**：类及其构造器补齐，方法解析/调用栈上限抛出的错误可被 `catch` 接住 |
| `javax/microedition/rms/RecordStore*`、`InvalidRecordIDException` | ✅ 打开/关闭/容量/非法 ID 语义已补齐（阶段 5） |
| `javax/microedition/media/MediaException` | ✅ 已定义；`Manager.createPlayer` 参数与类型校验按规范抛 `IllegalArgumentException` |
| `javax/microedition/io/ConnectionNotFoundException` | ✅ `Connector.open` 统一抛该异常；构造器本次补齐 |
| `javax/bluetooth/BluetoothStateException` | ✅ 规范异常类型与构造器齐全；JSR-82 已实现本地设备/发现/服务记录与服务连接（宿主通过 PAL `BluetoothBackend` 注入，未注入时按规范抛 `BluetoothStateException`） |
| `javax/microedition/io` / `javax/microedition/media` 等可选包的其他异常 | 🟡 尚未实现的 API 能力（如 PIM 完整时区/重复规则、其他厂商类）仍会在类加载阶段失败，属于能力缺口而非异常语义问题 |

## 首批验证目标

本地样本（`.tmp/roms`，sha256 前 12 位）：

| 样本 | 类版本 | 平台档案 | 状态 |
|---|---|---|---|
| 彩虹城堡1-七彩宝石篇（`a0d153bc06d8`） | 45.3 | SonyEricssonS700 | 标题画面 ✅，加载循环未推进（M6） |
| 彩虹城堡2-魔界双星篇（`2d871f9ccb28`） | 48.0 | SonyEricssonS700i | 启动即缺 RMS 记录（M6） |
| 彩虹城堡3-命运的征程（`f432cba0fa78`） | 48.0 | SonyEricssonW900i | 静态画面（M6） |
| [FlappyPlaneJM](https://github.com/Ghasan/FlappyPlaneJM)（MIT，本地编译 `flappy-plane.jar`，放 `.tmp/roms/`） | 52.0 | 默认 SonyEricsson | 菜单 ✅、开局 ✅、管道滚动/得分 ✅、碰撞 ✅、Time left 倒计时 ✅（补丁后完整可玩） |
| MaxFPS Test（MIT，本地编译） | 52.0 | 默认 SonyEricsson | 运行 ✅，黑底白字显示 `FPS: 1982.33 (0.53 ms)` |
| HelloME（Apache-2.0，本地编译） | 52.0 | 默认 SonyEricsson | 运行 ✅，Form 标题 `Hello ME`、软键 `Hello`/`Exit` |
| [Shooter](https://github.com/RehanSaeed/Shooter)（MIT，原 JAR 无 MIDlet 清单，本地补清单） | 48.0 | 默认 SonyEricsson | 运行 ✅，List 菜单；FIRE 选 New Game → `LEVEL 1 THE BEGINNING` 开局画面 |
| [SudokuJ2ME](https://github.com/woodie/Sudoku-J2ME)（MIT，原 JAR） | 48.0 | 默认 SonyEricsson | 运行 ✅，数独棋盘、题面数字、底部 1–9 计数；方向键/确认键可操作 |
| 仙剑奇侠传（`pal.GameMIDlet`，本地） | 45.3 | 默认 | 标题 ✅ → 主菜单 ✅ → 装载地图 ✅ → **客栈剧情场景 ✅**（中文对话正常，浏览器 60 FPS）。资源是 GIF 而非 PNG |

三款都是 CLDC-1.0 / MIDP-2.0、单 MIDlet `engine.GameMIDlet`、Canvas 自绘、
无浮点常量、带 MIDI 音乐（16–21 首）与 PNG 资源。

FlappyPlane 用 JDK 17 + 自写 MIDP 签名桩编译，并对源码打了三处冒烟补丁：
补 `paint()` 空实现（原工程无法通过编译）、删除缺失的 mp3 音效、把 `background`
改为只 append 一次且位于底部、跳过菜单直接开局、去掉精灵/管道的每帧重复 append。这些补丁只用于测试，
不改变模拟器行为；未打补丁的原始 JAR 只能看到背景层。

## 稳定性

- 60 秒加速长跑（约 2340 万条指令 / 2.3 万切片）：堆内存 16–21 MB 间波动，无 OOM、无线程泄漏；
- 30 分钟加速长跑：**7.34 亿条指令 / 73.4 万切片**，堆内存 20–47 MB（随游戏对象分配上升，Java 堆不做标记清扫），线程稳定 2 个，无 OOM、无未捕获异常；
- 触摸方向键长按 400ms 后以 100ms 间隔重复；
- `pnpm test` 含真实 JAR 冒烟（`.tmp` 缺失时跳过）。

## 已知偏差

1. 字体字形由宿主 `TextPainter` 提供（Web 端为 GameHanFont 点阵或浏览器系统字体），字形与真机不同（度量对齐，字形可能不一致）。
2. `long` 用 hi/lo 双槽与 `DataView` 组合运算，语义对齐 JVM 栈，极端密集的 long 运算比真机慢。
3. TTL/MIDI 用 Web Audio 振荡器近似合成，与设备声音芯片音色不同；MIDI 按 GM program 族选择近似波形。
4. 设备档案仅保留 Sony Ericsson S700（240×320，默认）、Nokia 6600（176×220）两档
   （ADR-0026 / ADR-0054）；平台串与分辨率由档案决定并写入系统属性，设置面板或 `?device=` 选择档案时
   同步重排 Symbian 外壳/应用区/多任务会话/直接运行模式与占位画面（低层 `SCREEN_SIZES` 仍保留
   128×160、176×208、176×220、208×208、240×320 五套竖屏尺寸供 Shell/测试使用）。
   不再单独提供分辨率切换与 `j2me:screen-size` / `custom:screenSize` 持久化（旧键忽略）；
   设置面板字体渲染与字号独立为「字体设置」分组，缩放为「画面设置」内按钮组。
   游戏自绘分辨率不做像素级「真机自适应」。
5. JSR-75/82/120/135/256 与 Sprint/Samsung 提供离线可用的基础实现或安全降级；真实网络/运营商/
   蓝牙无线电/传感器硬件未内置，宿主可通过 PAL `HostServices`（`BluetoothBackend` /
   `SensorProvider` / `MessagingGateway` / `MediaBackend`，ADR-0024）注入。
   Web 宿主默认按浏览器能力探测注入适配器（`apps/web/src/emulator/browserServices.ts`）：
   DeviceMotion/DeviceOrientation 传感器、`getUserMedia` 的 `capture://video` 摄像头采集与
   `MediaRecorder` 尽力录制、Web Bluetooth 已授权设备（新设备需用户手势调用
   `OsHost.requestBluetoothDevice()`，iOS 传感器权限用 `OsHost.requestSensorPermission()`）；
   不在加载时弹权限框，浏览器无运营商消息 API 因此不默认注入 `MessagingGateway`；
   Web Bluetooth 不暴露本机地址且 GATT 通知无法同步回填当前内存流，录制末尾分片可能因
   `MediaRecorder` 异步交付而缺失。
   JSR-75 FileConnection 虚拟盘、PIM 联系人库分别可通过宿主 `FileStorage` / `PimStorage`
   持久化（浏览器 localStorage `j2me:fs:<name>` / `j2me:pim:<name>`，直接模式命名空间 `direct`、
   OS 模式按应用 uid 隔离）；OS 外壳卸载应用（未选择保留数据）时同步清理对应快照；
   虚拟盘目录的 hidden/readOnly/lastModified 元数据随快照保存（旧快照缺省时按默认元数据补齐），
   `FileSystemRegistry` 监听器登记与移除可用（虚拟盘根集合固定为 `file:///`，尚无动态挂载事件）；
   PIM 提供 CONTACT_LIST / EVENT_LIST / TODO_LIST 有值存储（字段/属性/类别/枚举/监听器；
   事件与待办字段按 JSR-75 常量），支持 VCARD 与 VCALENDAR（VEVENT / VTODO，含 VALARM 提醒）
   串行格式（`supportedSerialFormats` / `fromSerialFormat` / `toSerialFormat`），三类列表
   均随 `PimStorage` 快照持久化；完整时区/重复规则、扩展属性与其他串行格式未实现。
   MMAPI `VideoControl` 在 `USE_DIRECT_VIDEO`、可见且播放器 `STARTED` 时把宿主
   `MediaBackend.videoFrame` 按显示位置/尺寸/全屏绘制到显示缓冲并持续请求重绘；
   `MediaBackend.videoDurationMs` 可提供视频时长，`videoStart`/`videoStop`/`videoSeek`
   通知宿主视频生命周期与跳转，`capture://` 采集定位器与协议/类型查询已接通；
   `setLoopCount` 有限/无限循环按规范每次到达结尾发 `END_OF_MEDIA`，回到开头时补发
   `STARTED`，有限循环最终回到 `PREFETCHED`；
   WMA `MessagingGateway` 透传 MultipartMessage 的 parts/subject/contentType/header
   以及 `protocol`/`port`，支持 `sms://`/`mms://`/`cbs://` 地址端口解析、服务器端口路由、
   MMS 仅 multipart、CBS 只收与编码感知分片；
   M3D 已解析 MBAC 模型与 MTRA 动作表（骨骼/关键帧动画）并实现命令列表图元渲染，
   支持光照/卡通着色、材质 colorkey/blend、sphere map 近似、裁剪与点精灵；
   真实样本的未公开字段仍近似或可读降级。
6. 不做 OTA 安装、签名校验与权限域；所有套件按 untrusted 处理。
7. GC 语义由 JS 引擎决定：`finalize()` 不调用；`WeakReference` 直接用 JS `WeakRef`（宿主没有时退化为强引用）。
8. 首批目标会访问已失效的移动网关（`http://10.0.0.172:80`、`3gnpc.com`），联网类功能仍会失败；
   浏览器宿主已默认注入网络后端并允许所有应用联网（ADR-0056），未注入后端或 `network: false`
   时 `Connector` 仍立即抛异常，真实 HTTP/HTTPS 经 ADR-0047/0048 的 PAL 后端开启。
9. `showNotify` / `hideNotify` 在本实现里由**下一次 `render()`** 触发，而不是
   `setCurrent` 生效的那一刻。规范只规定「可见前调用 showNotify、移除后调用
   hideNotify」，未规定精确时刻，因此这是实现相关的时序差异；对游戏无影响
   （游戏总要重绘），但只驱动 `dispatchEvents` 而不渲染的宿主会看不到回调。
10. `MIDP-CANVAS-010`（`setFullScreenMode` 是否触发 `sizeChanged`）与
    `MIDP-CANVAS-012`（`isDoubleBuffered` 取值）规范允许实现自行决定，
    不做数值断言，见 `packages/midp/test/spec/canvas-display.test.ts`。
11. 文字渲染（2026-12-15 与 KEmulator 2.22.1 的 `text-acid` / `key-test` 截图对比）：
    Web 宿主提供可切换的两种字体渲染模式，默认使用**点阵字体渲染**（随包分发的
    GameHanFont 二值点阵字体，底层四套原生字体为 10 / 12 / 14 / 16px），设置面板可切换为
    **浏览器字体**备选（系统字体栈 + 浏览器抗锯齿，粗体/斜体交给浏览器合成）；
    应用字号统一由设置页在 12 / 14 / 16px 三档间切换，浏览器与点阵模式共用
    （所选挡位作为 MEDIUM，SMALL / LARGE 各 ±2px，默认 14px 时为 12/14/16px），
    Symbian OS 外壳紧凑档仍用 10 / 12 / 16px，粗体/斜体/下划线/裁剪都在位图上处理；
    14px 使用原生 14px 黑体字形，不再由 12px 缩放二值化；18px 等没有原生字号的放大档
    使用不大于目标字号的最大原生字体。GameHanFont 覆盖 GB2312 全部汉字、符号与 ASCII，
    其余字符回落到字体栈里的浏览器系统字体；
    Symbian OS 外壳共用同一个宿主绘制器并立即重绘。
    KEmulator 用系统抗锯齿比例字体，中文块宽度与行位置基本对齐，ASCII 行宽更宽、有灰阶描边，
    属于参考实现与设备字体差异。核心不再内置字形数据；Node 宿主需要可复现文字像素时由测试或调用方
    注入 `TextPainter`（单测使用 6×8 占位块绘制器），未注入时只保留占位度量且文字绘制为空操作。
12. 软键与退出：Symbian OS 外壳在应用视图下把左右软键（-6/-7）透传给 MIDlet，
    右软键不再强制退出游戏；挂断键走独立的 OS 动作 `Shell.hangup()`，调用
    `destroyApp` 并回到菜单，符合真机上软键与结束键的分工。
13. 分辨率与外壳布局（ADR-0019 / ADR-0020 / ADR-0025 / ADR-0026）：低层 `SCREEN_SIZES` 与
    Shell/RuntimeSession 支持 128×160（128×112）、176×208（176×160）、176×220（176×172）、
    208×208（208×160）、240×320（240×272）五套竖屏整屏尺寸（最大 240×320，不支持更高或横屏）；
    面向用户的设备档案仅保留 Sony Ericsson S700（240×320，默认）、Nokia 6600（176×220），
    分辨率由档案决定，不再单独提供分辨率切换或 `j2me:screen-size` /
    `custom:screenSize` 持久化。切换设备档案会同步调整 Shell、所有前台/后台任务会话、
    直接运行 canvas 与占位画面；后台暂停会话只换缓冲，不回放 `sizeChanged`，恢复后按新尺寸绘制。
    小于 240 宽时宫格为 2 列，选项/设置/任务/安装页按可用高度自适应；128×160 下选项行高压缩、
    安装对话框夹在软键栏之上、待机时钟与运营商文字不重叠（低层尺寸能力仍由单测覆盖）。
    设备档案同时决定 `microedition.platform`、keymap/softkeys 与 fontSet（gamehanfont 12/14/16）；
    选择档案时浏览器虚拟方向键/软键与字号跟随档案，实体键盘映射与字号仍可手动覆盖。

## 自测方法

1. 把 JAR 与同名 JAD 放进 `.tmp/roms/`（不提交）；
2. 在浏览器宿主里拖入 JAR，选择 MIDlet；
3. 按「能加载 → 进主菜单 → 能开局 → 能存档」四步记录，把卡点与根因写回上表；
4. 后续会提供 `J2ME_SMOKE_JAR=<path> pnpm test` 的无头冒烟入口（M6）。

## 真实 JAR 启动冒烟（2026-12-11）

用 `installLcdui` + `DisplayHost`（240×320）装载 `.tmp/roms` 的三个样本，调用
`startApp` 后渲染第一帧，并统计不透明像素：

| 样本 | 结果 | 说明 |
|---|---|---|
| 彩虹城堡 1 | 失败 | RMS 为空配置，进入游戏代码后 `q.d()` 数组越界 |
| 彩虹城堡 2 | ✅ 标题画面 | 纹理背景 + "RAINBOW CASTLE" + logo；游戏线程已启动，缺 `config`/`member` 存档时 NPE 被游戏自己捕获，线程正常结束 |
| 彩虹城堡 3 | ✅ 首帧 | 黑色过场 + 小字；180 个调度切片无异常 |

截图只写入 `.tmp/screenshots/`（含商业素材，不入库）。已修掉的问题：MIDlet 包名、
`ifnull` / `ifnonnull`、`String.getBytes()`、`Image.getGraphics()`、内存版 RMS、
`Class.getResourceAsStream`、`long` 双槽与 `System.currentTimeMillis`、
`DataInputStream.read([B)` / `readUTF`、`Image.createImage(String)`。

### 稳定性

- 60 秒加速长跑（约 2340 万条指令 / 2.3 万切片）：堆内存 16–21 MB 间波动，无 OOM、无线程泄漏；
- 30 分钟加速长跑：**7.34 亿条指令 / 73.4 万切片**，堆内存 20–47 MB（随游戏对象分配上升，Java 堆不做标记清扫），线程稳定 2 个，无 OOM、无未捕获异常；
- 触摸方向键长按 400ms 后以 100ms 间隔重复；
- `pnpm test` 含真实 JAR 冒烟（`.tmp` 缺失时跳过）。

## 已知偏差（当前实现）

- RMS 通过宿主存储适配器持久化（浏览器 localStorage/IndexedDB），记录库/记录缺失或超容量时
  按规范抛 `RecordStoreNotFoundException` / `InvalidRecordIDException` / `RecordStoreFullException`；
- 真实 JAR 在首次启动时没有存档记录：彩虹城堡 2 打开 `config` / `member` 记录库失败后，
  `ad.c` 捕获并返回 null，随后 `DataInputStream.readUTF` 抛 `NullPointerException`；
  原生流已改为抛 **Java NPE**（而不是 JS 错误），游戏能捕获并结束线程。要继续进入游戏需要初始存档（M5）；
- `Thread.start()` 已能让 `run()` 在 `runSlice` 中执行，`sleep` / `isAlive` / `interrupt` /
  `join` 有基本语义；事件线程尚未引入，`join` 只在 `runSlice` 内阻塞；
- `System.gc()` 与 `Runtime.freeMemory/totalMemory/maxMemory` 是固定值占位；
- `long` 用 hi/lo 双槽，超过 2⁵³ 的乘法和常量会损失精度（ADR-0007）。
