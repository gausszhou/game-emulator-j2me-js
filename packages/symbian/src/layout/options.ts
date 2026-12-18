import { SOFTKEY_BAR_HEIGHT, STATUS_BAR_HEIGHT, type ScreenSize } from "../types.ts";
import { contentArea, layoutHeader, type HeaderLayout } from "./chrome.ts";
import type { Rect, TextLayout } from "./primitives.ts";

/** 主菜单应用选项页的条目。顺序与 Shell 的选项索引一致。 */
export const MENU_OPTION_ITEMS = [
  "打开应用",
  "导出应用",
  "卸载应用",
  "卸载并保留存档",
  "取消",
] as const;

/** 商店已安装条目的选项页：不提供导出。 */
export const STORE_OPTION_ITEMS = [
  "打开应用",
  "卸载应用",
  "卸载并保留存档",
  "取消",
] as const;

/** 默认选项条目（主菜单应用选项）。 */
export const OPTION_ITEMS = MENU_OPTION_ITEMS;

export type OptionsSource = "menu" | "store";

export interface OptionsData {
  readonly appLabel?: string;
  readonly selected: number;
  readonly source: OptionsSource;
  readonly items: readonly string[];
}

export interface OptionRowLayout {
  readonly index: number;
  readonly rect: Rect;
  readonly selected: boolean;
  readonly separator: Rect | null;
  readonly text: TextLayout;
}

export interface OptionsSceneLayout {
  readonly content: Rect;
  readonly header: HeaderLayout;
  readonly rows: readonly OptionRowLayout[];
}

/** 选项页的几何布局；菜单与商店共用同一套条目与行高。 */
export function layoutOptions(size: ScreenSize, data: OptionsData): OptionsSceneLayout {
  const top = STATUS_BAR_HEIGHT + 20;
  const bottom = size.height - SOFTKEY_BAR_HEIGHT;
  const count = Math.max(1, data.items.length);
  const rowHeight = Math.min(42, Math.max(16, Math.floor((bottom - top) / count)));
  const rows: OptionRowLayout[] = data.items.map((label, index) => {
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
      text: {
        text: label,
        x: 14,
        y: y + (rowHeight >> 1),
        role: "normal",
        align: "left",
        verticalAlign: "middle",
      },
    };
  });
  return {
    content: contentArea(size),
    header: layoutHeader(size, data.appLabel ? `选项：${data.appLabel}` : "选项"),
    rows,
  };
}
