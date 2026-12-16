import type { Font, Graphics } from "@gausszhou/j2me";
import { METRICS, S60 } from "../theme.ts";
import { SCREEN, SOFTKEY_BAR_HEIGHT, STATUS_BAR_HEIGHT } from "../types.ts";
import { drawIcon, type DecodedIcon } from "./icon.ts";

/** 一个菜单格：图标 + 名称。 */
export interface GridCell {
  readonly label: string;
  readonly icon?: DecodedIcon;
}

/** 网格可见区域的上边界（状态栏 + 标题带之下）。 */
export const GRID_TOP = STATUS_BAR_HEIGHT + METRICS.header;

/** 默认 240×320 屏幕下的网格下边界；动态屏幕请用 `gridBottom(height)`。 */
export const GRID_BOTTOM = SCREEN.height - SOFTKEY_BAR_HEIGHT;

/** 网格下边界（软键栏之上）。 */
export function gridBottom(height: number = SCREEN.height): number {
  return height - SOFTKEY_BAR_HEIGHT;
}

/** 网格列数：240 宽及以上三列；176 宽屏幕放两列，每格 88px 不溢出。 */
export function gridColumns(width: number = SCREEN.width): number {
  return width < 240 ? 2 : METRICS.columns;
}

/** 网格单元格宽度。 */
export function gridCellWidth(width: number = SCREEN.width): number {
  return Math.max(1, Math.floor(width / gridColumns(width)));
}

/** 一屏能放下的行数。 */
export function visibleRows(height: number = SCREEN.height): number {
  return Math.max(1, Math.floor((gridBottom(height) - GRID_TOP) / METRICS.cellHeight));
}

/** 截断过长的名称，末尾用省略号。 */
function fitLabel(font: Font, label: string, maxWidth: number): string {
  if (font.stringWidth(label) <= maxWidth) return label;
  let text = label;
  while (text.length > 1 && font.stringWidth(`${text}…`) > maxWidth) {
    text = text.slice(0, -1);
  }
  return `${text}…`;
}

/**
 * 画九宫格，返回本次实际使用的 `topIndex`（调用方要把它存下来，滚动才连续）。
 */
export function drawGrid(
  graphics: Graphics,
  cells: readonly GridCell[],
  selected: number,
  topIndex: number,
): number {
  const font = graphics.getFont();
  const width = graphics.surface.width;
  const height = graphics.surface.height;
  const columns = gridColumns(width);
  const cellWidth = gridCellWidth(width);
  const rows = visibleRows(height);
  const selectedRow = Math.floor(selected / columns);
  // 把选中项滚进可见范围。
  let top = Math.max(
    0,
    Math.min(topIndex, Math.max(0, Math.ceil(cells.length / columns) - rows)),
  );
  if (selectedRow < top) top = selectedRow;
  if (selectedRow >= top + rows) top = selectedRow - rows + 1;

  for (let index = 0; index < cells.length; index += 1) {
    const row = Math.floor(index / columns);
    if (row < top || row >= top + rows) continue;
    const column = index % columns;
    const x = column * cellWidth;
    const y = GRID_TOP + (row - top) * METRICS.cellHeight;
    const cell = cells[index]!;
    const isSelected = index === selected;

    if (isSelected) {
      graphics.setColor(S60.cellSelectedBg);
      graphics.fillRoundRect(x + 2, y + 2, cellWidth - 4, METRICS.cellHeight - 4, 10, 10);
      graphics.setColor(S60.cellSelectedBorder);
      graphics.drawRoundRect(x + 2, y + 2, cellWidth - 4, METRICS.cellHeight - 4, 10, 10);
    }

    const iconX = x + ((cellWidth - METRICS.icon) >> 1);
    if (cell.icon) {
      drawIcon(graphics, cell.icon, iconX, y + 4, METRICS.icon);
    } else {
      // 没有图标时画一个占位方块，避免格子空空如也。
      graphics.setColor(isSelected ? S60.cellSelectedBorder : S60.hintText);
      graphics.drawRect(iconX, y + 4, METRICS.icon, METRICS.icon);
    }

    graphics.setColor(isSelected ? S60.cellSelectedText : S60.cellText);
    const label = fitLabel(font, cell.label, cellWidth - 8);
    graphics.drawString(
      label,
      x + (cellWidth >> 1),
      y + 4 + METRICS.icon + 2,
      17, // TOP | HCENTER
    );
  }

  return top;
}
