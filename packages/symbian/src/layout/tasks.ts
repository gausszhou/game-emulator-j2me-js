import { SOFTKEY_BAR_HEIGHT, STATUS_BAR_HEIGHT, type ScreenSize } from "../types.ts";
import { contentArea, layoutHeader, type HeaderLayout } from "./chrome.ts";
import type { Rect, TextLayout } from "./primitives.ts";

export interface TasksData {
  readonly labels: readonly string[];
  readonly selected: number;
  readonly active?: string;
}

export interface TaskRowLayout {
  readonly index: number;
  readonly rect: Rect;
  readonly selected: boolean;
  readonly separator: Rect | null;
  readonly text: TextLayout;
}

export interface TasksSceneLayout {
  readonly content: Rect;
  readonly header: HeaderLayout;
  readonly rows: readonly TaskRowLayout[];
  readonly empty?: TextLayout;
}

/** 任务列表的几何布局。 */
export function layoutTasks(size: ScreenSize, data: TasksData): TasksSceneLayout {
  const top = STATUS_BAR_HEIGHT + 20;
  const bottom = size.height - SOFTKEY_BAR_HEIGHT;
  const available = Math.max(1, bottom - top);
  const rowHeight = Math.min(
    42,
    Math.max(24, Math.floor(available / Math.max(1, data.labels.length))),
  );
  const rows = Math.max(1, Math.floor(available / rowHeight));
  const maxTop = Math.max(0, data.labels.length - rows);
  let first = Math.max(0, Math.min(data.selected - rows + 1, maxTop));
  if (data.selected < first) first = data.selected;

  const items: TaskRowLayout[] = [];
  for (let index = first; index < data.labels.length && index < first + rows; index += 1) {
    const y = top + (index - first) * rowHeight;
    const selected = index === data.selected;
    items.push({
      index,
      rect: { x: 0, y, width: size.width, height: rowHeight },
      selected,
      separator:
        !selected && index > 0
          ? { x: 8, y, width: size.width - 16, height: 1 }
          : null,
      text: {
        text: `${data.labels[index]}${data.labels[index] === data.active ? "  ●" : ""}`,
        x: 12,
        y: y + (rowHeight >> 1),
        role: "normal",
        align: "left",
        verticalAlign: "middle",
        width: Math.max(16, size.width - 24),
        overflow: "truncate",
      },
    });
  }

  return {
    content: contentArea(size),
    header: layoutHeader(size, "任务"),
    rows: items,
    ...(data.labels.length === 0
      ? {
          empty: {
            text: "没有运行中的应用",
            x: size.width >> 1,
            y: top + 40,
            role: "normal" as const,
            align: "center" as const,
            verticalAlign: "top" as const,
          },
        }
      : {}),
  };
}
