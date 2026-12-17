import { METRICS } from "../theme.ts";
import { SOFTKEY_BAR_HEIGHT, STATUS_BAR_HEIGHT, type ScreenSize } from "../types.ts";
import { contentArea, layoutHeader, type HeaderLayout } from "./chrome.ts";
import { OS_LINE_HEIGHTS } from "./typography.ts";
import type { Rect, TextLayout } from "./primitives.ts";

export type InstallPhase =
  | "confirm"
  | "starting"
  | "downloading"
  | "progress"
  | "done"
  | "error";

export interface InstallState {
  readonly phase: InstallPhase;
  readonly name: string;
  readonly message?: string;
  /** 0..1，progress/downloading 阶段使用；undefined 表示进度未知。 */
  readonly progress?: number;
}

export interface InstallProgressLayout {
  readonly track: Rect;
  readonly fill: Rect;
  readonly percent?: TextLayout;
}

export interface InstallSceneLayout {
  readonly content: Rect;
  readonly header: HeaderLayout;
  readonly box: Rect;
  readonly name: TextLayout;
  readonly message?: TextLayout;
  readonly progress?: InstallProgressLayout;
}

function titleOf(phase: InstallPhase): string {
  switch (phase) {
    case "confirm":
      return "安装应用？";
    case "starting":
      return "开始安装";
    case "downloading":
      return "正在下载";
    case "progress":
      return "正在安装";
    case "done":
      return "安装完成";
    case "error":
      return "安装失败";
  }
}

/** 安装确认 / 进度 / 结果对话框的几何布局。 */
export function layoutInstall(size: ScreenSize, state: InstallState): InstallSceneLayout {
  const header = layoutHeader(size, titleOf(state.phase));
  const compact = size.height < 260;
  const boxLeft = compact ? 10 : 14;
  const boxTop = compact ? STATUS_BAR_HEIGHT + METRICS.header + 6 : 70;
  const boxWidth = size.width - boxLeft * 2;
  const boxHeight = compact
    ? Math.max(56, size.height - SOFTKEY_BAR_HEIGHT - 8 - boxTop)
    : 150;
  const box = { x: boxLeft, y: boxTop, width: boxWidth, height: boxHeight };

  const maxLines = compact ? Math.max(1, Math.floor((boxHeight - 68) / 12)) : 5;
  const message: TextLayout | undefined = state.message
    ? {
        text: state.message,
        x: size.width >> 1,
        y: boxTop + 38,
        role: "normal",
        align: "center",
        verticalAlign: "top",
        width: Math.max(16, boxWidth - 24),
        height: Math.max(OS_LINE_HEIGHTS.normal, maxLines * OS_LINE_HEIGHTS.normal),
        overflow: "breakAll",
        lineOverflow: "truncate",
      }
    : undefined;

  let progress: InstallProgressLayout | undefined;
  if (state.phase === "downloading" || state.phase === "progress") {
    const known = state.progress !== undefined;
    const ratio = Math.max(0, Math.min(1, state.progress ?? 0.12));
    const barLeft = boxLeft + 16;
    const barWidth = boxWidth - 32;
    const barTop = boxTop + boxHeight - 28;
    const innerWidth = Math.max(0, barWidth - 2);
    const fillWidth = known
      ? Math.max(0, Math.floor(innerWidth * ratio))
      : Math.max(8, Math.floor(innerWidth * ratio));
    progress = {
      track: { x: barLeft, y: barTop, width: barWidth, height: 10 },
      fill: { x: barLeft + 1, y: barTop + 1, width: fillWidth, height: 8 },
      ...(state.phase === "downloading" && known
        ? {
            percent: {
              text: `${Math.round(ratio * 100)}%`,
              x: size.width >> 1,
              y: barTop - 14,
              role: "normal" as const,
              align: "center" as const,
              verticalAlign: "top" as const,
            },
          }
        : {}),
    };
  }

  return {
    content: contentArea(size),
    header,
    box,
    name: {
      text: state.name,
      x: size.width >> 1,
      y: boxTop + 14,
      role: "normal",
      align: "center",
      verticalAlign: "top",
      width: Math.max(16, boxWidth - 16),
      overflow: "truncate",
    },
    ...(message ? { message } : {}),
    ...(progress ? { progress } : {}),
  };
}
