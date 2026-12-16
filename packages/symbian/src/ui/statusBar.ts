import type { Graphics } from "@gausszhou/j2me";
import { S60 } from "../theme.ts";
import { STATUS_BAR_HEIGHT } from "../types.ts";

/** 状态栏内容。都可由宿主注入，便于测试固定时间。 */
export interface StatusInfo {
  readonly clock: string;
  /** 信号强度 0–4，缺省 4。 */
  readonly signal?: number;
  /** 电量 0–100，缺省 100。 */
  readonly battery?: number;
}

/** 画顶部状态栏：信号格、时钟、电池。宽度取自绘制目标 surface。 */
export function drawStatusBar(graphics: Graphics, info: StatusInfo): void {
  const width = graphics.surface.width;
  const height = STATUS_BAR_HEIGHT;
  graphics.setColor(S60.statusBg);
  graphics.fillRect(0, 0, width, height);

  // 信号格：点亮的用前景色，未点亮的用暗色，保证 4 格位置固定。
  const signal = Math.max(0, Math.min(4, info.signal ?? 4));
  for (let bar = 0; bar < 4; bar += 1) {
    const barHeight = 3 + bar * 2;
    graphics.setColor(bar < signal ? S60.statusGlyph : S60.statusBarDim);
    graphics.fillRect(6 + bar * 4, height - 4 - barHeight, 3, barHeight);
  }

  // 电池：外框 + 右侧正极 + 内部电量。
  const battery = Math.max(0, Math.min(100, info.battery ?? 100));
  const batteryX = width - 24;
  const batteryY = height - 11;
  graphics.setColor(S60.statusGlyph);
  graphics.drawRect(batteryX, batteryY, 16, 8);
  graphics.fillRect(batteryX + 16, batteryY + 2, 2, 4);
  graphics.fillRect(batteryX + 2, batteryY + 2, Math.round((12 * battery) / 100), 4);

  graphics.setFont(graphics.getFont());
  graphics.setColor(S60.statusText);
  graphics.drawString(info.clock, width >> 1, (height - graphics.getFont().getHeight()) >> 1, 17);
}
