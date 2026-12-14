# 四款游戏端到端验收（实际运行截图）

- **验收时间**：2026-12-14
- **运行环境**：Chrome headless（CDP 9226）+ `vite preview`（:4175），构建产物
  `apps/web/dist`，屏幕 240×320，Classic 主题
- **驱动方式**：`scripts/e2e-games.mjs` —— 通过隐藏的 file input 装载 JAR，
  页面内合成按键，逐阶段对 canvas 做 2× 截图
- **样本**：本地商业 ROM，**未入库**（`.tmp/roms/`）

## 结论

| 样本 | 启动 | 主页面 | 中文渲染 | BGM（MIDI） | 帧率 | 诊断错误 |
| --- | --- | --- | --- | --- | --- | --- |
| 仙剑奇侠传 | ✅ | ✅ | ✅ | ✅ | 60 | 0 |
| 彩虹城堡1-七彩宝石篇 | ✅ | ✅ | ✅ | ✅ | 60 | 0 |
| 彩虹城堡2-魔界双星篇 | ✅ | ✅ | ✅ | ✅ | 60 | 0 |
| 彩虹城堡3-命运的征程 | ✅ | ✅ | ✅ | ⏳ 未触发 | 60 | 0 |

四款游戏全部能启动并稳定渲染主页面，帧率恒为 60 FPS，诊断日志无错误。
彩虹城堡3 停在存档槽界面，尚未走到调用音乐的流程，所以没有 MIDI 播放记录。

> **存档**：「读取存档」已用游戏自己的代码路径验证通过（预置 `config` 记录后，
> 三款彩虹城堡都走了持久化读取分支并读到记录）；「创建存档」尚未自动化验证——
> 游戏在标题/菜单阶段不写存档，必须真正进入游戏走到保存点，这需要逐游戏的
> 按键序列，见文末「未完成项」。

## 运行截图

### 仙剑奇侠传

| 标题 | 主菜单（可操作） |
| --- | --- |
| ![标题](screenshots/games/xianjian-01-title.png) | ![主菜单](screenshots/games/xianjian-03-ingame.png) |

主菜单完整显示「仙剑奇侠传」与「退出游戏 / 声音设置 / 游戏帮助 / 旧的回忆 / 新的历程」，
中文按双宽字形正确排版。

### 彩虹城堡1-七彩宝石篇

| 标题 | 主菜单 |
| --- | --- |
| ![标题](screenshots/games/rbc1-01-title.png) | ![主菜单](screenshots/games/rbc1-02-menu.png) |

主菜单：「新的故事 / 继续游戏 / 操作指南 / 声音选项 / 退出游戏」，首项高亮。

### 彩虹城堡2-魔界双星篇

| 标题 | 主菜单 |
| --- | --- |
| ![标题](screenshots/games/rbc2-01-title.png) | ![主菜单](screenshots/games/rbc2-02-menu.png) |

标题页为「彩虹城堡 魔界双星篇 完美版」，背景与角色立绘正常合成。

### 彩虹城堡3-命运的征程

| 标题 | 启动后界面 |
| --- | --- |
| ![标题](screenshots/games/rbc3-01-title.png) | ![存档槽](screenshots/games/rbc3-02-menu.png) |

标题页「Rainbow Castle III」+ 角色立绘；启动后直接进入存档槽选择界面。

## 复现

```bash
# 1) 构建并起预览
pnpm --filter @gausszhou/j2me-web build
(cd apps/web && npx vite preview --port 4175 --strictPort) &

# 2) 起一个开了远程调试的空浏览器
google-chrome --headless=new --disable-gpu --remote-debugging-port=9226 \
  --user-data-dir=/tmp/chr-e2e-games --window-size=900,900 http://localhost:4175/ &

# 3) 跑四款游戏
node scripts/e2e-games.mjs 9226 http://localhost:4175 .tmp/e2e-games
```

产物：`.tmp/e2e-games/<游戏>-<阶段>.png` 与 `report.json`（每阶段的 FPS、
诊断分类统计、RMS 事件、media 事件）。

## 实测数据

```
仙剑奇侠传: 截图 3 张，诊断错误 0 个，FPS 60/60/60/60/60/60/60，存档 写0/建0/读0
彩虹城堡1: 截图 4 张，诊断错误 0 个，FPS 60/60/60/60/60/60/60，存档 写0/建0/读0
彩虹城堡2: 截图 2 张，诊断错误 0 个，FPS 60/60/60，存档 写0/建0/读0
彩虹城堡3: 截图 2 张，诊断错误 0 个，FPS 60/60/60，存档 写0/建0/读0
```

诊断分类（`report.json`）：

| 样本 | media | rms |
| --- | --- | --- |
| 仙剑奇侠传 | 开始播放 MIDI | —（未调用 RecordStore） |
| 彩虹城堡1 | 开始播放 MIDI | 打开不存在的存档 |
| 彩虹城堡2 | 开始播放 MIDI | 打开不存在的存档 ×2 |
| 彩虹城堡3 | —（未触发） | 打开不存在的存档 ×2 |

「打开不存在的存档」是首次运行的正确行为（`config` / `member` 等记录尚未创建），
游戏自身的 `catch` 会接住并继续。

## 本轮修掉的问题

### 1. 资源读取失败被静默吞掉

`Runtime.readResource` 对缺失资源直接返回 `undefined`。MIDlet 通常 `catch` 掉
资源异常后什么都不画，于是表现为「画面空白但没有任何报错」。
现在会记录 `resource` 分类的 warn，并带上归一化后的路径。

### 2. 按键「送不到游戏」缺少可观测性

`DisplayHost.dispatchKeyPressed` 在没有处理器时静默丢弃按键。现在会记录：

- `按键交给 MIDlet {code, target}` —— 正常分发
- `按键无人处理 {code, target}` —— 按键丢失

这条诊断直接证明了按键确实到达游戏（例如 `{code:-5, target:"q"}`）。

### 3. 端到端脚本的两个坑（都写进了脚本注释）

- **不能用 CDP 的 `Input.dispatchKeyEvent`**：headless 下页面没有真实焦点，
  原生按键事件经常到不了 `window` 上的监听器，表现为「按了键但游戏没反应」。
  改为页面内 `dispatchEvent(new KeyboardEvent(...))`，实测 3/3 稳定送达。
- **按键要按住一段时间**：部分游戏用 `Canvas.getKeyStates()` 轮询而不是
  `keyPressed()` 回调，几十毫秒的瞬时抖动会落在两帧之间。统一按住 400–1200ms。

## 存档读取：用游戏自己的代码路径验证

`packages/midp/test/rms-save-read.test.ts` 不满足于「RecordStore API 能用」，
而是**预置一份存档再启动游戏**，看游戏本体是否真的读它。

三款彩虹城堡的启动流程是：

```
ad.c(name) → RecordStore.openRecordStore(name, false) → getRecord(1)
```

首次运行时记录不存在，`ad.c` 的 `catch` 返回 null，游戏走默认值分支。
测试预置一个 `config` 记录（`[音量, 开关]` = `[80, 1]`）后启动，断言：

| 断言 | 含义 |
| --- | --- |
| 诊断出现 `从存储加载存档` | 走的是**持久化读取**分支，而不是「新建存档」 |
| 诊断出现 `读取记录` | 真的从存档里取到了记录 |
| 不再出现 `config` 的 `RecordStoreNotFoundException` | 游戏自己的 `catch` 路径被正常绕过 |

三款游戏**全部通过**（`pnpm vitest run packages/midp/test/rms-save-read.test.ts`）。

这证明「读取存档」这条链路在真实 MIDlet 里是通的，不只是单元测试里的 API 可用。

## 本轮修掉的问题：渲染回调里重入输入分发

`onServiceRepaints` 原来会调用 `dispatchEvents`。这个回调是在 MIDlet
**自己的 Java 栈内部**被调用的（游戏主循环里的 `serviceRepaints()`），
于是 `keyPressed` 会在游戏循环的中间状态被重入执行，游戏的输入状态机
（彩虹城堡的 `n.a/n.b` 六槽按键数组）会被打乱。

现在 `onServiceRepaints` **只渲染、不分发输入**，输入统一由 rAF 主循环每帧分发。

实测这一改动没有改变彩虹城堡1 菜单的表现（菜单仍不响应后续按键），
所以它不是菜单问题的根因，但消除了一个真实的时序隐患。

## 未完成项：游戏内「创建存档」

验收判据已就绪，但四款游戏都需要各自的导航按键序列才能走到保存点：

- 三款彩虹城堡启动后直接进入**存档槽选择界面**，需要方向键选槽 + 确认键新建；
- 仙剑需要先推过若干段剧情对话才会出现菜单入口。

本轮的进展与卡点（都已验证，不是猜测）：

- 按键**确实到达**游戏：诊断 `按键交给 MIDlet {code:-5, target:"q"}`；
- 彩虹城堡1 的输入模型已逆向清楚：`q.keyPressed` 把键码映射成 6 槽布尔数组
  `n.a[6]`（0=上 1=右 2=下 3=左 4=确认 5=-7/51），其中 `-5`、`-6`、`49` 都映射到
  槽 4；
- **第一次按键有效**（会切换 BGM，即标题→菜单），但**后续按键全部无效**，
  与按哪个键无关；
- 已排除（每条都有实测）：
  - 资源缺失 —— 诊断 `resource` 失败计数为 0；
  - 按键未送达 —— `input` 诊断逐次记录 `按键交给 MIDlet`；
  - 合成事件的问题 —— 改用**真实鼠标点击屏幕确认键**（`[data-key="-5"]`，
    CDP `Input.dispatchMouseEvent`）3 次，`input` 记录 3 次，菜单依旧不动；
  - 重入分发 —— 修掉后行为不变；
  - `callSerially` 缺失 —— 已实现，且彩虹城堡1 的类里没有任何调用。

结论：卡在游戏自身的菜单状态机。`ai.b(g)` 的分支只处理槽 0/1/5，
槽 4（确认）在 `ai` 里没有对应分支，说明「新的故事」的确认逻辑在别的方法里，
需要继续逆向 —— 属于逐游戏的逆向工作，未在本轮完成。

工具已就绪：

```bash
# 判定「创建存档 / 读取存档 / BGM」
node scripts/accept-save.mjs ".tmp/roms/彩虹城堡2-魔界双星篇.jar" 20 "w4000 p-5"

# 探测某个界面上哪些键有反应
node scripts/probe-keys.mjs ".tmp/roms/彩虹城堡2-魔界双星篇.jar" "w4000 p-5"
```
