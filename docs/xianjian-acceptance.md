# 仙剑奇侠传 端到端验收

本文件记录「仙剑奇侠传」（`pal.GameMIDlet`，七彩宝石篇）在本模拟器里的实际运行结果。

## 结论

| 项 | 结果 |
| --- | --- |
| JAR 解析 / 套件识别 | ✅ 通过 |
| MIDlet 构造与 `startApp` | ✅ 通过 |
| 图片资源解码 | ✅ 通过（资源是 **GIF**，不是 PNG） |
| 标题画面 | ✅ 通过 |
| 按键事件 | ✅ 通过 |
| 主菜单 | ✅ 通过（五项竖排、选中项高亮） |
| 装载地图 | ✅ 通过 |
| **进入游戏剧情场景** | ✅ **通过**（客栈室内场景 + 人物 + 对话框中文） |
| 运行帧率 | ✅ 浏览器里稳定 60 FPS |

复现命令：

```bash
# Node 里跑完整流程，导出四阶段截图 + 报告（产物在 .tmp/e2e/）
node scripts/e2e-acceptance.mjs .tmp/roms/仙剑奇侠传.jar
```

自动化用例：`packages/midp/test/real-jars.test.ts` 的
「仙剑奇侠传 能进入游戏剧情场景」（直接跑完 标题 → 菜单 → 装载 → 剧情）。

## 实际运行截图

标题页：

![标题页](screenshots/xianjian-title.png)

主菜单（浏览器，中文正常）：

![主菜单](screenshots/xianjian-menu-web.png)

装载地图：

![装载地图](screenshots/xianjian-loading.png)

**游戏剧情场景**（浏览器，中文对话正常显示「李大娘：李逍遥你皮痒啊？敢说老娘是…」）：

![游戏场景](screenshots/xianjian-gameplay.png)

## 操作序列（反编译得出，非猜测）

游戏的状态机在 `pal/b.for(int)` 里，`switch (for)` 的 1..8 分别对应不同界面：

| 界面 | 阻塞方法 | 退出条件 | 对应按键 |
| --- | --- | --- | --- |
| 标题页 | `pal/b.a(Image,Image)` | `for == 8`，`case 8` 判断 `int_ != 0` | 任意键 |
| 主菜单 | `pal/b.a(String[],Image,Image)` | `for == 3`，`case 3` 内 `lookupswitch(int_)` | 左右选择，**左软键**退出 |
| 阻塞等键 | `pal/d.char(int)` | `U == key` | 指定键 |

主菜单的确认分支里有一条 `if (for == 3) goto end`，所以在该界面里「确认」是
被游戏显式忽略的——这是游戏自身的设计，不是模拟器缺陷。

## 定位过程中修掉的问题

这份 ROM 暴露并修掉了八个问题，全部是通用缺陷：

1. **`Canvas` 游戏动作常量写错**
   原来写成连续的 `UP=1/DOWN=2/LEFT=3/RIGHT=4/FIRE=5`，MIDP 2.0 规范是
   `UP=1/LEFT=2/RIGHT=5/DOWN=6/FIRE=8`（`GameCanvas.getKeyStates()` 的位就是
   `1<<action`）。游戏用 `getGameAction(key) == 8` 判断确认键，错值导致按键完全无反应。

2. **原生方法失败抛 JS 异常，绕过 MIDlet 的 `try/catch`**
   游戏对 `Image.createImage` 包了 `catch (Exception)` 并把结果降级成 `null`。
   现在统一抛 Java 异常（`IllegalArgumentException` / `IOException` / `NullPointerException`）。

3. **`Canvas.serviceRepaints()` 是阻塞式等键的让出点**
   空实现会让 `while (U == key) { repaint(); serviceRepaints(); }` 永远等不到按键，
   还会被 `MAX_STEPS` 误判成死循环。

4. **忙等会把宿主帧循环整个卡死**
   即使把 `serviceRepaints` 当让出点，整段忙等仍发生在一次 `runSlice` 里，
   浏览器 FPS 直接掉到 0。现在单次 `runSlice` 超过 200 次让出就令线程 sleep 16ms，
   `runSlice` 自然返回，宿主继续出帧。

5. **Java 执行中嵌套调用 Java 会破坏线程状态**
   让出点需要在栈非空时同步跑 `paint` / `keyPressed`。原来的 `invokeVirtual`
   强制把 `activeThread` 切成 0 且不还原，外层 `runSlice` 就找不到帧
   （报「没有可执行帧」）。新增 `invokeNested`。

6. **资源是 GIF**
   111 个 `.png` 资源里只有 1 个是真 PNG，其余是 `GIF89a`。新增
   `packages/midp/src/gif.ts`（完整 GIF87a/89a：调色板、LZW、隔行、透明、多帧）。

7. **`Canvas.repaint(int,int,int,int)` 缺失**
   MIDP 的脏矩形重绘，游戏进剧情后大量调用。

8. **中文双宽度量**
   `TextPainter.charWidth` 对非 ASCII 返回 12px（拉丁 6px 的 2 倍），
   `height()` 同步返回 12，游戏按这两个值算列距与行距，菜单才不会挤成一团。

另外补齐：`multianewarray`、`ByteArrayInputStream.skip/read([B)`、
`Image.createRGBImage`、`Image.getRGB`、`Canvas.getKeyCode`。

## 环境差异说明

Node 环境没有 DOM，装不了 `TextPainter`，所以 `scripts/e2e-acceptance.mjs`
导出的截图里中文会渲染成 `?`（走内置 5×7 点阵兜底）。浏览器宿主装了
Canvas2D 渲染器，中文正常——`docs/screenshots/xianjian-gameplay.png` 是浏览器里的真实画面。

## 样本说明

`仙剑奇侠传.jar` 是本地商业 ROM，**不入库**。相关用例在文件缺失时自动跳过
（`it.skipIf(!existsSync(...))`），CI 不依赖它。
