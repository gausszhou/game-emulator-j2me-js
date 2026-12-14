import type { Surface } from "@gausszhou/j2me-pal";

/**
 * LCDUI 的可显示对象（`Canvas`、后续的 `Screen` 家族）。
 *
 * `paint` 由宿主在系统事件线程上调用一次，绘制结果只写进 surface（ADR-0005）。
 */
export abstract class Displayable {
  readonly width: number;
  readonly height: number;

  constructor(width: number, height: number) {
    this.width = width;
    this.height = height;
  }

  abstract paint(surface: Surface): void;
}
