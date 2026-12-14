import { METRICS, S60 } from "../theme.ts";
import { SCREEN, SOFTKEY_BAR_HEIGHT, STATUS_BAR_HEIGHT } from "../types.ts";
import { drawGrid, GRID_TOP, type GridCell } from "../ui/grid.ts";
import { drawList } from "../ui/list.ts";
import { drawSoftkeyBar } from "../ui/softkeyBar.ts";
import type { Screen } from "../screen.ts";

/** 应用列表布局：默认单列列表，可切换到宫格。 */
export type MenuLayout = "list" | "grid";

/** 主菜单的渲染状态。 */
export interface MenuState {
  readonly cells: readonly GridCell[];
  readonly selected: number;
  /** 滚动位置，由调用方保存（绘制函数会返回修正后的值）。 */
  readonly topIndex: number;
  readonly title?: string;
  /** 布局方式，默认 `list`（S60 风格单列列表）。 */
  readonly layout?: MenuLayout;
}

/** 画主菜单，返回实际使用的 `topIndex`。 */
export function renderMenu(screen: Screen, state: MenuState): number {
  const graphics = screen.begin(S60.contentBottom);

  // 内容区渐变，铺在标题带与软键栏之间。
  screen.gradient(
    S60.contentTop,
    S60.contentBottom,
    0,
    STATUS_BAR_HEIGHT,
    SCREEN.width,
    SCREEN.height - STATUS_BAR_HEIGHT - SOFTKEY_BAR_HEIGHT,
  );

  // 标题带。
  graphics.setColor(S60.headerBg);
  graphics.fillRect(0, STATUS_BAR_HEIGHT, SCREEN.width, METRICS.header);
  graphics.setColor(S60.headerText);
  graphics.drawString(
    state.title ?? "主菜单",
    8,
    STATUS_BAR_HEIGHT + ((METRICS.header - graphics.getFont().getHeight()) >> 1),
    20,
  );
  // 右上角显示应用数量，S60 的习惯。
  graphics.drawString(`${state.cells.length}`, SCREEN.width - 8, STATUS_BAR_HEIGHT + ((METRICS.header - graphics.getFont().getHeight()) >> 1), 24);

  if (state.cells.length === 0) {
    graphics.setColor(S60.hintText);
    graphics.drawString("尚未安装应用", SCREEN.width >> 1, GRID_TOP + 40, 17);
    graphics.drawString("拖入 JAR 以安装", SCREEN.width >> 1, GRID_TOP + 40 + 16, 17);
  }

  const topIndex =
    (state.layout ?? "list") === "grid"
      ? drawGrid(graphics, state.cells, state.selected, state.topIndex)
      : drawList(graphics, state.cells, state.selected, state.topIndex);
  drawSoftkeyBar(graphics, "选项", "返回");
  return topIndex;
}
