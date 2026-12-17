import { SOFTKEY_BAR_HEIGHT, STATUS_BAR_HEIGHT, type ScreenSize } from "../types.ts";
import { contentArea } from "./chrome.ts";
import type { Rect, TextLayout } from "./primitives.ts";

/** 待机界面数据。 */
export interface StandbyData {
  readonly operator: string;
  readonly clock: string;
  readonly date: string;
  readonly hint?: string;
}

export interface StandbyLayout {
  readonly content: Rect;
  readonly operator: TextLayout;
  readonly clock: TextLayout;
  readonly date: TextLayout;
  readonly hint?: TextLayout;
}

/** 待机界面：运营商、LARGE 时钟、日期与底部提示。 */
export function layoutStandby(size: ScreenSize, data: StandbyData): StandbyLayout {
  const centerY = (size.height + STATUS_BAR_HEIGHT - SOFTKEY_BAR_HEIGHT) >> 1;
  return {
    content: contentArea(size),
    operator: {
      text: data.operator,
      x: size.width >> 1,
      y: STATUS_BAR_HEIGHT + 12,
      role: "normal",
      align: "center",
      verticalAlign: "top",
    },
    // 与旧实现一致：大号时钟在竖直中线之上，避开运营商与日期。
    clock: {
      text: data.clock,
      x: size.width >> 1,
      y: Math.max(STATUS_BAR_HEIGHT + 24, centerY - 40 - 16),
      role: "large",
      align: "center",
      verticalAlign: "top",
    },
    date: {
      text: data.date,
      x: size.width >> 1,
      y: centerY + 2,
      role: "normal",
      align: "center",
      verticalAlign: "top",
    },
    ...(data.hint === undefined
      ? {}
      : {
          hint: {
            text: data.hint,
            x: size.width >> 1,
            y: size.height - SOFTKEY_BAR_HEIGHT - 20,
            role: "normal" as const,
            align: "center" as const,
            verticalAlign: "top" as const,
          },
        }),
  };
}
