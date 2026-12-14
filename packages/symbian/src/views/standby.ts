import { Font } from "@gausszhou/j2me";
import { S60 } from "../theme.ts";
import { SCREEN, SOFTKEY_BAR_HEIGHT, STATUS_BAR_HEIGHT } from "../types.ts";
import { drawSoftkeyBar } from "../ui/softkeyBar.ts";
import type { Screen } from "../screen.ts";

/** 待机界面内容。 */
export interface StandbyState {
  readonly operator: string;
  readonly clock: string;
  readonly date: string;
  /** 是否还有未读提示（这里用来显示安装数量之类的提示）。 */
  readonly hint?: string;
}

/** 画待机界面。 */
export function renderStandby(screen: Screen, state: StandbyState): void {
  const graphics = screen.begin(S60.contentBottom);
  screen.gradient(
    S60.contentTop,
    S60.contentBottom,
    0,
    STATUS_BAR_HEIGHT,
    SCREEN.width,
    SCREEN.height - STATUS_BAR_HEIGHT - SOFTKEY_BAR_HEIGHT,
  );

  const centerY = (SCREEN.height + STATUS_BAR_HEIGHT - SOFTKEY_BAR_HEIGHT) >> 1;

  graphics.setColor(S60.headerText);
  graphics.drawString(state.operator, SCREEN.width >> 1, STATUS_BAR_HEIGHT + 12, 17);

  // 待机时钟用 LARGE + 粗体，S60 待机界面就是这么显眼的。
  const normal = graphics.getFont();
  const large = Font.getFont(Font.FACE_SYSTEM, Font.STYLE_BOLD, Font.SIZE_LARGE);
  graphics.setFont(large);
  graphics.setColor(S60.headerText);
  graphics.drawString(state.clock, SCREEN.width >> 1, centerY - 40 - large.getHeight(), 17);
  graphics.setFont(normal);

  graphics.setColor(S60.statusText);
  graphics.drawString(state.date, SCREEN.width >> 1, centerY + 2, 17);

  if (state.hint) {
    graphics.setColor(S60.hintText);
    graphics.drawString(state.hint, SCREEN.width >> 1, SCREEN.height - SOFTKEY_BAR_HEIGHT - 20, 17);
  }

  drawSoftkeyBar(graphics, "菜单", "演示");
}
