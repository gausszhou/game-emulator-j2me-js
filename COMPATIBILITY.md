# 兼容性清单

本文件记录「哪些 MIDlet 能跑、哪些差异是已知的」。

> 本仓库**不附带任何商业 JAR**。首批验证目标由使用者在本地放到 `.tmp/roms/`（已 gitignore），
> 自动化测试（`pnpm test`）覆盖的是 VM 与类库语义，不代表具体游戏一定正常。

## 支持范围

当前主干到 **M6**（真实游戏对照进行中），M5 的 RMS/media 已完成。

| 能力 | 状态 |
|---|---|
| JAR / JAD 解析、MIDlet 列表 | ✅ |
| class 文件解析、字节码解释器、线程与事件队列 | ✅ |
| LCDUI：Canvas / Graphics / Image / Font | ✅（PNG 基线、drawRegion/drawRGB） |
| LCDUI：Form / List / Alert / TextBox / TextField / ChoiceGroup / Gauge / DateField / Ticker | ✅ |
| `lcdui.game`（GameCanvas / Sprite / TiledLayer / LayerManager） | ✅（碰撞为包围盒） |
| RMS（`RecordStore` / `RecordEnumeration`） | ✅（过滤器与比较器未回调） |
| media：Tone（TTL）/ WAV | ✅ |
| media：MIDI / 视频 | ❌ 未实现，`getControl("MIDIControl")` 返回 null |
| `Connector` / `HttpConnection` | 不实现，调用立即抛 `IOException` |
| M3G / 厂商 3D / 蓝牙 / FileConnection | 不做（v1） |

## 首批验证目标

本地样本（`.tmp/roms`，sha256 前 12 位）：

| 样本 | 类版本 | 平台档案 | 状态 |
|---|---|---|---|
| 彩虹城堡1-七彩宝石篇（`a0d153bc06d8`） | 45.3 | SonyEricssonS700 | 标题画面 ✅，加载循环未推进（M6） |
| 彩虹城堡2-魔界双星篇（`2d871f9ccb28`） | 48.0 | SonyEricssonS700i | 启动即缺 RMS 记录（M6） |
| 彩虹城堡3-命运的征程（`f432cba0fa78`） | 48.0 | SonyEricssonW900i | 静态画面（M6） |
| FlappyPlane（MIT，本地编译 `flappy-plane.jar`） | 52.0 | 默认 SonyEricsson | 菜单 ✅、开局 ✅、管道滚动/得分 ✅、碰撞 ✅、Time left 倒计时 ✅（补丁后完整可玩） |
| MaxFPS Test（MIT，本地编译） | 52.0 | 默认 SonyEricsson | 运行 ✅，黑底白字显示 `FPS: 1982.33 (0.53 ms)` |
| HelloME（Apache-2.0，本地编译） | 52.0 | 默认 SonyEricsson | 运行 ✅，Form 标题 `Hello ME`、软键 `Hello`/`Exit` |
| Shooter（MIT，原 JAR 无 MIDlet 清单，本地补清单） | 48.0 | 默认 SonyEricsson | 运行 ✅，List 菜单；FIRE 选 New Game → `LEVEL 1 THE BEGINNING` 开局画面 |
| SudokuJ2ME（MIT，原 JAR） | 48.0 | 默认 SonyEricsson | 运行 ✅，数独棋盘、题面数字、底部 1–9 计数；方向键/确认键可操作 |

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

1. 字体用内置位图字体，字形与真机不同（度量对齐，字形可能不一致）。
2. `long` 用 hi/lo 双槽与 `DataView` 组合运算，语义对齐 JVM 栈，极端密集的 long 运算比真机慢。
3. TTL 用 Web Audio 方波合成，与设备声音芯片音色不同；MIDI 未实现。
4. 屏幕尺寸按设备档案，游戏自绘分辨率不做像素级「真机自适应」。
5. 无 JSR-75/82/120/135 完整能力，`Connector` 只保留形状、调用立即失败。
6. 不做 OTA 安装、签名校验与权限域；所有套件按 untrusted 处理。
7. GC 语义由 JS 引擎决定：`finalize()` 不调用；`WeakReference` 直接用 JS `WeakRef`（宿主没有时退化为强引用）。
8. 首批目标会访问已失效的移动网关（`http://10.0.0.172:80`、`3gnpc.com`），联网类功能不可用。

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

截图只写入 `.tmp/shots/`（含商业素材，不入库）。已修掉的问题：MIDlet 包名、
`ifnull` / `ifnonnull`、`String.getBytes()`、`Image.getGraphics()`、内存版 RMS、
`Class.getResourceAsStream`、`long` 双槽与 `System.currentTimeMillis`、
`DataInputStream.read([B)` / `readUTF`、`Image.createImage(String)`。

### 稳定性

- 60 秒加速长跑（约 2340 万条指令 / 2.3 万切片）：堆内存 16–21 MB 间波动，无 OOM、无线程泄漏；
- 30 分钟加速长跑：**7.34 亿条指令 / 73.4 万切片**，堆内存 20–47 MB（随游戏对象分配上升，Java 堆不做标记清扫），线程稳定 2 个，无 OOM、无未捕获异常；
- 触摸方向键长按 400ms 后以 100ms 间隔重复；
- `pnpm test` 含真实 JAR 冒烟（`.tmp` 缺失时跳过）。

## 已知偏差（当前实现）

- RMS 记录只存在内存中，刷新页面即丢失（持久化按 M5 实现）；记录库/记录缺失时会按规范
  抛 `RecordStoreNotFoundException` / `InvalidRecordIDException`（原生方法已能抛 Java 异常）；
- 真实 JAR 在首次启动时没有存档记录：彩虹城堡 2 打开 `config` / `member` 记录库失败后，
  `ad.c` 捕获并返回 null，随后 `DataInputStream.readUTF` 抛 `NullPointerException`；
  原生流已改为抛 **Java NPE**（而不是 JS 错误），游戏能捕获并结束线程。要继续进入游戏需要初始存档（M5）；
- `Thread.start()` 已能让 `run()` 在 `runSlice` 中执行，`sleep` / `isAlive` / `interrupt` /
  `join` 有基本语义；事件线程尚未引入，`join` 只在 `runSlice` 内阻塞；
- `System.gc()` 与 `Runtime.freeMemory/totalMemory/maxMemory` 是固定值占位；
- `long` 用 hi/lo 双槽，超过 2⁵³ 的乘法和常量会损失精度（ADR-0007）。
