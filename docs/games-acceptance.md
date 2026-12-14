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

> **存档创建/读取尚未达成自动化验收。** 判据链路已就绪（RMS 诊断能观测
> 「新建存档 / 写入记录 / 读取记录」），缺的是每个游戏从主菜单走到保存/读取的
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

## 未完成项：存档创建/读取

验收判据已就绪，但四款游戏都需要各自的导航按键序列才能走到保存点：

- 三款彩虹城堡启动后直接进入**存档槽选择界面**，需要方向键选槽 + 确认键新建；
- 仙剑需要先推过若干段剧情对话才会出现菜单入口。

本轮用 Node 侧扫描过按键（`q.keyPressed` 已确认被调用，`target:"q"`），
但菜单项在按键后仍是高亮状态，说明还需要理解 `n.a(boolean,int)` 这条输入队列的
消费时机 —— 属于逐游戏的逆向工作，未在本轮完成。

工具已就绪：

```bash
# 判定「创建存档 / 读取存档 / BGM」
node scripts/accept-save.mjs ".tmp/roms/彩虹城堡2-魔界双星篇.jar" 20 "w4000 p-5"

# 探测某个界面上哪些键有反应
node scripts/probe-keys.mjs ".tmp/roms/彩虹城堡2-魔界双星篇.jar" "w4000 p-5"
```
