import { METRICS, S60 } from "../theme.ts";
import { SOFTKEY_BAR_HEIGHT, STATUS_BAR_HEIGHT } from "../types.ts";
import { drawSoftkeyBar } from "../ui/softkeyBar.ts";
import type { Screen } from "../screen.ts";

export interface TaskListState {
  readonly labels: readonly string[];
  readonly selected: number;
  readonly active?: string;
}

/** 画任务列表：列出前台与后台仍存活的 MIDlet。 */
export function renderTasks(screen: Screen, state: TaskListState): void {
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
  graphics.drawString("任务", 8, STATUS_BAR_HEIGHT + ((METRICS.header - graphics.getFont().getHeight()) >> 1), 20);

  const top = STATUS_BAR_HEIGHT + METRICS.header;
  const bottom = screen.height - SOFTKEY_BAR_HEIGHT;
  const available = Math.max(1, bottom - top);
  const rowHeight = Math.min(
    42,
    Math.max(24, Math.floor(available / Math.max(1, state.labels.length))),
  );
  const rows = Math.max(1, Math.floor(available / rowHeight));
  if (state.labels.length === 0) {
    graphics.setColor(S60.hintText);
    graphics.drawString("没有运行中的应用", screen.width >> 1, top + 40, 17);
  }
  const maxTop = Math.max(0, state.labels.length - rows);
  let first = Math.max(0, Math.min(state.selected - rows + 1, maxTop));
  if (state.selected < first) first = state.selected;
  for (let index = first; index < state.labels.length && index < first + rows; index += 1) {
    const y = top + (index - first) * rowHeight;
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
    const suffix = state.labels[index] === state.active ? "  ●" : "";
    graphics.drawString(
      `${state.labels[index]}${suffix}`,
      12,
      y + ((rowHeight - graphics.getFont().getHeight()) >> 1) + 1,
      20,
    );
  }
  drawSoftkeyBar(graphics, "清空", "返回");
}
