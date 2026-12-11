import type { Displayable } from "./Displayable.ts";

/**
 * 显示管理：一个 MIDlet 只有一个 `Display`，同一时刻只显示一个 `Displayable`。
 *
 * M0 只有 `setCurrent` / `getCurrent`；`callSerially`、`serviceRepaints` 与
 * 显示栈语义在 M3.1 落地。
 */
export class Display {
  private current: Displayable | null = null;

  setCurrent(next: Displayable | null): void {
    this.current = next;
  }

  getCurrent(): Displayable | null {
    return this.current;
  }
}
