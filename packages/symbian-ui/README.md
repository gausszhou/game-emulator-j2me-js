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
  fontMode: "pixel",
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
  filterPixels: (pixels, width, height) => {
    // 只作用于 MIDlet 应用帧；LCD 等滤镜在源分辨率上处理。
  },
});

ui.render(shell.snapshot()); // 每帧调用
```

字体异步就绪后可调用 `ui.refreshTypography()`，让已缓存的文字布局对象按新字体重建。
切换点阵/浏览器字体调用 `ui.setFontMode(mode)`。

## 渲染规则

- **逻辑分辨率**：画布按快照的屏幕尺寸（默认 240×320）创建，显式
  `devicePixelRatio: 1`；宿主继续用 CSS 放大，保持 S60 的像素质感。
- **常驻场景**：每个视图一套 zrender 对象，内容按快照增量更新；切换视图只换根节点。
- **应用帧**：宿主可通过 `presentAppFrame(surface)` 注入自己的呈现 canvas
  （Web 宿主使用 WebGL/2D 帧呈现器）；未注入或返回 null 时回落到内建离屏 2D canvas。
  随后由 zrender `Image` 贴到应用区，应用区域不注册点击处理器。
- **系统栏**：状态栏与软键栏统一叠在视图之上；全屏应用时整体隐藏。
- **文字**：沿用宿主的点阵 / 浏览器字体设置；系统栏使用固定紧凑字号
  （10/12/16px），由 `layout/*` 给出锚点、最大宽高与溢出策略。
- **图标**：解码后的 `DecodedIcon` 先按最近邻缩放成目标方框大小的 canvas，
  zrender 只做 1:1 贴图。
- **点击**：单击即激活，不引入双击/悬停；渲染器只发语义意图，不直接修改 Shell。
  商店里已安装条目的左软键是“选项”，具体动作由 Shell 的选项页上下文处理。

## 注意

- 本包是浏览器专用的（需要 DOM Canvas），不能在没有 DOM 的 Node 测试里直接实例化；
  状态、快照与布局由 `packages/symbian/test/` 覆盖，渲染与点击由
  `scripts/os-shell-e2e.mjs` 在真实 Chrome 中验收。
- zrender 的根入口是纯导出；生产构建需要保留
  `import "zrender/lib/canvas/canvas"` 的注册副作用，否则 `init` 会拿不到 Canvas painter。
  已在 `SymbianUi.ts` 中显式引入。

## 开发

```bash
pnpm --filter @gausszhou/j2me-symbian-ui typecheck
pnpm --filter @gausszhou/j2me-symbian-ui build
```
