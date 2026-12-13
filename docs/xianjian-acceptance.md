# 仙剑奇侠传 端到端验收报告

样本：`仙剑奇侠传.jar`（`pal.GameMIDlet`，七彩宝石篇，CLDC-1.0 / MIDP-2.0，类版本 45.3）
运行环境：Chromium（headless）→ `apps/web` 构建产物 → `vite preview`

> `仙剑奇侠传.jar` 是本地商业 ROM，**不入库**。下列用例在文件缺失时自动跳过。

## 结论

**游戏可以正常运行到剧情场景，全程 60 FPS，无未捕获异常。**

| 项 | 结果 | 证据 |
| --- | --- | --- |
| JAR / 套件解析 | ✅ | MIDlet 名 `仙剑奇侠传`、`pal.GameMIDlet` 正确识别 |
| 启动与生命周期 | ✅ | `startApp` 进入，游戏线程 `pal/d` 常驻 |
| 图片资源解码 | ✅ | 资源实为 **GIF89a**（111 个 `.png` 里只有 1 个真 PNG） |
| 标题画面 | ✅ | 下图 1 |
| 按键事件 | ✅ | 确认键过标题页 |
| 主菜单 | ✅ | 下图 2、3（左右选择改变高亮） |
| 装载地图 | ✅ | 下图 4 |
| 剧情场景 + 中文对话 | ✅ | 下图 5、6 |
| 帧率 | ✅ | 7 个阶段各 60 FPS；30 秒长跑最低 **60** FPS |
| 异常 | ✅ | 诊断事件 60 条，`error` **0** 条 |

## 实际运行截图

以下截图均由 `scripts/e2e-browser.mjs` 在一次连续会话中自动采集，
裁切自 canvas 区域（2× 缩放）。

**1. 标题页**

![标题页](screenshots/xianjian-title.png)

**2. 主菜单**（选中项「新的历程」红色高亮）

![主菜单](screenshots/xianjian-menu.png)

**3. 按右键后高亮移到「退出游戏」**——验证菜单是左右选择

![菜单右移](screenshots/xianjian-menu-right.png)

**4. 装载地图**

![装载地图](screenshots/xianjian-loading.png)

**5. 剧情场景**

![剧情场景 1](screenshots/xianjian-story-1.png)

**6. 剧情对话**（`李大娘：喷你娘也是跟你爹一个样儿。`）

![剧情对话](screenshots/xianjian-story-2.png)

## 实测数据

| 阶段 | FPS | 状态栏 |
| --- | --- | --- |
| 标题页 | 60 | 仙剑奇侠传 |
| 主菜单 | 60 | 仙剑奇侠传 |
| 菜单右移 | 60 | 仙剑奇侠传 |
| 装载地图 | 60 | 仙剑奇侠传 |
| 剧情对话 1 | 60 | 仙剑奇侠传 |
| 剧情对话 2 | 60 | 仙剑奇侠传 |
| 30 秒长跑后 | 60 | 仙剑奇侠传 |

- 30 秒稳定性长跑：30 个采样，**最低 60 FPS**
- 诊断事件：`{ total: 60, by: { display: 1, yield: 59 }, errors: [] }`
  ——`yield` 是忙等循环正常交还控制权，不是异常

## 复现方式

```bash
# 1) 构建并起预览服务
pnpm --filter @gausszhou/j2me-web build
pnpm --filter @gausszhou/j2me-web preview --port 4173

# 2) 把 ROM 放到 dist（本地验证用，dist 已在 gitignore）
cp .tmp/roms/仙剑奇侠传.jar apps/web/dist/xianjian.jar

# 3) 远程调试模式启动 Chrome
google-chrome --headless=new --remote-debugging-port=9222 \
  --user-data-dir=/tmp/chr-e2e "http://localhost:4173/?jar=/xianjian.jar"

# 4) 跑验收
node scripts/e2e-browser.mjs 9222 http://localhost:4173 .tmp/accept
```

自动化用例（Node，无需浏览器）：

```bash
pnpm vitest run packages/midp/test/real-jars.test.ts
```

其中「仙剑奇侠传 能进入游戏剧情场景」会完整跑
标题 → 主菜单 → 装载地图 → 客栈剧情，并断言画面色彩数 ≥ 30、主循环线程存活。

## 操作序列（反编译得出，不是试出来的）

游戏状态机在 `pal/b.for(int)`，`switch (for)` 的 1..8 对应不同界面：

| 界面 | 阻塞方法 | 退出条件 | 按键 |
| --- | --- | --- | --- |
| 标题页 | `pal/b.a(Image,Image)` | `for == 8`，`case 8` 判 `int_ != 0` | 任意键 |
| 主菜单 | `pal/b.a(String[],Image,Image)` | `for == 3`，`case 3` 内 `lookupswitch(int_)` | 左右选择，**左软键**退出 |
| 阻塞等键 | `pal/d.char(int)` | `U == key` | 指定键 |

主菜单的确认分支里有一条 `if (for == 3) goto end`，说明在该界面里「确认」是
游戏自己**故意忽略**的——这是原设计，不是模拟器缺陷。

## 为跑通它修掉的问题

这份 ROM 是排查中受益最大的样本，一共暴露并修掉八个通用缺陷：

1. **`Canvas` 游戏动作常量写错**
   原为连续的 `UP=1/DOWN=2/LEFT=3/RIGHT=4/FIRE=5`；MIDP 2.0 规范是
   `UP=1/LEFT=2/RIGHT=5/DOWN=6/FIRE=8`（`GameCanvas.getKeyStates()` 的位即
   `1<<action`）。游戏用 `getGameAction(key) == 8` 判确认键，错值导致按键完全无反应。

2. **原生方法失败抛 JS 异常，绕过 MIDlet 的 `try/catch`**
   游戏对 `Image.createImage` 包了 `catch (Exception)` 并降级成 `null`。
   现在统一抛 Java 异常（`IllegalArgumentException` / `IOException` / `NullPointerException`）。

3. **`Canvas.serviceRepaints()` 是阻塞式等键的让出点**
   空实现会让 `while (U == key) { repaint(); serviceRepaints(); }` 永远等不到按键，
   还会被 `MAX_STEPS` 误判成死循环。

4. **忙等会把宿主帧循环整个卡死**
   即使把它当让出点，整段忙等仍发生在一次 `runSlice` 里，帧率掉到 2–3。
   改为**中止式让出**：单次切片让出超过 4 次即返回宿主，Java 栈原样保留、
   下一帧原地续跑；宿主侧同步渲染按 15ms 节流。

5. **Java 执行中嵌套调用 Java 破坏线程状态**
   让出点需在栈非空时同步跑 `paint` / `keyPressed`；原 `invokeVirtual` 会把
   `activeThread` 切成 0 且不还原，导致外层 `runSlice` 报「没有可执行帧」。
   新增 `invokeNested`。

6. **资源是 GIF**
   新增 `packages/midp/src/gif.ts`：完整 GIF87a/89a 解码（调色板、LZW、
   隔行、透明色、处置方式、多帧取首帧）。

7. **`Canvas.repaint(int,int,int,int)` 缺失**
   MIDP 的脏矩形重绘，进剧情后大量调用。

8. **中文双宽度量**
   `TextPainter.charWidth` 对非 ASCII 返回 12px（拉丁 6px 的 2 倍），
   `height()` 同步返回 12，游戏据此算列距与行距，菜单才不会挤成一团。

另外补齐：`multianewarray`、`ByteArrayInputStream.skip/read([B)`、
`Image.createRGBImage`、`Image.getRGB`、`Canvas.getKeyCode`。

## 关于诊断日志

排查期间加了一套结构化诊断（`packages/j2me/src/Diagnostics.ts`），
记录异常、线程起止、界面切换、资源缺失、解码失败与忙等让出。
浏览器里可用 `window.__j2meDiag.dump()` 取最近 300 条事件，
`window.__j2meDiag.snapshot()` 取结构化数组。

最初的「游戏莫名退出」就是靠它排除的：诊断里 `midlet` 与 `exception`
分类均为 0 条，说明游戏并未退出，只是被打字机效果的对话等待卡在低帧率上。
