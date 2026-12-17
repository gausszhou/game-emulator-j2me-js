import { SOFTKEY_BAR_HEIGHT, STATUS_BAR_HEIGHT, type ScreenSize } from "../types.ts";
import { contentArea, layoutHeader, type HeaderLayout } from "./chrome.ts";
import type { Rect, TextLayout } from "./primitives.ts";

export interface SettingsItem {
  readonly key: string;
  readonly label: string;
  readonly value?: string;
}

export interface SettingsData {
  readonly items: readonly SettingsItem[];
  readonly selected: number;
}

export interface SettingsRowLayout {
  readonly index: number;
  readonly rect: Rect;
  readonly selected: boolean;
  readonly separator: Rect | null;
  readonly label: TextLayout;
  readonly value?: TextLayout;
}

export interface SettingsSceneLayout {
  readonly content: Rect;
  readonly header: HeaderLayout;
  readonly rows: readonly SettingsRowLayout[];
}

/** 设置页的几何布局：条目名居左，当前值居右。 */
export function layoutSettings(size: ScreenSize, data: SettingsData): SettingsSceneLayout {
  const top = STATUS_BAR_HEIGHT + 20;
  const bottom = size.height - SOFTKEY_BAR_HEIGHT;
  const rowHeight = Math.min(
    42,
    Math.max(24, Math.floor((bottom - top) / Math.max(1, data.items.length))),
  );
  const rows: SettingsRowLayout[] = data.items.map((item, index) => {
    const y = top + index * rowHeight;
    const selected = index === data.selected;
    return {
      index,
      rect: { x: 0, y, width: size.width, height: rowHeight },
      selected,
      separator:
        !selected && index > 0
          ? { x: 8, y, width: size.width - 16, height: 1 }
          : null,
      label: {
        text: item.label,
        x: 12,
        y: y + (rowHeight >> 1),
        role: "normal",
        align: "left",
        verticalAlign: "middle",
      },
      ...(item.value
        ? {
            value: {
              text: item.value,
              x: size.width - 12,
              y: y + (rowHeight >> 1),
              role: "normal" as const,
              align: "right" as const,
              verticalAlign: "middle" as const,
            },
          }
        : {}),
    };
  });
  return {
    content: contentArea(size),
    header: layoutHeader(size, "设置"),
    rows,
  };
}
