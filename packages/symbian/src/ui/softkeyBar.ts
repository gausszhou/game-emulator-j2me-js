import type { Graphics } from "@gausszhou/j2me";
import { S60 } from "../theme.ts";
import { SOFTKEY_BAR_HEIGHT } from "../types.ts";

/**
 * 画底部软键栏。S60 的左软键通常是「选项」，右软键是「返回/退出」。
 *
 * 文案由视图决定，这里只负责摆放：左对齐在左半、右对齐在右半。
 */
export function drawSoftkeyBar(graphics: Graphics, left: string, right: string): void {
  const width = graphics.surface.width;
  const top = graphics.surface.height - SOFTKEY_BAR_HEIGHT;
  graphics.setColor(S60.softkeyBg);
  graphics.fillRect(0, top, width, SOFTKEY_BAR_HEIGHT);
  // 一条细分隔线，让软键栏与内容区分开。
  graphics.setColor(S60.softkeySeparator);
  graphics.fillRect(0, top, width, 1);

  const font = graphics.getFont();
  const textY = top + ((SOFTKEY_BAR_HEIGHT - font.getHeight()) >> 1);
  graphics.setColor(S60.softkeyText);
  graphics.drawString(left, 8, textY, 20);
  graphics.drawString(right, width - 8, textY, 24);
}
