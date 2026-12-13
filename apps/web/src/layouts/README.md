# 手机主题布局

每个主题一个 CSS 文件，负责机身外壳、屏幕位置与按键排布；共享样式在
[`../styles/base.css`](../styles/base.css)，不要在主题文件里重复定义按键外观。

| 文件 | 布局 |
|---|---|
| `ngage.css` | 横版银色机身（默认），方向键/数字键盘/软键透明热区 |
| `ngage-skin.png` | N-Gage 参考图去黑底后的机身贴图（800×450） |
| `rg35xx.css` | 竖版米色机身，屏幕 + 透明按键热区；机身用 `rg35xx-skin.png` 贴图 |
| `rg35xx-skin.png` | RG35XX 参考图去白底后的机身贴图（来自用户提供的参考图） |
| `rg34xx.css` | 横版紫色机身，屏幕 + 透明按键热区；机身用 `rg34xx-skin.png` 贴图 |
| `rg34xx-skin.png` | RG34XX 高清参考图去白底后的机身贴图（1020×580） |
| `rg28xx.css` | 横版米白机身，屏幕透出贴图玻璃，按键为透明热区 |
| `rg28xx-skin.png` | RG28XX 参考图去底后的机身贴图（490×235） |
| `rgnano.css` | 竖版青色迷你机身，屏幕 + 透明按键热区 |
| `rgnano-skin.png` | RG Nano 参考图去底后的机身贴图（300×455） |
| `nokia216.css` | 竖版深灰功能机，屏幕 + 数字键盘/软键透明热区 |
| `nokia216-skin.png` | Nokia 216 参考图去底后的机身贴图（255×588） |
| `nokiac101.css` | 竖版白色功能机，屏幕 + 数字键盘/软键透明热区 |
| `nokiac101-skin.png` | Nokia C1-01 参考图去底后的机身贴图（256×592） |
| `s700.css` | 竖版黑色机身，屏幕 + 软键 + 方向键 + 数字键盘 |
| `classic.css` | 无外壳极简布局 |

主题元数据（选择器文案、机身品牌字）统一在 [`index.ts`](./index.ts) 注册。

## RG35XX 贴图方案

参考图的按键、扬声器孔与倒角很难用 CSS 精确复刻，因此该主题直接把参考图
（去掉白色背景）作为机身背景，交互按键是叠在贴图上的 **透明热区**：

- 屏幕玻璃位置固定为原图比例：`left 9.677% / top 8.199% / 79.194% × 42.61%`；
- 方向键、ABXY、MENU、SELECT/START 的热区坐标写在 `rg35xx.css`；
- 按键 `opacity: 0`，但保留 `data-key` / `data-action`，点击与长按逻辑不变。

N-Gage / RG34XX / RG28XX / RG Nano 同理：屏幕玻璃取自参考图坐标，
方向键/ABXY/SELECT/START 为透明热区；
RG28XX 的屏幕背景保持透明，让贴图自带的深色玻璃透出来。

这样 `?theme=rg35xx&capture=1` 的截图像素相似度可达 **99.3%**，
`?theme=rg34xx&capture=1` 在高清参考图上可达 **99.64%**（见下）。

## 新增主题

1. 在 `index.ts` 的 `THEMES` 里加一项：
   ```ts
   { id: "gb", label: "Game Boy", brand: "GAME BOY" }
   ```
2. 新建 `gb.css`，用 grid 区域把现有 DOM 元素摆好（元素结构见
   [`../App.vue`](../App.vue)：`device__brand/screen/dpad/soft/numpad/face` 与
   `.key--menu`）；也可以像 RG35XX 一样用贴图 + 绝对定位热区。
3. 在 [`../style.css`](../style.css) 里按顺序 `@import "./layouts/gb.css";`。
4. 用 `?theme=gb&capture=1` 截图，按下面的流程对比。

## 截图对比

截图时加 `capture=1`：隐藏工具栏/状态栏，不让内置演示加载，RG35XX 屏幕上
只留参考图的深色玻璃，方便比较机身。

```bash
# 1. 跑预览
pnpm --filter @gausszhou/j2me-web build
pnpm --filter @gausszhou/j2me-web preview --port 4173

# 2. 截图（Chrome headless；宽高按参考图比例即可）
google-chrome --headless=new --disable-gpu --hide-scrollbars \
  --force-device-scale-factor=2 --window-size=900,1000 \
  --screenshot=.tmp/theme.png \
  "http://localhost:4173/?theme=rg35xx&capture=1"

# 3. 裁机身、缩放到同一尺寸、算像素相似度
pip install pillow   # 仅本地需要
python3 scripts/compare-image.py 参考图.png .tmp/theme.png --out .tmp/compare.png
```

当前验收：

| 主题 | 参考图 | 像素相似度 | 单像素 RGB 差 < 30/channel |
|---|---|---|---|
| N-Gage | 900×600（黑底） | **98.70%** | 98.36% |
| RG35XX | 620×866 | **99.28%** | 98.54% |
| RG34XX | 1088×649 | **99.64%** | 99.99% |
| RG28XX | 600×600（裁到机身） | **95.93%** | 90.66% |
| RG Nano | 600×600（裁到机身） | **97.18%** | 94.51% |
| Nokia 216 | 385×717（裁到机身） | **98.05%** | 96.10% |
| Nokia C1-01 | 334×665（裁到机身） | **99.08%** | 99.98% |

差异集中在屏幕内的游戏画面（参考图是黑屏，运行游戏后显示内容不同），
机身贴图本身逐像素一致。

## 现有 DOM 约定

- `.device` 是外壳容器，主题可用 grid 或 relative/absolute 布局；
- `.device__screen` 内的 canvas 由 `--screen-w` 控制宽度（贴图主题则用百分比）；
- 按键用 `data-key`（J2ME 键码）、`data-soft="left|right"`（软键）、
  `data-action="pause"`（MENU）标记，交互由 `App.vue` 统一处理；
- 仅部分主题使用的元素默认隐藏：`.device__face`、`.key--menu`，
  主题里再 `display: grid/block`。
