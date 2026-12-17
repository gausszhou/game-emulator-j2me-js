import { METRICS } from "../theme.ts";
import { SOFTKEY_BAR_HEIGHT, STATUS_BAR_HEIGHT, type ScreenSize } from "../types.ts";
import { contentArea, layoutHeader, type HeaderLayout } from "./chrome.ts";
import type { Rect, TextLayout } from "./primitives.ts";
import type { DecodedIcon } from "../icon.ts";

/** 应用商店条目；与宿主清单里的安装状态一一对应。 */
export interface StoreItem {
  readonly name: string;
  readonly installed?: boolean;
  readonly busy?: boolean;
  /** 商店条目图标（来自清单/已安装记录）；缺失时画占位框。 */
  readonly icon?: DecodedIcon;
}

export interface StoreData {
  readonly items: readonly StoreItem[];
  readonly selected: number;
  /** 载入中/下载失败等提示。 */
  readonly message?: string;
}

export interface StoreRowLayout {
  readonly index: number;
  readonly rect: Rect;
  readonly selected: boolean;
  readonly separator: Rect | null;
  readonly icon: Rect;
  readonly iconSize: number;
  readonly name: TextLayout;
  readonly status: TextLayout;
}

export interface StoreSceneLayout {
  readonly content: Rect;
  readonly header: HeaderLayout;
  readonly rows: readonly StoreRowLayout[];
  /** 空列表时居中显示的提示。 */
  readonly empty?: TextLayout;
  /** 非空列表时贴近软键栏上方的提示。 */
  readonly message?: TextLayout;
}

/** 商店条目的状态文案。 */
export function storeStatus(item: StoreItem): string {
  return item.busy ? "安装中…" : item.installed ? "已安装" : "安装";
}

/** 商店已安装条目的左软键文案；空列表时没有可执行的安装动作。 */
export function storeSoftkeyLeft(data: StoreData): string {
  if (data.items.length === 0) return "";
  return data.items[data.selected]?.installed ? "选项" : "安装";
}

/** 按紧凑字体近似估算文字宽度，只用于给商店名称预留状态栏空间。 */
function approxTextWidth(text: string): number {
  let width = 0;
  for (const character of text) {
    width += (character.codePointAt(0) ?? 0) > 0xff ? 12 : 6;
  }
  return width;
}

/** 应用商店的几何布局。 */
export function layoutStore(size: ScreenSize, data: StoreData): StoreSceneLayout {
  const top = STATUS_BAR_HEIGHT + METRICS.header;
  const bottom = size.height - SOFTKEY_BAR_HEIGHT;
  const rowHeight = METRICS.listItemHeight;
  const visibleRows = Math.max(1, Math.floor((bottom - top) / rowHeight));
  const selected = Math.max(
    0,
    Math.min(data.selected, Math.max(0, data.items.length - 1)),
  );
  const maxTop = Math.max(0, data.items.length - visibleRows);
  let first = Math.max(0, selected - visibleRows + 1);
  first = Math.min(first, maxTop);
  if (selected < first) first = selected;

  const rows: StoreRowLayout[] = [];
  for (
    let index = first;
    index < data.items.length && index < first + visibleRows;
    index += 1
  ) {
    const item = data.items[index]!;
    const y = top + (index - first) * rowHeight;
    const isSelected = index === selected;
    const iconSize = METRICS.listIcon;
    const iconX = 8;
    const iconY = y + ((rowHeight - iconSize) >> 1);
    const status = storeStatus(item);
    const textX = iconX + iconSize + 8;
    const textY = y + (rowHeight >> 1);
    rows.push({
      index,
      rect: { x: 0, y, width: size.width, height: rowHeight },
      selected: isSelected,
      separator:
        !isSelected && index > first
          ? { x: 10, y, width: size.width - 20, height: 1 }
          : null,
      icon: { x: iconX, y: iconY, width: iconSize, height: iconSize },
      iconSize,
      name: {
        text: item.name,
        x: textX,
        y: textY,
        role: "normal",
        align: "left",
        verticalAlign: "middle",
        width: Math.max(24, size.width - textX - approxTextWidth(status) - 20),
        overflow: "truncate",
      },
      status: {
        text: status,
        x: size.width - 10,
        y: textY,
        role: "normal",
        align: "right",
        verticalAlign: "middle",
      },
    });
  }

  return {
    content: contentArea(size),
    header: layoutHeader(size, "应用商店"),
    rows,
    ...(data.items.length === 0
      ? {
          empty: {
            text: data.message ?? "应用商店暂无可安装应用",
            x: size.width >> 1,
            y: top + 40,
            role: "normal" as const,
            align: "center" as const,
            verticalAlign: "top" as const,
            width: Math.max(16, size.width - 20),
            overflow: "truncate" as const,
          },
        }
      : {}),
    ...(data.message && data.items.length > 0
      ? {
          message: {
            text: data.message,
            x: 8,
            y: bottom - 14,
            role: "normal" as const,
            align: "left" as const,
            verticalAlign: "top" as const,
            width: Math.max(16, size.width - 16),
            overflow: "truncate" as const,
          },
        }
      : {}),
  };
}
