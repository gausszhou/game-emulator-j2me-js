# 手机主题布局

每个主题一个 CSS 文件，负责机身轮廓、屏幕与按键位置；共享样式在
[`../styles/base.css`](../styles/base.css)，机身不规则边界统一由 SVG 绘制。

| 文件 | 布局 |
|---|---|
| `frames.ts` | 各主题的 SVG `viewBox` + 轮廓 path（纯矢量，不嵌入参考图） |
| `ngage.css` | N-Gage：用户参考图去黑底后的透明贴图 + 按键命中层 |
| `rgnano.css` | RG Nano：纯 CSS + SVG 机身，按键为真实 button |
| `nokia216.css` | 经典（Nokia 216）：参考图去黑底透明贴图 + 按键命中层 |

主题元数据（选择器文案、品牌字）在 [`index.ts`](./index.ts) 注册；
[`../components/ThemeFrame.vue`](../components/ThemeFrame.vue) 按主题渲染机身 SVG。

## 机身与按键

- N-Gage / 经典按用户要求做像素级还原：参考图先裁到机身、去掉纯黑背景，
  得到带 alpha 的 PNG 贴图；屏幕上盖 canvas，按键是覆盖在贴图上的真实
  `<button>` 命中层（外观由贴图负责）。
- RG Nano 仍使用纯 CSS + SVG 机身，按键可见、可点击、可键盘聚焦。
- 按键命中区用 `ButtonShapes.vue` 里的 SVG `clipPath` 裁成圆形、椭圆、
  圆角矩形或药丸形，按下高光也只覆盖真实按钮轮廓。
- 每个主题的屏幕和按键百分比都按参考图量取，换算公式与像素边界写在
  CSS 文件头注释里。
- 屏幕 canvas 保持 3:4，宽屏/方屏主题会在屏幕区域里居中留黑边。

## 布局边界验收

不使用像素相似度，只比较机身轮廓：

```bash
# 1. 预览
pnpm --filter @gausszhou/j2me-web build
pnpm --filter @gausszhou/j2me-web preview --port 4173

# 2. 隐藏工具栏截图
google-chrome --headless=new --disable-gpu --hide-scrollbars \
  --window-size=900,760 --screenshot=.tmp/theme.png \
  "http://localhost:4173/?theme=rgnano&capture=1"

# 3. 轮廓 IoU + 边界 F1 + 长宽比误差（Pillow）
python3 scripts/compare-boundary.py 参考图.png .tmp/theme.png \
  --crop x0,y0,x1,y1 --out .tmp/boundary.png
```

`--crop` 用于去掉参考图里的阴影/倒影；脚本会从四边泛洪去背景、按高度
归一化，再算前景轮廓 IoU 和双向边界 F1。

当前验收（参考图裁到机身范围，共 3 个主题）：

| 主题 | 轮廓 IoU | 边界 F1（2px） | 长宽比误差 |
|---|---|---|---|
| RG Nano | 97.7% | 85.1% | 9.8% |

N-Gage / 经典 使用参考图贴图，边界与参考图一致；RG Nano 继续用 SVG 轮廓，
后续可按参考图微调 `frames.ts` 的 path。

## 新增主题

1. 在 `index.ts` 的 `THEMES` 里加一项：
   ```ts
   { id: "gb", label: "Game Boy", brand: "GAME BOY" }
   ```
2. 在 `frames.ts` 里补该主题的 SVG `viewBox`、`path` 和机身渐变色。
3. 新建 `gb.css`：按参考图量出屏幕和每个按键的百分比坐标，用
   `position: absolute` 摆放；按键沿用 `.key` 与 `data-key` / `data-soft` /
   `data-action` 约定，交互由 `App.vue` 统一处理。
4. 在 [`../style.css`](../style.css) 里 `@import "./layouts/gb.css";`。
5. 用 `?theme=gb&capture=1` 截图跑上面的边界脚本。

## 现有 DOM 约定

- `.device` 是外壳容器，主题用 `position: relative` + 百分比摆放子元素；
- `.device__screen` 内放 canvas，`data-key` 是 J2ME 键码，
  `data-soft="left|right"` 是软键，`data-action="pause"` 是 MENU；
- `.device__face` 只在有 ABXY 的主题里 `display: grid`，四键由
  `.key--x/y/a/b` 自动摆成菱形；
- `.device__numpad` 是 3×4 数字键盘，`.device__soft` 是左右软键容器。
