# 仙剑奇侠传 端到端验收

本文件记录「仙剑奇侠传」（`pal.GameMIDlet`，七彩宝石篇）在本模拟器里的实际运行结果。

## 结论

| 项 | 结果 |
| --- | --- |
| JAR 解析 / 套件识别 | ✅ 通过（MIDlet 名称、属性、资源全部正确读出） |
| MIDlet 构造与 `startApp` | ✅ 通过 |
| 图片资源解码 | ✅ 通过（资源是 **GIF**，不是 PNG） |
| 标题画面绘制 | ✅ 通过（多色 LOGO 正常渲染） |
| 按键事件 | ✅ 通过（按确认键可从标题页进入主菜单） |
| 主菜单绘制 | ⚠️ 能画出五项，但中文排版与真机有偏差（见「已知偏差」） |
| 进入游戏内场景 | ❌ 未达成（需要在菜单里继续按方向键选择，排版问题修完后验证） |

复现命令：

```bash
# 在 Node 里跑 15 秒并导出逐秒截图 + 报告（产物在 .tmp/e2e/）
node scripts/e2e-acceptance.mjs .tmp/roms/仙剑奇侠传.jar 15
```

自动化用例：`packages/midp/test/real-jars.test.ts` 里的
「仙剑奇侠传 能启动并画出标题画面」。

## 实际运行截图

标题页（`docs/screenshots/xianjian-title.png`）：

![标题页](screenshots/xianjian-title.png)

启动时的致谢画面（`docs/screenshots/xianjian-splash.png`）：

![启动画面](screenshots/xianjian-splash.png)

浏览器里按确认键进入主菜单（`docs/screenshots/xianjian-menu-web.png`）：

![主菜单](screenshots/xianjian-menu-web.png)

## 定位过程中修掉的问题

这份 ROM 是排查中受益最大的一份样本，暴露了五个真问题：

1. **`Canvas` 游戏动作常量写错**
   原来写成连续的 `UP=1/DOWN=2/LEFT=3/RIGHT=4/FIRE=5`，MIDP 2.0 规范是
   `UP=1/LEFT=2/RIGHT=5/DOWN=6/FIRE=8`（`GameCanvas.getKeyStates()` 的位就是
   `1<<action`）。游戏用 `getGameAction(key) == 8` 判断确认键，错值导致按键完全无反应。

2. **原生方法失败抛 JS 异常，绕过了 MIDlet 的 `try/catch`**
   游戏对 `Image.createImage` 包了 `catch (Exception)` 并把结果降级成 `null`，
   我们抛 JS `Error` 会直接崩掉模拟器。现在统一抛 Java 异常
   （`IllegalArgumentException` / `IOException` / `NullPointerException`）。

3. **`Canvas.serviceRepaints()` 是阻塞式等键的让出点**
   游戏写法是 `while (U == key) { repaint(); serviceRepaints(); }`。真机上
   `serviceRepaints` 会刷帧并处理事件队列，属于正常等待；空实现会让它永远等不到按键，
   还会被 `MAX_STEPS` 误判成死循环。现在它是宿主回调 + 重置死循环预算。

4. **Java 执行中嵌套调用 Java 会破坏线程状态**
   上面那个让出点需要在栈非空时同步跑 `paint` / `keyPressed`。原来的
   `invokeVirtual` 强制把 `activeThread` 切成 0 且不还原，外层 `runSlice`
   就找不到帧（报「没有可执行帧」）。新增 `invokeNested` 支持真正的嵌套调用。

5. **资源是 GIF**
   111 个 `.png` 资源里只有 1 个是真 PNG，其余是 `GIF89a`。MIDP 规范只要求 PNG，
   但这类国产游戏依赖厂商扩展。新增 `packages/midp/src/gif.ts` 作为超集支持。

还补了几个通用缺口：`multianewarray`、`ByteArrayInputStream.skip/read([B)`、
`Image.createRGBImage`、`Image.getRGB`、`Canvas.getKeyCode`。

## 已知偏差

主菜单的中文排版和真机不一致：五项菜单横向铺开、每项竖排，字符互相压住。

原因：游戏按「中文双宽」假设排版（列距 22px、行距 10px），而我们的 CJK 渲染字号
必须与内置点阵的 8px 行高对齐，否则会把游戏的菜单行距整体撑乱。真正对齐需要让
`Font` 支持真正的双宽字体度量（`charWidth` 对中文返回 2 倍拉丁宽度，同时
`getHeight()` 保持点阵行高），这属于字体子系统的独立改造。

## 样本说明

`仙剑奇侠传.jar` 是本地商业 ROM，**不入库**。相关用例在文件缺失时自动跳过
（`it.skipIf(!existsSync(...))`），CI 不依赖它。
