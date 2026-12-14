# MIDP 2.0 规范用例：Canvas / Display（第二版，已对照 JSR-118 Javadoc）

> 依据：JSR-118 Javadoc（MIDP 2.0）。来源页：
> [Canvas](https://docs.oracle.com/javame/config/cldc/ref-impl/midp2.0/jsr118/javax/microedition/lcdui/Canvas.html)、
> [Display](https://docs.oracle.com/javame/config/cldc/ref-impl/midp2.0/jsr118/javax/microedition/lcdui/Display.html)、
> [Alert](https://docs.oracle.com/javame/config/cldc/ref-impl/midp2.0/jsr118/javax/microedition/lcdui/Alert.html)。
> 写法约束：用例是对规范的改写，不引用原文；断言只针对规范明确要求的行为，「规范未明确」的不断言。

## 第一版的三处修正

1. **DISPLAY-001 的跨对象顺序不是规范明确要求的。** Javadoc 只规定 `showNotify` 在 Canvas 可见前调用、`hideNotify` 在移除后调用，没有规定「旧对象 hide 必须先于新对象 show」。因此改为分别断言各自的时机。
2. **CANVAS-006 的「合并为一次 paint」不是规范要求。** 规范写的是 `repaint` 「may result in」之后调用 `paint`，没有要求合并。改为只断言最终会调用 `paint`。
3. **DISPLAY-002 的「setCurrent 后立即 getCurrent」不成立。** `setCurrent` 的生效可能延迟，规范明确说 `getCurrent` 在 `setCurrent` 后短时间内通常不等于刚设置的对象。断言必须等事件派发之后再做。

## 第四版的一处修正

**MIDP-CANVAS-005 原先写「非法 keyCode 抛 IllegalArgumentException」，这是错的。**

查 JSR-118 的 `Canvas` Javadoc：`getGameAction` 对没有关联游戏动作的键码
**返回零**，并没有要求抛异常。（抛异常的是反向的 `getKeyCode`：传入不是游戏
动作的值才抛 `IllegalArgumentException`。）用例本来就只断言「返回 0」，
错的是文档表述，已改正并把该条标为已实现。

## 用例

| ID | 规范依据（Javadoc 方法） | 规范要求（改写） | 可测断言 | 类型 | 覆盖 |
|---|---|---|---|---|---|
| MIDP-DISPLAY-001 | `Canvas.showNotify` / `hideNotify` | 可见时调用 `showNotify`，移除后调用 `hideNotify` | 新 Canvas 在 `paint` 之前收到 `showNotify`；旧 Canvas 被移除后收到 `hideNotify` | 必须 | 已有（`切换 current 时调用 hideNotify / showNotify`），按上面修正拆分 |
| MIDP-DISPLAY-002 | `Display.setCurrent` / `getCurrent` | 切换请求可能延迟生效；派发后 `getCurrent` 返回刚设置的对象 | 等待事件派发后，`getCurrent() === 设置的对象` | 必须 | 新增 |
| MIDP-DISPLAY-003 | `Display.callSerially` | 每次调用的 `run()` 恰好执行一次，按请求顺序执行；`callSerially` 不阻塞等待 `run` | 多次调用后 `run` 各执行一次，顺序与请求一致；调用本身立即返回 | 必须 | 已有（`排队的 Runnable 在 dispatchSerial 时执行`），需补「恰好一次」与顺序 |
| MIDP-DISPLAY-004 | `Display.numColors` / `isColor` | 黑白设备 `numColors()` 为 2；`numColors` 对应颜色数（彩色）或灰阶数（非彩色） | 只断言黑白设备值为 2；其他值与 `isColor` 自洽即可 | 必须（仅黑白） | 新增 |
| MIDP-DISPLAY-005 | `Display.setCurrent(Alert, Displayable)` | `nextDisplayable` 不能为 null，也不能是 Alert；否则抛异常 | 传 null 抛 `NullPointerException`；传 Alert 抛 `IllegalArgumentException` | 必须 | 新增 |
| MIDP-DISPLAY-006 | `Display.setCurrent(Alert, Displayable)` + `Alert` 的 Commands and Listeners | 仅当 Alert 保留默认监听器时，关闭后自动显示 `nextDisplayable`；应用设置了自己的监听器则不自动跳转 | 默认监听器下关闭 → `getCurrent() === next`；自定义监听器下关闭 → 不自动切换 | 必须 | 新增 |
| MIDP-DISPLAY-007 | `Display.setCurrent(Alert, Displayable)` | 调用立即返回，不论超时值或是否模态 | 调用返回后 Alert 尚未被移除（超时前） | 必须 | 新增 |
| MIDP-CANVAS-001 | `Canvas.keyPressed` | 按键事件只在 Canvas 可见期间派发 | 可见时 `keyPressed(keyCode)` 收到的 keyCode 与输入一致 | 必须 | 已有（`键事件分派到 Canvas 子类覆盖的 keyPressed`） |
| MIDP-CANVAS-002 | `Canvas.hideNotify` + 事件方法说明 | `hideNotify` 之后，键、指针、`paint` 都不再调用，直到下一次 `showNotify` 返回 | 切换到其他 Displayable 后，按键不触发旧 Canvas 回调 | 必须 | 新增 |
| MIDP-CANVAS-003 | `Canvas.keyReleased` | 同一键的释放事件在按下之后派发（事件串行） | 对同一键，回调顺序为 pressed → released | 必须 | 新增 |
| MIDP-CANVAS-004 | `Canvas.UP` 等常量 | 游戏动作常量为：UP=1、DOWN=6、LEFT=2、RIGHT=5、FIRE=8、GAME_A..D=9..12 | 常量值逐一断言 | 必须 | 已有（`Canvas.UP 等常量可读`），需补全 GAME_A..D |
| MIDP-CANVAS-005 | `Canvas.getGameAction` | 没有关联游戏动作的键码返回 0（Javadoc 原文是「返回零」，没有要求抛异常） | 未映射键返回 0 | 必须 | 已实现 |
| MIDP-CANVAS-006 | `Canvas.repaint()` | `repaint` 是异步请求，之后「可能」调用 `paint`；不阻塞调用方 | 调用 `repaint` 立即返回；之后 `paint` 被调用（至少一次） | 必须 | 新增（已有 `Canvas.paint 画出第一帧` 只覆盖首帧） |
| MIDP-CANVAS-007 | `Canvas.serviceRepaints` | 返回前，已有的待处理重绘必须完成；若无待处理重绘或不可见，立即返回且不做事 | 有待处理重绘时，返回后 surface 已含最新 `paint` 结果；不可见时调用立即返回 | 必须 | 新增 |
| MIDP-CANVAS-008 | `Canvas.repaint(x, y, w, h)` | `paint` 的裁剪区域「至少」包含请求矩形；宽或高 ≤ 0，或不可见，调用无效 | `paint` 中裁剪区包含请求矩形；宽为 0 时不触发 `paint` | 必须 | 新增（修正：规范是「包含」，不要求精确相等） |
| MIDP-CANVAS-009 | `Canvas.sizeChanged` | 可见时尺寸变化，`sizeChanged` 先于 `paint`；不可见时可能推迟到 `showNotify` 之前 | 若触发，参数与 `getWidth`/`getHeight` 一致，且先于 `paint` | 必须 | 新增 |
| MIDP-CANVAS-010 | `Canvas.setFullScreenMode` | 切换全屏/普通模式可能引发 `sizeChanged` | 切换后若尺寸变化则回调；否则不断言 | 实现相关 | 新增 |
| MIDP-CANVAS-011 | `Canvas.paint` 与 `showNotify` | 重新显示后，`paint` 的裁剪区覆盖整个可显示区域；不保证保留隐藏前的内容 | `showNotify` 之后的首次 `paint` 裁剪区覆盖全部宽高 | 必须 | 新增（来自规范「contents are never saved」一段） |
| MIDP-CANVAS-012 | `Canvas.isDoubleBuffered` | 返回布尔值，具体取值由实现决定 | 只断言不抛错、返回布尔 | 实现相关 | 新增 |

### 第五轮补充：Graphics 的矩形边框语义

| ID | 规范依据 | 规范要求（改写） | 可测断言 | 覆盖 |
|---|---|---|---|---|
| MIDP-GRAPHICS-001 | `Graphics.drawRect` | 边框覆盖 **(width+1) × (height+1)** 个像素，从 (x,y) 画到 (x+width, y+height)，两端都含 | `drawRect(1,1,6,6)` 时 (1,1)、(7,7)、(1,7)、(7,1) 都着色，(8,8) 与中心不着色 | 已实现 |
| MIDP-GRAPHICS-002 | `Graphics.drawRect` / `fillRect` | 宽或高为负时不绘制 | 不产生任何像素 | 已实现 |
| MIDP-GRAPHICS-005 | `Graphics.drawString` / `drawImage` 的锚点组合 | 文本锚点的垂直分量只能是 TOP / BASELINE / BOTTOM（**不允许 VCENTER**）；图像只能是 TOP / VCENTER / BOTTOM（**不允许 BASELINE**）；同一方向出现两个锚点或含未知位也非法 | 非法组合抛 `IllegalArgumentException`；`0` 与合法组合照常绘制 | 已实现 |
| MIDP-GRAPHICS-004 | `Graphics.drawString` 的锚点 | 水平锚点（LEFT / HCENTER / RIGHT）与垂直锚点（TOP / BOTTOM / BASELINE）可自由组合，各自按规范定的位移摆放 | 以 (0,0)+LEFT\|TOP 为基准，验证各锚点下包围盒的相对位移 | 已实现 |
| MIDP-GRAPHICS-003 | `Graphics.clipRect` | 与当前裁剪区求交，只能缩小 | `setClip(0,0,10,10)` 后 `clipRect(5,5,10,10)` 的交集为 5×5 | 已实现（`clipRect 与已有裁剪区求交`） |

原先 `drawRect` 少画一行一列（覆盖 width×height），是典型的差一错误；
三款样本里 `drawRect` 出现 10 次，边框会整体细一圈。

### 颜色与灰度的范围检查（MIDP-GRAPHICS-006）

`setColor` 在三款样本里调用 226 次，是最高频的绘图方法。规范明确写了取值范围：

> Throws: IllegalArgumentException - if any of the color components are outside of range 0-255

| setId | 缺陷 | 旧行为 |
|---|---|---|
| `setColor(int,int,int)` | 分量越界不检查 | `(r << 16) \| (g << 8) \| b` 直接打包，`red=256` 会**串到绿色通道**变成别的颜色 |
| `setGrayScale(int)` | 越界取模环绕 | `setGrayScale(256)` 变成 0，规范要求抛异常 |

修法与锚点那次一致：校验放在 `Graphics` 的入口（抛 `ArgumentError`），原生层用
`draw()` 包一层转成 `java.lang.IllegalArgumentException`——宿主直接调用也受同一套约束。

| ID | 断言 |
|---|---|
| MIDP-GRAPHICS-006 | `setColor` 三个分量越界抛异常；`setGrayScale` 越界抛异常且不改变原值 |

## 实现相关条目（不做数值断言，记录到偏差表）

- 字体字形与度量：参见 `COMPATIBILITY.md` 已知偏差第 1 条，用 goldens 或真机对比，不在单元测试中断言字形。
- `isDoubleBuffered`、全屏切换是否触发 `sizeChanged`：规范允许实现决定。
- 黑白以外设备的 `numColors` 具体值：规范只给出黑白为 2，其他只断言自洽。
- 跨对象的 `hideNotify`/`showNotify` 先后顺序（修正前的 DISPLAY-001）：规范未明确，不断言。

## 待定问题

1. 规范没有明确 `setCurrent` 从 Alert 切回普通 Displayable 时的回调顺序，本版不覆盖。
2. `setCurrent` 在系统屏幕（如命令菜单）显示期间的延迟行为，规范只说「可能延迟」，不可测。

### 第七轮补充：Alert / 重绘 / 尺寸条目（已实现）

对照 JSR-118 Javadoc 补齐原先的 `it.todo`，同时修正了实现偏差：

| ID | 断言 / 修法 |
|---|---|
| MIDP-DISPLAY-004 | 当前宿主是真彩色：`isColor()=true`，`numColors()>2` 且二者自洽 |
| MIDP-DISPLAY-005 | `setCurrent(Alert, next)`：alert/next 为 null 抛 `NullPointerException`；next 是 Alert 抛 `IllegalArgumentException` |
| MIDP-DISPLAY-006 | 默认监听器关闭 Alert 后自动回到 `nextDisplayable`；应用自定义监听器时只回调 `commandAction(DISMISS_COMMAND, alert)`，不自动跳转 |
| MIDP-DISPLAY-007 | 调用立即返回，超时前 Alert 仍为 current |
| MIDP-ALERT-001 | `FOREVER=-2`；补齐 `Alert(String)` 构造；`setTimeout` 只接受正整数或 FOREVER；`getType`/`setType` 使用 `AlertType` 对象；提供 `DISMISS_COMMAND` |
| MIDP-CANVAS-007 | 无宿主回调时，`serviceRepaints()` 在返回前同步完成待处理重绘 |
| MIDP-CANVAS-009 | `sizeChanged` 先于随后的 `paint`，参数与 `getWidth/getHeight` 一致 |
| MIDP-CANVAS-010 | 平台响应 `setFullScreenMode` 改尺寸时触发 `sizeChanged` |

原先 `setCurrent(Alert, next)` 还被 `showCurrent` 把 `returnDisplay` 覆盖成旧界面，
已经一并修正——这是「Alert 关闭后跳错界面」这类问题的通用根因，不是某款游戏的补丁。

## 下一步

- 继续对照 JSR-118 / JSR-139 找「实现存在但语义不对」的条目，优先补能写成 Java 字节码用例的行为。
- 表里尚未覆盖的 MIDP-CANVAS-011（重新显示后的裁剪区）需要宿主可见性事件支持后再落地。
