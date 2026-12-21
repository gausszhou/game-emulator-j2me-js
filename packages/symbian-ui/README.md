# @gausszhou/j2me-symbian-ui

Symbian OS 外壳的**浏览器渲染器**：消费 `@gausszhou/j2me-symbian` 的只读
`ShellSnapshot`，用 [zrender](https://github.com/ecomfe/zrender) 的 Canvas 渲染器绘制
待机、菜单、安装、任务、设置、商店与应用视图，并接管 OS 界面的点击。

> 渲染边界见 [ADR-0028](../../docs/adr/0028-zrender-symbian-ui.md)。OS 状态机、AMS、
> 快照与布局仍在无 DOM 的 `packages/symbian` 中；本包是唯一依赖 zrender 的地方。

## 用法

```ts
import { Shell } from "@gausszhou/j2me-symbian";
import { SymbianUi } from "@gausszhou/j2me-symbian-ui";

const shell = new Shell({ /* ... */ });
const ui = new SymbianUi(canvas, {
  fontMode: "pixel",                 // 默认点阵；"browser" 为系统字体
  presentAppFrame: (surface) => {
    // 宿主可把应用帧交给自己的 2D/WebGL 呈现器并返回 canvas；
    // 返回 null 时回落内建离屏 2D canvas 路径
    return hostPresentAppFrame(surface);
  },
  filterPixels: (pixels, width, height) => {
    // 只作用于内建 2D 回落路径的应用帧；LCD 等滤镜在源分辨率上处理。
  },
  onIntent: (intent) => {
    if (intent.kind === "activate") shell.activate(intent.view, intent.index);
    else if (intent.view === "app") {
      const code = intent.side === "left" ? -6 : -7;
      shell.handleKey(code);
      shell.handleKeyUp(code);
    } else {
      shell.perform(intent.side === "left" ? "soft-left" : "soft-right");
    }
  },
});

ui.render(shell.snapshot()); // 每帧调用
```

点阵字体模式下，宿主应在首次 `render()` 前等待随包字体加载完成（Web 宿主已内置等待），
保证第一帧就是点阵字形；若字体是运行中才异步就绪，可调用 `ui.refreshTypography()`
让已缓存的文字布局对象按新字体重建。切换点阵/浏览器字体调用 `ui.setFontMode(mode)`。

## 渲染规则

- **逻辑分辨率**：画布按快照的屏幕尺寸（默认 240×320）创建，显式
  `devicePixelRatio: 1`；宿主继续用 CSS 放大，保持 S60 的像素质感。
- **常驻场景**：每个视图一套 zrender 对象，内容按快照增量更新；切换视图只换根节点。
- **应用帧**：宿主可通过 `presentAppFrame(surface)` 注入自己的呈现 canvas
  （Web 宿主使用 2D / WebGL1 / WebGL2 帧呈现器，支持 Canvas2D 隐藏画布直通、
  共享 GPU 帧合成与透明叠加层）；未注入或返回 null 时回落到内建离屏 2D canvas
  （此时才会调用 `filterPixels`），再由 zrender `Image` 贴到应用区，应用区域不注册点击处理器。
- **系统栏**：状态栏与软键栏统一叠在视图之上；全屏应用时整体隐藏，系统栏点击在无文案时禁用。
- **文字**：沿用宿主的点阵 / 浏览器字体设置，默认点阵；系统栏使用固定紧凑字号
  （10/12/16px），由 `layout/*` 给出锚点、最大宽高与溢出策略。
- **图标**：解码后的 `DecodedIcon` 先按最近邻缩放成目标方框大小的 canvas，
  zrender 只做 1:1 贴图。
- **点击**：单击即激活，不引入双击/悬停；渲染器只发语义意图，不直接修改 Shell。
  菜单/选项/任务/设置/商店各自通过 `activate(view, index)` 定位，系统栏发 `softkey`；
  商店里已安装条目的左软键是“选项”，具体动作由 Shell 的选项页上下文处理。
- **尺寸变化**：快照的 `screen.width` / `height` 变化时 zrender 逻辑尺寸同步调整，
  并移除 zrender 写入 canvas 的内联宽高，让宿主 CSS 继续以 `width: 100%` 放大像素画面。

## 目录

```
src/
├── SymbianUi.ts        # zrender 初始化、场景常驻、点击意图与字体失效
├── style.ts            # 点阵/浏览器字体栈、颜色转换与 zrender 样式应用
├── types.ts            # SymbianUiIntent / SceneContext / ViewScene
├── components/         # Chrome（状态/软键栏）、Frame、Row、IconSlot、icons
└── views/              # standby / menu / options / install / tasks / settings / store / app
```

## 注意

- 本包是浏览器专用的（需要 DOM Canvas），不能在没有 DOM 的 Node 测试里直接实例化；
  状态、快照与布局由 `packages/symbian/test/` 覆盖，渲染与点击由
  `tests/e2e/suites/no-rom/os-shell.mjs` 在真实 Chrome 中验收。
- zrender 的根入口是纯导出；生产构建需要保留
  `import "zrender/lib/canvas/canvas"` 的注册副作用，否则 `init` 会拿不到 Canvas painter。
  已在 `SymbianUi.ts` 中显式引入。
- 应用帧渲染失败/释放时由宿主负责回落与重建；本包的内建离屏 canvas 只做兜底合成，
  不参与 GPU 画布生命周期。

## 开发

```bash
pnpm --filter @gausszhou/j2me-symbian-ui typecheck
pnpm --filter @gausszhou/j2me-symbian-ui build
```

## 相关文档

- [ADR-0028](../../docs/adr/0028-zrender-symbian-ui.md)：zrender 渲染边界
- [ADR-0038](../../docs/adr/0038-rendering-pipeline-optimizations.md)：OS 按脏标记上屏与共享源图
