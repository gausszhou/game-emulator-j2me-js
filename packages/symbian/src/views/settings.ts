import { METRICS, S60 } from "../theme.ts";
import { SOFTKEY_BAR_HEIGHT, STATUS_BAR_HEIGHT } from "../types.ts";
import { drawSoftkeyBar } from "../ui/softkeyBar.ts";
import type { Screen } from "../screen.ts";

export interface SettingsItem {
  readonly key: string;
  readonly label: string;
  readonly value?: string;
}

export interface SettingsState {
  readonly items: readonly SettingsItem[];
  readonly selected: number;
}

/** 画系统设置页：条目名居左，当前值居右。 */
export function renderSettings(screen: Screen, state: SettingsState): void {
  const graphics = screen.begin(S60.contentBottom);
  screen.gradient(
    S60.contentTop,
    S60.contentBottom,
    0,
    STATUS_BAR_HEIGHT,
    screen.width,
    screen.height - STATUS_BAR_HEIGHT - SOFTKEY_BAR_HEIGHT,
  );

  graphics.setColor(S60.headerBg);
  graphics.fillRect(0, STATUS_BAR_HEIGHT, screen.width, METRICS.header);
  graphics.setColor(S60.headerText);
  graphics.drawString("设置", 8, STATUS_BAR_HEIGHT + ((METRICS.header - graphics.getFont().getHeight()) >> 1), 20);

  const top = STATUS_BAR_HEIGHT + METRICS.header;
  const bottom = screen.height - SOFTKEY_BAR_HEIGHT;
  const rowHeight = Math.min(
    42,
    Math.max(24, Math.floor((bottom - top) / Math.max(1, state.items.length))),
  );
  for (let index = 0; index < state.items.length; index += 1) {
    const y = top + index * rowHeight;
    const item = state.items[index]!;
    const isSelected = index === state.selected;
    if (isSelected) {
      graphics.setColor(S60.cellSelectedBg);
      graphics.fillRect(0, y, screen.width, rowHeight);
      graphics.setColor(S60.cellSelectedBorder);
      graphics.drawRect(0, y, screen.width, rowHeight);
    } else if (index > 0) {
      graphics.setColor(S60.listSeparator);
      graphics.fillRect(8, y, screen.width - 16, 1);
    }
    graphics.setColor(isSelected ? S60.cellSelectedText : S60.cellText);
    const textY = y + ((rowHeight - graphics.getFont().getHeight()) >> 1) + 1;
    graphics.drawString(item.label, 12, textY, 20);
    if (item.value) graphics.drawString(item.value, screen.width - 12, textY, 24);
  }
  drawSoftkeyBar(graphics, "修改", "返回");
}
