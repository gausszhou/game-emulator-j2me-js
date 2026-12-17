# ADR-0028：Symbian UI 用 zrender 重绘，OS 层只留快照与纯布局

- 状态：接受
- 日期：2026-12-17
- 关联：修订 [ADR-0015](./0015-symbian-shell-and-ams.md) 的渲染边界；沿用
  [ADR-0019](./0019-screen-resolution-profiles.md)、
  [ADR-0025](./0025-screen-scope-portrait-240x320.md)、
  [ADR-0026](./0026-profile-resolution-settings-panel.md) 的分辨率与设备档案结论

## 背景

ADR-0015 让 `packages/symbian` 直接把待机、菜单、安装页等系统界面画进一块 RGBA
`Surface`。`Screen`、`Graphics`、`ui/*`、`views/*` 因此同时承担状态呈现、布局和
像素绘制。实际维护中：

- 列表/宫格/安装页的坐标、截断和绘制代码粘在一起，加一个界面需要同时改布局、
  绘制和测试；
- 想在系统界面里使用更平滑的矢量文字、圆角、渐变与点击命中时，自研 RGBA 画笔
  的收益很低；
- 但 OS 层的状态机、安装管理、每应用存储隔离和生命周期仍必须能在 Node 中测试，
  不能被浏览器 UI 库绑住。

zrender 是浏览器 Canvas/SVG 的保留模式二维渲染库。它的 Node 路径只有 SVG SSR，
没有默认的 RGBA 栅格输出。直接把 zrender 塞进 `packages/symbian`、为了让 Node
测试继续断言像素而引入 node-canvas 或自写 painter，会让 OS 层依赖浏览器渲染细节，
也让测试验证的实现和浏览器实际使用的实现分叉。

## 决策

### 1. 拆成无头 OS 层与浏览器渲染器

```
apps/web
  ├─ 挂载 canvas、转发语义意图、注入应用帧滤镜与字体
  └─ @gausszhou/j2me-symbian-ui（zrender 渲染器，浏览器专用）
        └─ 只读 ShellSnapshot + 纯布局数据
              └─ @gausszhou/j2me-symbian（状态机 / AMS / 纯布局，DOM-free）
```

- **`packages/symbian` 不再画像素**：删除 `Screen`、`Graphics` 绘制路径和旧
  `ui/`/`views/` 绘制函数；保留状态机、AMS、存储、输入映射与 `RuntimeSession`，
  新增只读 `ShellSnapshot` 和纯几何布局模块。
- **新增浏览器专用包 `packages/symbian-ui`**：依赖 `zrender` 与
  `@gausszhou/j2me-symbian`，由 `apps/web` 消费；`zrender` 不出现在 OS 包中。
- **依赖方向**：`apps/web → symbian-ui → symbian → j2me`；由
  `packages/jvm/test/layering.test.ts` 增加 `symbian-ui` 层并断言其
  `package.json`。
- **渲染器读、Shell 写**：渲染器只消费快照；点击通过语义意图回调宿主，由
  `Shell.activate` / 软键方法改状态，下一次快照再刷新场景。

### 2. 用 zrender Canvas 渲染器，保持 S60 外观

- 使用 zrender 的 Canvas 渲染器；每个视图持有常驻场景，切换视图只换根节点，
  根内的文字/形状按快照增量更新；宿主每帧调用渲染器并同步 `flush`，停止 zrender
  自己的自动 rAF，避免两套帧循环。
- **逻辑画布固定为快照屏幕尺寸（默认 240×320，最大 240×320 竖屏），显式
  `devicePixelRatio: 1`**，继续由 CSS 放大并保持像素化显示。S60 的复古像素质感
  不变，也避免高分屏下应用帧需要额外最近邻预放大的复杂度。
- 保留现有 S60 布局、配色、文案与交互，不要求逐像素复刻；字体沿用宿主的
  Ark Pixel 点阵 / 浏览器无衬线设置，系统栏使用固定紧凑档。
- 应用帧仍是 MIDlet 写出的 RGBA `surface.pixels`：渲染器先把它放进源分辨率的
  离屏 canvas（LCD 滤镜只在这里按源像素处理），再作为 zrender `Image` 贴到
  应用区。应用区点击不注册处理器。
- 状态栏与软键栏由渲染器统一叠加；全屏应用时整体隐藏。

### 3. zrender 接管 OS 界面点击

- 点击/触摸轻点命中 OS 条目或软键后，渲染器只发出带目标视图与索引的语义意图；
  Shell 先把选中项切到目标，再执行该视图的「确认」语义。
- 单击即激活，不引入双击、悬停或 zrender 直接修改界面状态。
- 菜单、选项、任务、设置、商店条目以及左右软键均可点击；应用区域点击忽略。
- 商店里已安装条目的左软键改为「选项」，打开现有四项目录；确认键/单击直接启动
  已安装应用；商店选项页的卸载目标与取消去向都以商店为上下文。

### 4. MIDlet 触屏暂不实现

MIDP 2.0 `Canvas` 的 `pointerPressed`/`pointerDragged`/`pointerReleased`、
`hasPointerEvents`/`hasPointerMotionEvents`，以及 `List`/`Form` 等高级屏幕的
触屏命中，属于模拟器输入能力，不在本次 UI 重构中实现，列入 `ROADMAP.md`
后续规划。OS 界面的点击不受影响。

### 5. 测试按职责分层

- Node 测试覆盖状态机、快照、纯布局、点击语义与商店选项流转；不再断言 OS 像素。
- 真实浏览器 e2e 覆盖 zrender 渲染、点击、商店「选项」、FPS 位置与设备档案切换，
  截图作为验收产物；不新增自动截图基线。

## 后果

### 正面

- OS 层继续完全 DOM-free，安装、生命周期、快照与布局都能在 Node 中快速测试；
- 浏览器渲染器可使用 zrender 的保留模式、矢量文字/形状与事件系统，视图代码不再
  手写像素坐标；
- 布局只维护一份：Shell 用它做菜单列数/滚动，渲染器用它摆场景；
- 应用帧仍走源分辨率 RGBA，LCD 滤镜和复古像素画面保持不变。

### 负面 / 代价

- 多了一层 `symbian-ui` 包与快照契约，新增视图需要同时维护数据、布局和渲染场景；
- 视觉回归不再由 Node 像素断言保证，依赖真实浏览器 e2e 与人工查看截图；
- 不启用 DPR：在高分屏上文字与形状的清晰度不如原生 DPR 渲染，后续若要提升需要
  单独设计应用帧的最近邻放大；
- zrender 的 Canvas painter 依赖显式注册副作用；生产构建必须保留
  `zrender/lib/canvas/canvas` 的引入，否则 `init` 会找不到 painter（已由 e2e 覆盖）。

### 被否决的备选

| 备选 | 否决理由 |
| --- | --- |
| zrender 放进 `packages/symbian` | OS 包从此依赖浏览器渲染库；Node 测试要么引入 node-canvas，要么失去画面覆盖 |
| 保留旧像素渲染给 Node 测试，宿主另用 zrender | 两套界面实现会逐渐分叉，修 bug 要改两处 |
| 通过自写 RGBA painter 在 Node 里驱动 zrender | 工作量接近自研渲染后端，还要适配 Canvas2D 的字体与路径语义，违背用 zrender 的初衷 |
| 渲染器直接修改 UI 状态或高亮 | 渲染器与 Shell 双写状态，点击后容易出现选中项与画面不一致 |
| 一次实现 MIDlet 指针事件与高级屏幕触屏 | 涉及 MIDP 事件队列、坐标映射和 LCDUI 控件命中，超出本次 UI 重构，应单独立项 |

## 后续

- MIDlet 触屏（Canvas/GameCanvas 指针事件、`hasPointerEvents`/运动事件、
  MIDP 高级屏幕的点击命中）按 `ROADMAP.md` 单独规划；
- 若高分屏清晰度成为需求，再评估启用 DPR 并为应用帧做最近邻预放大；
- 自动截图基线等视觉回归基础设施可在视图数量稳定后再引入。
