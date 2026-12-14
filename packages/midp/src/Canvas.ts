import { Displayable } from "./Displayable.ts";
import type { Surface } from "@gausszhou/j2me-pal";

/**
 * MIDP 低级 UI 的画布。
 *
 * M0 只有尺寸与空的 `paint`；`Graphics`、按键回调与 `Canvas` 生命周期在 M1.5 / M3 落地。
 * 首批目标（《彩虹城堡》三款）全部是单 `Canvas` 自绘，没有 Form/List。
 */
export class Canvas extends Displayable {
  paint(_surface: Surface): void {
    // M1.5：把 Graphics 绑定到 surface，交给 MIDlet 的 paint 实现绘制。
  }
}
