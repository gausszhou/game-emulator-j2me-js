import { METRICS } from "../theme.ts";
import {
  SOFTKEY_BAR_HEIGHT,
  STATUS_BAR_HEIGHT,
  type ScreenSize,
} from "../types.ts";
import type { Rect, TextLayout } from "./primitives.ts";

/** 状态栏内容。由 Shell 填入固定时钟/信号/电量，便于测试。 */
export interface StatusInfo {
  readonly clock: string;
  readonly signal: number;
  readonly battery: number;
}

/** 左右软键文案；空串表示该软键当前不可用。 */
export interface SoftkeyLabels {
  readonly left: string;
  readonly right: string;
}

export interface StatusBarLayout {
  readonly bar: Rect;
  readonly signalBars: readonly {
    readonly index: number;
    readonly lit: boolean;
    readonly rect: Rect;
  }[];
  readonly batteryFrame: Rect;
  readonly batteryCap: Rect;
  readonly batteryFill: Rect;
  readonly clock: TextLayout;
}

export interface SoftkeyBarLayout {
  readonly bar: Rect;
  readonly separator: Rect;
  readonly leftHit: Rect;
  readonly rightHit: Rect;
  readonly left: TextLayout;
  readonly right: TextLayout;
}

export interface HeaderLayout {
  readonly bar: Rect;
  readonly title: TextLayout;
  readonly trailing?: TextLayout;
}

/** 状态栏与软键栏之间的内容区（标题带叠在它的上沿）。 */
export function contentArea(size: ScreenSize): Rect {
  return {
    x: 0,
    y: STATUS_BAR_HEIGHT,
    width: size.width,
    height: size.height - STATUS_BAR_HEIGHT - SOFTKEY_BAR_HEIGHT,
  };
}

/** 顶部状态栏：4 格信号、电池与时钟。 */
export function layoutStatusBar(size: ScreenSize, info: StatusInfo): StatusBarLayout {
  const height = STATUS_BAR_HEIGHT;
  const signal = Math.max(0, Math.min(4, info.signal));
  const battery = Math.max(0, Math.min(100, info.battery));
  const batteryX = size.width - 24;
  const batteryHeight = 8;
  const batteryY = (height - batteryHeight) >> 1;
  // 信号格底边对齐；以最高一格为准在状态栏内垂直居中。
  const maxSignalHeight = 3 + 3 * 2;
  const signalBottom = ((height - maxSignalHeight) >> 1) + maxSignalHeight;
  return {
    bar: { x: 0, y: 0, width: size.width, height },
    signalBars: Array.from({ length: 4 }, (_, index) => {
      const barHeight = 3 + index * 2;
      return {
        index,
        lit: index < signal,
        rect: {
          x: 6 + index * 4,
          y: signalBottom - barHeight,
          width: 3,
          height: barHeight,
        },
      };
    }),
    batteryFrame: { x: batteryX, y: batteryY, width: 16, height: batteryHeight },
    batteryCap: { x: batteryX + 16, y: batteryY + 2, width: 2, height: 4 },
    batteryFill: {
      x: batteryX + 2,
      y: batteryY + 2,
      width: Math.round((12 * battery) / 100),
      height: 4,
    },
    clock: {
      text: info.clock,
      x: size.width >> 1,
      y: height >> 1,
      role: "normal",
      align: "center",
      verticalAlign: "middle",
    },
  };
}

/** 底部软键栏；点击命中区按左右半屏划分，文案为空时不应当作可点击。 */
export function layoutSoftkeyBar(
  size: ScreenSize,
  labels: SoftkeyLabels,
): SoftkeyBarLayout {
  const top = size.height - SOFTKEY_BAR_HEIGHT;
  return {
    bar: { x: 0, y: top, width: size.width, height: SOFTKEY_BAR_HEIGHT },
    separator: { x: 0, y: top, width: size.width, height: 1 },
    leftHit: {
      x: 0,
      y: top,
      width: size.width >> 1,
      height: SOFTKEY_BAR_HEIGHT,
    },
    rightHit: {
      x: size.width >> 1,
      y: top,
      width: size.width - (size.width >> 1),
      height: SOFTKEY_BAR_HEIGHT,
    },
    left: {
      text: labels.left,
      x: 8,
      y: top + (SOFTKEY_BAR_HEIGHT >> 1),
      role: "normal",
      align: "left",
      verticalAlign: "middle",
    },
    right: {
      text: labels.right,
      x: size.width - 8,
      y: top + (SOFTKEY_BAR_HEIGHT >> 1),
      role: "normal",
      align: "right",
      verticalAlign: "middle",
    },
  };
}

/** 标题带：左侧标题，右侧可选计数/状态。 */
export function layoutHeader(
  size: ScreenSize,
  title: string,
  trailing?: string,
): HeaderLayout {
  const bar = {
    x: 0,
    y: STATUS_BAR_HEIGHT,
    width: size.width,
    height: METRICS.header,
  };
  const textY = STATUS_BAR_HEIGHT + (METRICS.header >> 1);
  const trailingWidth = trailing === undefined ? 0 : Math.max(16, trailing.length * 6);
  return {
    bar,
    title: {
      text: title,
      x: 8,
      y: textY,
      role: "normal",
      align: "left",
      verticalAlign: "middle",
      width: Math.max(16, size.width - 16 - trailingWidth),
      overflow: "truncate",
    },
    ...(trailing === undefined
      ? {}
      : {
          trailing: {
            text: trailing,
            x: size.width - 8,
            y: textY,
            role: "normal" as const,
            align: "right" as const,
            verticalAlign: "middle" as const,
          },
        }),
  };
}
