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
| 主菜单绘制 | ✅ 通过（五项竖排清晰可读，选中项高亮） |
| 进入游戏内加载 | ✅ 通过（按确认键后显示「正在装载游戏中...」） |
| 进入游戏内场景 | ❌ 未达成（装载后画面全黑，见「未达成」） |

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

继续按确认键，进入「正在装载游戏中」的加载画面（`docs/screenshots/xianjian-loading.png`）：

![装载中](screenshots/xianjian-loading.png)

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

## 未达成：装载后卡在黑屏

从主菜单选「新的历程」后会显示「正在装载游戏中...」，随后画面全黑且 FPS 掉到 0。

线上排查结果：游戏线程停在 `pal/b.a(Ljava/lang/String;IIIILpal/e;)I` 与
`pal/b.a([Ljava/lang/String;Ljavax/microedition/lcdui/Image;Ljavax/microedition/lcdui/Image;)I`
里的 `repaint()/serviceRepaints()` 忙等循环上，说明它还在等待下一次输入或某个
尚未满足的状态，而不是抛异常。

### 已经查到哪一步

按键链路是：

```
Canvas.keyPressed(int)
  └─ pal/c.keyPressed → pal/c.if(key) 转换键码 → pal/d.a(int)
       ├─ pal/b.for(int)       // 主状态机：switch (for) { 1..8 }
       └─ pal/d.byte(int)      // switch (U) { 1..5 }
```

- 主菜单由 `pal/b.a(String[] items, Image bg, Image sel)` 驱动：它设 `for = 3`，
  然后 `while (for == 3) { repaint(); serviceRepaints(); }`，返回时读 `ao` 作为选中项。
- 但 `pal/b.for(int)` 里的 `switch (for)` **只有 1..8 的 case，没有 3**，
  `for == 3` 会落到 `default`，什么都不改 —— 也就是说光靠 `for(int)` 退不出主菜单。
- 另一条路径 `pal/d.byte(int)` 用 `switch (U)`，`U` 由 `pal/b.char(int)` 设置。
  但静态反编译里没有找到从 `keyPressed` 到 `char(int)` 的调用，`U` 很可能一直停在
  初值，于是「确认」无法生效。

结论：还需要确认 `U` 的真实赋值者（可能在 `pal/b` 的其它 `char` 重载或被
`pal/d` 的某个未读到的方法里）。

### 目前查到的确切事实

按键链路是通的，映射也对，并且能观察到菜单高亮随按键变化：

```
Canvas.keyPressed(int)
  └─ pal/c.keyPressed → pal/c.if(int) 转换 → pal/d.a(int)
       ├─ pal/b.for(int)   // int_ = key; if (getGameAction(key) == 8) int_ = -7
       └─ pal/d.byte(int)  // 按内部码 U 分发
```

游戏里有**三个**不同的阻塞等待方法，都是用 `repaint() + serviceRepaints()` 忙等：

| 方法 | 等待条件 | 用途 |
| --- | --- | --- |
| `pal/b.a(Image, Image)` | `while (for == 8)` | 标题页等按键 |
| `pal/b.a(String[], Image, Image)` | `while (for == 3)` | 菜单（五项竖排） |
| `pal/d.char(int)` | `while (U == key)` | 阻塞式等指定键 |

而 `pal/b.for(int)` 里的 `switch (for)` 只有 **1..8 的 case，没有 3**，
`for == 3` 会落到 `default`，什么都不改；确认分支里还有一条
`if (for == 3) goto end` 会显式跳过。

所以 `for == 3` 的那个循环**不是靠按键退出的**，它要靠另一条路径 ——
`pal/d.byte(int)` 用内部码 `U` 分发，而 `U` 由 `pal/d.char(int)` 设置；
`char(int)` 的调用者全是场景切换方法（`pal/d.k()`、`goto()`、`c()`、`int()`）。

也就是说：游戏需要主动进入「`char(key)` 挂起等待」状态，按键才有意义。
当前卡在 `for == 3` 的循环里，还没走到那一步。

### 踩过的弯路（记录以免重复）

javap 反汇编里的 `#26`、`#25` 是**按类编号的常量池索引**，`pal/b` 的字段索引
在 `pal/d` 里指向完全不同的字段。跨类比对索引曾得出「确认键被 aq 挡住」的错误
结论，实际 `aq` 是「当前在子菜单里」的标志（由 `pal/d.j()` 声音设置菜单置位）。
正确做法是在同一个类的反汇编里比对，或用 `javap -v` 确认 `Fieldref` 的全名。

## 字体度量说明

主菜单能正确排版依赖于「中文双宽」：`TextPainter.charWidth` 对非 ASCII 返回 12px
（拉丁 6px 的 2 倍），`height()` 同步返回 12，游戏按这两个值算列距与行距。
早期版本用 8px（与内置点阵一致）会让菜单挤成一团，用 10px 会撑乱行距。

## 样本说明

`仙剑奇侠传.jar` 是本地商业 ROM，**不入库**。相关用例在文件缺失时自动跳过
（`it.skipIf(!existsSync(...))`），CI 不依赖它。
