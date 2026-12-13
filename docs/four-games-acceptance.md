# 四款游戏端到端验收

验收标准：**进入游戏主页面 → 成功创建存档 → 读取存档 → BGM 正常播放**。

样本（本地商业 ROM，**不入库**，存放在 `.tmp/roms/`）：

| 样本 | 类版本 | MIDlet |
| --- | --- | --- |
| 彩虹城堡1-七彩宝石篇 | 45.3 | `engine.GameMIDlet` |
| 彩虹城堡2-魔界双星篇 | 48.0 | `engine.GameMIDlet` |
| 彩虹城堡3-命运的征程 | 48.0 | `engine.GameMIDlet` |
| 仙剑奇侠传（七彩宝石篇） | 45.3 | `pal.GameMIDlet` |

## 当前状态

| 样本 | 启动 | 主页面 | 创建存档 | 读取存档 | BGM |
| --- | --- | --- | --- | --- | --- |
| 彩虹城堡1 | ✅ | ✅ | ⏳ | ⏳ | ✅ |
| 彩虹城堡2 | ✅ | ✅ | ⏳ | ⏳ | ✅ |
| 彩虹城堡3 | ✅ | ✅（直接进存档槽界面） | ⏳ | ⏳ | ⏳ |
| 仙剑奇侠传 | ✅ | ✅（客栈场景） | ⏳ | ⏳ | ✅ |

⏳ = 能力链路已就绪（RMS 诊断可观测「新建存档 / 写入记录 / 读取记录」），
但还缺每个游戏「从主菜单走到保存/读取」的按键序列。

## 怎么复现

```bash
# 跑两遍：第一遍创建存档，第二遍用同一份存储验证读取
node scripts/accept-save.mjs ".tmp/roms/彩虹城堡2-魔界双星篇.jar" 20 "w4000 p-5 w1500 p-5"

# 探测某个界面上哪些按键有反应（画面变化 / 写记录 / 新建存档）
node scripts/probe-keys.mjs ".tmp/roms/彩虹城堡2-魔界双星篇.jar" "w4000 p-5"
```

判定完全基于诊断日志，不靠人眼：

- `rms: 新建存档` / `rms: 写入记录` → 创建存档
- `rms: 从存储加载存档` + `rms: 读取记录` → 读取存档
- `media: 开始播放 MIDI` → BGM

## 已经打通的链路

### 1. 启动与主页面

三个彩虹城堡与仙剑都能启动、渲染主画面。彩虹城堡2/3 与仙剑已能推进到
游戏内场景或存档槽界面。

### 2. BGM（MIDI）

四个游戏的背景音乐都是 `audio/midi`（`.mid`），原先完全不支持，游戏一片静音。

现在：

- `packages/midp/src/midi.ts` 解析标准 MIDI 文件（format 0/1、可变长量、
  running status、note on/off、program change、CC7 音量、tempo 变化）
- `Player.start()` 识别 `audio/midi`，把解析结果交给宿主
- `BrowserAudio.playMidi()` 用 WebAudio 按时间轴调度，支持循环

实测彩虹城堡2 播放 **650 音符 / 41 秒 / 循环**；彩虹城堡1 同样出声。

### 3. 存档（RMS）

RMS 本来就能用，但不可观测。现在每一步都有诊断：

- `新建存档` / `从存储加载存档`（`openRecordStore`）
- `写入记录`（`addRecord`，含 record id 与字节数）
- `读取记录`（`getRecord`）
- `打开不存在的存档`（正常的「第一次运行」情形）

`RecordEnumeration` 也已真正执行 `RecordFilter` / `RecordComparator`。

## 这次修掉的关键缺陷

### JVM 级错误抛成了 JS 异常（导致「一加载就退出」）

彩虹城堡2 一加载就退出的根因链：

```
aj.a(String, int) 里 b() 在 try 范围之外调用 d.getState()，d 为 null
  → 真机上是可被外层捕获的 NPE
  → 我们抛的是 JS Error，永远进不了 Java 异常表
  → 一个「音乐加载失败」被放大成「游戏直接退出」
```

修复：

- 新增 `Interpreter.raiseJava()`，NPE / 数组越界等 JVM 级错误改为抛 **Java 异常**
  （7 处空指针 + 2 处数组越界），MIDlet 的 `try/catch` 现在真的能接住
- `runSlice` 的线程循环加隔离：未捕获异常**只终止该线程**（JVM 语义），VM 继续跑
- `ByteArrayInputStream([B)V` 收到 `null` 时按 JDK 语义在**构造时**抛 NPE，
  而不是拖到 `read()` —— 时机差异决定 MIDlet 的 catch 能否覆盖

### 防御性编程清理

按要求去掉了静默吞异常：

- 定时任务异常、`destroyApp` 异常不再静默，改为诊断 + `console`
- 新增 `Interpreter.traceCaughtExceptions`：可观察**被 MIDlet 捕获的异常**，
  这是定位「莫名退出」的关键工具（默认关闭避免热循环刷屏）

## 后续：为什么「存档」还没自动跑通

三款彩虹城堡都在启动后直接进入**存档槽界面**（彩虹城堡3 的空槽截图见
`docs/screenshots/` 之外的 `.tmp/rb3.png`），此时需要按方向键选中槽位、
确认键新建。仙剑则需要先推过若干段剧情对话才出现菜单入口。

这两个动作都是**游戏自己的 UI 流程**，与模拟器能力无关；需要为每个游戏标注
一份按键序列，再用 `accept-save.mjs` 固化。工具已经就绪，缺的是每款游戏的
导航脚本。
