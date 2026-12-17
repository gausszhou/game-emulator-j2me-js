import { METRICS } from "../theme.ts";
import {
  SCREEN,
  SOFTKEY_BAR_HEIGHT,
  STATUS_BAR_HEIGHT,
  type ScreenSize,
} from "../types.ts";
import { contentArea, layoutHeader, type HeaderLayout } from "./chrome.ts";
import type { Rect, TextLayout } from "./primitives.ts";
import type { DecodedIcon } from "../icon.ts";

/** 应用列表布局：默认单列列表，可切换到宫格。 */
export type MenuLayout = "list" | "grid";

/** 一个菜单项：图标 + 名称。 */
export interface GridCell {
  readonly label: string;
  readonly icon?: DecodedIcon;
}

/** 主菜单的数据部分。 */
export interface MenuData {
  readonly title: string;
  readonly cells: readonly GridCell[];
  readonly selected: number;
  readonly topIndex: number;
  readonly layout: MenuLayout;
}

/** 列表可见区域的上边界（状态栏 + 标题带之下）。 */
export const LIST_TOP = STATUS_BAR_HEIGHT + METRICS.header;

/** 默认 240×320 屏幕下的列表下边界；动态屏幕请用 `listBottom(height)`。 */
export const LIST_BOTTOM = SCREEN.height - SOFTKEY_BAR_HEIGHT;

/** 网格可见区域的上边界。 */
export const GRID_TOP = STATUS_BAR_HEIGHT + METRICS.header;

/** 默认 240×320 屏幕下的网格下边界。 */
export const GRID_BOTTOM = SCREEN.height - SOFTKEY_BAR_HEIGHT;

/** 列表下边界（软键栏之上）。 */
export function listBottom(height: number = SCREEN.height): number {
  return height - SOFTKEY_BAR_HEIGHT;
}

/** 网格下边界（软键栏之上）。 */
export function gridBottom(height: number = SCREEN.height): number {
  return height - SOFTKEY_BAR_HEIGHT;
}

/** 一屏能放下的列表行数（S60 风格单列列表）。 */
export function visibleListRows(height: number = SCREEN.height): number {
  return Math.max(1, Math.floor((listBottom(height) - LIST_TOP) / METRICS.listItemHeight));
}

/** 网格列数：240 宽及以上三列；176 宽屏幕放两列，每格 88px 不溢出。 */
export function gridColumns(width: number = SCREEN.width): number {
  return width < 240 ? 2 : METRICS.columns;
}

/** 网格单元格宽度。 */
export function gridCellWidth(width: number = SCREEN.width): number {
  return Math.max(1, Math.floor(width / gridColumns(width)));
}

/** 一屏能放下的网格行数。 */
export function visibleRows(height: number = SCREEN.height): number {
  return Math.max(1, Math.floor((gridBottom(height) - GRID_TOP) / METRICS.cellHeight));
}

/**
 * 把选中项滚进可见范围，返回修正后的 `topIndex`。
 *
 * Shell 在选中项变化后调用它并保存结果；渲染器只消费结果，不再维护滚动状态。
 */
export function normalizeMenuTop(
  size: ScreenSize,
  layout: MenuLayout,
  count: number,
  selected: number,
  topIndex: number,
): number {
  if (layout === "grid") {
    const columns = gridColumns(size.width);
    const rows = visibleRows(size.height);
    const selectedRow = Math.floor(Math.max(0, selected) / columns);
    const maxTop = Math.max(0, Math.ceil(count / columns) - rows);
    let top = Math.max(0, Math.min(topIndex, maxTop));
    if (selectedRow < top) top = selectedRow;
    if (selectedRow >= top + rows) top = selectedRow - rows + 1;
    return Math.max(0, Math.min(top, maxTop));
  }
  const rows = visibleListRows(size.height);
  const maxTop = Math.max(0, count - rows);
  let top = Math.max(0, Math.min(topIndex, maxTop));
  if (selected < top) top = selected;
  if (selected >= top + rows) top = selected - rows + 1;
  return Math.max(0, Math.min(top, maxTop));
}

export interface MenuListItemLayout {
  readonly index: number;
  readonly rect: Rect;
  readonly selected: boolean;
  readonly separator: Rect | null;
  readonly icon: Rect;
  readonly iconSize: number;
  readonly text: TextLayout;
}

export interface MenuGridCellLayout {
  readonly index: number;
  readonly rect: Rect;
  readonly highlight: Rect;
  readonly selected: boolean;
  readonly icon: Rect;
  readonly iconSize: number;
  readonly text: TextLayout;
}

export interface MenuSceneLayout {
  readonly content: Rect;
  readonly header: HeaderLayout;
  readonly list: { readonly rows: readonly MenuListItemLayout[] } | null;
  readonly grid:
    | {
        readonly columns: number;
        readonly cellWidth: number;
        readonly cells: readonly MenuGridCellLayout[];
      }
    | null;
  readonly empty: readonly TextLayout[];
}

/** 主菜单的几何布局。 */
export function layoutMenu(size: ScreenSize, data: MenuData): MenuSceneLayout {
  const header = layoutHeader(size, data.title, String(data.cells.length));
  const empty: TextLayout[] =
    data.cells.length === 0
      ? [
          {
            text: "尚未安装应用",
            x: size.width >> 1,
            y: GRID_TOP + 40,
            role: "normal",
            align: "center",
            verticalAlign: "top",
          },
          {
            text: "拖入 JAR 以安装",
            x: size.width >> 1,
            y: GRID_TOP + 56,
            role: "normal",
            align: "center",
            verticalAlign: "top",
          },
        ]
      : [];

  if (data.layout === "grid") {
    const columns = gridColumns(size.width);
    const cellWidth = gridCellWidth(size.width);
    const rows = visibleRows(size.height);
    const top = normalizeMenuTop(
      size,
      "grid",
      data.cells.length,
      data.selected,
      data.topIndex,
    );
    const cells: MenuGridCellLayout[] = [];
    for (let index = 0; index < data.cells.length; index += 1) {
      const row = Math.floor(index / columns);
      if (row < top || row >= top + rows) continue;
      const column = index % columns;
      const x = column * cellWidth;
      const y = GRID_TOP + (row - top) * METRICS.cellHeight;
      const cell = data.cells[index]!;
      const iconSize = METRICS.icon;
      cells.push({
        index,
        rect: { x, y, width: cellWidth, height: METRICS.cellHeight },
        highlight: {
          x: x + 2,
          y: y + 2,
          width: cellWidth - 4,
          height: METRICS.cellHeight - 4,
        },
        selected: index === data.selected,
        icon: {
          x: x + ((cellWidth - iconSize) >> 1),
          y: y + 4,
          width: iconSize,
          height: iconSize,
        },
        iconSize,
        text: {
          text: cell.label,
          x: x + (cellWidth >> 1),
          y: y + 4 + iconSize + 2,
          role: "normal",
          align: "center",
          verticalAlign: "top",
          width: Math.max(16, cellWidth - 8),
          overflow: "truncate",
        },
      });
    }
    return {
      content: contentArea(size),
      header,
      list: null,
      grid: { columns, cellWidth, cells },
      empty,
    };
  }

  const rows = visibleListRows(size.height);
  const top = normalizeMenuTop(
    size,
    "list",
    data.cells.length,
    data.selected,
    data.topIndex,
  );
  const items: MenuListItemLayout[] = [];
  const iconSize = METRICS.listIcon;
  const textX = METRICS.listPadding + iconSize + 10;
  const textMaxWidth = Math.max(16, size.width - textX - 8);
  for (let index = 0; index < data.cells.length; index += 1) {
    if (index < top || index >= top + rows) continue;
    const row = index - top;
    const y = LIST_TOP + row * METRICS.listItemHeight;
    const cell = data.cells[index]!;
    const selected = index === data.selected;
    items.push({
      index,
      rect: { x: 0, y, width: size.width, height: METRICS.listItemHeight },
      selected,
      separator:
        !selected && row > 0
          ? {
              x: METRICS.listPadding,
              y,
              width: size.width - METRICS.listPadding * 2,
              height: 1,
            }
          : null,
      icon: {
        x: METRICS.listPadding,
        y: y + ((METRICS.listItemHeight - iconSize) >> 1),
        width: iconSize,
        height: iconSize,
      },
      iconSize,
      text: {
        text: cell.label,
        x: textX,
        y: y + (METRICS.listItemHeight >> 1),
        role: "normal",
        align: "left",
        verticalAlign: "middle",
        width: textMaxWidth,
        overflow: "truncate",
      },
    });
  }
  return {
    content: contentArea(size),
    header,
    list: { rows: items },
    grid: null,
    empty,
  };
}
