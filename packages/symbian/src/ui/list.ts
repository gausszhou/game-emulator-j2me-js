import { Graphics, type Font } from "@gausszhou/j2me";
import { METRICS, S60 } from "../theme.ts";
import { SCREEN, SOFTKEY_BAR_HEIGHT, STATUS_BAR_HEIGHT } from "../types.ts";
import { drawIcon, type DecodedIcon } from "./icon.ts";

/** 应用列表项：图标 + 名称。与网格共用 `GridCell` 形状。 */
export interface ListCell {
  readonly label: string;
  readonly icon?: DecodedIcon;
}

/** 列表可见区域的上边界（状态栏 + 标题带之下）。 */
export const LIST_TOP = STATUS_BAR_HEIGHT + METRICS.header;

/** 默认 240×320 屏幕下的列表下边界；动态屏幕请用 `listBottom(height)`。 */
export const LIST_BOTTOM = SCREEN.height - SOFTKEY_BAR_HEIGHT;

/** 列表下边界（软键栏之上）。 */
export function listBottom(height: number = SCREEN.height): number {
  return height - SOFTKEY_BAR_HEIGHT;
}

/** 一屏能放下的列表行数（S60 风格单列列表）。 */
export function visibleListRows(height: number = SCREEN.height): number {
  return Math.max(1, Math.floor((listBottom(height) - LIST_TOP) / METRICS.listItemHeight));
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
 * 画单列应用列表，返回本次实际使用的 `topIndex`。
 *
 * 每行左侧图标 + 右侧名称，选中行整行高亮；超出可见行数时随选中项滚动。
 */
export function drawList(
  graphics: Graphics,
  cells: readonly ListCell[],
  selected: number,
  topIndex: number,
): number {
  const font = graphics.getFont();
  const width = graphics.surface.width;
  const height = graphics.surface.height;
  const rows = visibleListRows(height);
  const maxTop = Math.max(0, cells.length - rows);
  let top = Math.max(0, Math.min(topIndex, maxTop));
  if (selected < top) top = selected;
  if (selected >= top + rows) top = selected - rows + 1;
  top = Math.max(0, Math.min(top, maxTop));

  const iconSize = METRICS.listIcon;
  const textX = METRICS.listPadding + iconSize + 10;
  const textMaxWidth = Math.max(16, width - textX - 8);

  for (let index = 0; index < cells.length; index += 1) {
    if (index < top || index >= top + rows) continue;
    const row = index - top;
    const y = LIST_TOP + row * METRICS.listItemHeight;
    const cell = cells[index]!;
    const isSelected = index === selected;

    if (isSelected) {
      graphics.setColor(S60.cellSelectedBg);
      graphics.fillRect(0, y, width, METRICS.listItemHeight);
      graphics.setColor(S60.cellSelectedBorder);
      graphics.drawRect(0, y, width, METRICS.listItemHeight);
    } else if (row > 0) {
      // 未选中行之间细分隔线，保持 S60 列表的层次感。
      graphics.setColor(S60.listSeparator);
      graphics.fillRect(METRICS.listPadding, y, width - METRICS.listPadding * 2, 1);
    }

    const iconX = METRICS.listPadding;
    const iconY = y + ((METRICS.listItemHeight - iconSize) >> 1);
    if (cell.icon) {
      drawIcon(graphics, cell.icon, iconX, iconY, iconSize);
    } else {
      graphics.setColor(isSelected ? S60.cellSelectedBorder : S60.hintText);
      graphics.drawRoundRect(iconX + 3, iconY + 3, iconSize - 6, iconSize - 6, 5, 5);
    }

    graphics.setColor(isSelected ? S60.cellSelectedText : S60.cellText);
    const label = fitLabel(font, cell.label, textMaxWidth);
    graphics.drawString(
      label,
      textX,
      y + ((METRICS.listItemHeight - font.getHeight()) >> 1) + 1,
      Graphics.TOP | Graphics.LEFT,
    );
  }

  return top;
}
