import { METRICS, S60 } from "../theme.ts";
import { SOFTKEY_BAR_HEIGHT, STATUS_BAR_HEIGHT } from "../types.ts";
import { drawSoftkeyBar } from "../ui/softkeyBar.ts";
import type { Screen } from "../screen.ts";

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

function wrapMessage(
  font: ReturnType<Screen["pen"]["getFont"]>,
  text: string,
  maxWidth: number,
): string[] {
  const lines: string[] = [];
  let line = "";
  for (const char of text) {
    if (line !== "" && font.stringWidth(`${line}${char}`) > maxWidth) {
      lines.push(line);
      line = char;
    } else {
      line += char;
    }
  }
  if (line !== "") lines.push(line);
  return lines;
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

/** 画安装确认 / 进度 / 结果对话框。 */
export function renderInstall(screen: Screen, state: InstallState): void {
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
  graphics.drawString(titleOf(state.phase), 8, STATUS_BAR_HEIGHT + 6, 20);

  const compact = screen.height < 260;
  const boxLeft = compact ? 10 : 14;
  const boxTop = compact ? STATUS_BAR_HEIGHT + METRICS.header + 6 : 70;
  const boxWidth = screen.width - boxLeft * 2;
  const boxHeight = compact
    ? Math.max(56, screen.height - SOFTKEY_BAR_HEIGHT - 8 - boxTop)
    : 150;
  graphics.setColor(0x1b344d);
  graphics.fillRoundRect(boxLeft, boxTop, boxWidth, boxHeight, 10, 10);
  graphics.setColor(S60.cellSelectedBorder);
  graphics.drawRoundRect(boxLeft, boxTop, boxWidth, boxHeight, 10, 10);

  graphics.setColor(S60.cellText);
  const name = wrapMessage(graphics.getFont(), state.name, boxWidth - 16)[0] ?? state.name;
  graphics.drawString(name, screen.width >> 1, boxTop + 14, 17);
  if (state.message) {
    const lines = wrapMessage(graphics.getFont(), state.message, boxWidth - 24);
    const maxLines = compact ? Math.max(1, Math.floor((boxHeight - 68) / 12)) : 5;
    let y = boxTop + 38;
    for (const line of lines.slice(0, maxLines)) {
      graphics.drawString(line, screen.width >> 1, y, 17);
      y += 12;
    }
  }

  if (state.phase === "downloading" || state.phase === "progress") {
    const known = state.progress !== undefined;
    const ratio = Math.max(0, Math.min(1, state.progress ?? 0.12));
    const barLeft = boxLeft + 16;
    const barWidth = boxWidth - 32;
    const barTop = boxTop + boxHeight - 28;
    graphics.setColor(0x0b1a26);
    graphics.fillRect(barLeft, barTop, barWidth, 10);
    graphics.setColor(S60.statusGlyph);
    const fillWidth = known
      ? Math.max(0, Math.floor((barWidth - 2) * ratio))
      : Math.max(8, Math.floor((barWidth - 2) * ratio));
    graphics.fillRect(barLeft + 1, barTop + 1, fillWidth, 8);
    if (state.phase === "downloading" && known) {
      graphics.setColor(S60.cellText);
      graphics.drawString(`${Math.round(ratio * 100)}%`, screen.width >> 1, barTop - 14, 17);
    }
  }

  if (state.phase === "confirm") drawSoftkeyBar(graphics, "安装", "取消");
  else if (state.phase === "starting" || state.phase === "downloading" || state.phase === "progress") {
    drawSoftkeyBar(graphics, "", "");
  } else drawSoftkeyBar(graphics, "确定", "");
}
