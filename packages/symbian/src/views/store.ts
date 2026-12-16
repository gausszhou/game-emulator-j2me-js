import { METRICS, S60 } from "../theme.ts";
import { SCREEN, SOFTKEY_BAR_HEIGHT, STATUS_BAR_HEIGHT } from "../types.ts";
import { drawSoftkeyBar } from "../ui/softkeyBar.ts";
import { drawIcon, type DecodedIcon } from "../ui/icon.ts";
import type { Screen } from "../screen.ts";

/** 应用商店条目；与宿主清单里的安装状态一一对应。 */
export interface StoreItem {
  readonly name: string;
  readonly installed?: boolean;
  readonly busy?: boolean;
  /** 商店条目图标（来自清单/已安装记录）；缺失时画占位框。 */
  readonly icon?: DecodedIcon;
}

export interface StoreState {
  readonly items: readonly StoreItem[];
  readonly selected: number;
  /** 载入中/下载失败等提示。 */
  readonly message?: string;
}

function fitText(font: ReturnType<Screen["pen"]["getFont"]>, label: string, maxWidth: number): string {
  if (font.stringWidth(label) <= maxWidth) return label;
  let text = label;
  while (text.length > 1 && font.stringWidth(`${text}…`) > maxWidth) text = text.slice(0, -1);
  return `${text}…`;
}

/** 画 Symbian 内的应用商店：列表选择 + 左软键安装 + 右软键返回。 */
export function renderStore(screen: Screen, state: StoreState): void {
  const graphics = screen.begin(S60.contentBottom);
  screen.gradient(
    S60.contentTop,
    S60.contentBottom,
    0,
    STATUS_BAR_HEIGHT,
    SCREEN.width,
    SCREEN.height - STATUS_BAR_HEIGHT - SOFTKEY_BAR_HEIGHT,
  );

  graphics.setColor(S60.headerBg);
  graphics.fillRect(0, STATUS_BAR_HEIGHT, SCREEN.width, METRICS.header);
  graphics.setColor(S60.headerText);
  graphics.drawString(
    "应用商店",
    8,
    STATUS_BAR_HEIGHT + ((METRICS.header - graphics.getFont().getHeight()) >> 1),
    20,
  );

  const font = graphics.getFont();
  const top = STATUS_BAR_HEIGHT + METRICS.header;
  const bottom = SCREEN.height - SOFTKEY_BAR_HEIGHT;
  const rowHeight = METRICS.listItemHeight;
  const rows = Math.max(1, Math.floor((bottom - top) / rowHeight));

  if (state.items.length === 0) {
    graphics.setColor(S60.hintText);
    const message = state.message ?? "应用商店暂无可安装应用";
    graphics.drawString(
      fitText(font, message, SCREEN.width - 20),
      SCREEN.width >> 1,
      top + 40,
      17,
    );
  }

  const selected = Math.max(0, Math.min(state.selected, Math.max(0, state.items.length - 1)));
  const maxTop = Math.max(0, state.items.length - rows);
  let first = Math.max(0, selected - rows + 1);
  first = Math.min(first, maxTop);
  if (selected < first) first = selected;

  for (let index = first; index < state.items.length && index < first + rows; index += 1) {
    const item = state.items[index]!;
    const y = top + (index - first) * rowHeight;
    const isSelected = index === selected;
    if (isSelected) {
      graphics.setColor(S60.cellSelectedBg);
      graphics.fillRect(0, y, SCREEN.width, rowHeight);
      graphics.setColor(S60.cellSelectedBorder);
      graphics.drawRect(0, y, SCREEN.width, rowHeight);
    } else if (index > first) {
      graphics.setColor(S60.listSeparator);
      graphics.fillRect(10, y, SCREEN.width - 20, 1);
    }

    const iconSize = METRICS.listIcon;
    const iconX = 8;
    const iconY = y + ((rowHeight - iconSize) >> 1);
    if (item.icon) {
      drawIcon(graphics, item.icon, iconX, iconY, iconSize);
    } else {
      graphics.setColor(isSelected ? S60.cellSelectedBorder : S60.hintText);
      graphics.drawRoundRect(iconX + 3, iconY + 3, iconSize - 6, iconSize - 6, 5, 5);
    }

    const status = item.busy ? "安装中…" : item.installed ? "已安装" : "安装";
    const statusWidth = font.stringWidth(status);
    const textX = iconX + iconSize + 8;
    const textY = y + ((rowHeight - font.getHeight()) >> 1) + 1;
    graphics.setColor(isSelected ? S60.cellSelectedText : S60.cellText);
    graphics.drawString(
      fitText(
        font,
        item.name,
        Math.max(24, SCREEN.width - textX - statusWidth - 20),
      ),
      textX,
      textY,
      20,
    );
    graphics.setColor(isSelected ? S60.cellSelectedText : S60.hintText);
    graphics.drawString(status, SCREEN.width - 10, textY, 24);
  }

  if (state.message && state.items.length > 0) {
    graphics.setColor(S60.hintText);
    graphics.drawString(
      fitText(font, state.message, SCREEN.width - 16),
      8,
      bottom - font.getHeight() - 2,
      20,
    );
  }

  drawSoftkeyBar(graphics, state.items[selected]?.installed ? "已安装" : "安装", "返回");
}
