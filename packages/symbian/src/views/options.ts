import { METRICS, S60 } from "../theme.ts";
import { SOFTKEY_BAR_HEIGHT, STATUS_BAR_HEIGHT } from "../types.ts";
import { drawSoftkeyBar } from "../ui/softkeyBar.ts";
import type { Screen } from "../screen.ts";

/** 应用选项页的条目。顺序与 Shell 的选项索引一致。 */
export const OPTION_ITEMS = ["打开应用", "卸载应用", "卸载并保留存档", "取消"] as const;

export interface OptionsState {
  /** 当前选中的应用名；为空菜单时为 undefined。 */
  readonly appLabel?: string;
  readonly selected: number;
}

/** 画应用选项页：标题带 + 三行菜单 + 软键栏。 */
export function renderOptions(screen: Screen, state: OptionsState): void {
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
  graphics.drawString(
    state.appLabel ? `选项：${state.appLabel}` : "选项",
    8,
    STATUS_BAR_HEIGHT + ((METRICS.header - graphics.getFont().getHeight()) >> 1),
    20,
  );

  const top = STATUS_BAR_HEIGHT + METRICS.header;
  const bottom = screen.height - SOFTKEY_BAR_HEIGHT;
  const rowHeight = Math.min(
    42,
    Math.max(24, Math.floor((bottom - top) / OPTION_ITEMS.length)),
  );
  for (let index = 0; index < OPTION_ITEMS.length; index += 1) {
    const y = top + index * rowHeight;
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
    graphics.drawString(
      OPTION_ITEMS[index]!,
      14,
      y + ((rowHeight - graphics.getFont().getHeight()) >> 1) + 1,
      20,
    );
  }

  drawSoftkeyBar(graphics, "选择", "返回");
}
