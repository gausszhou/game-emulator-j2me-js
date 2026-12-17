import { Group, Rect } from "zrender";
import {
  S60,
  type Rect as LayoutRect,
  type ShellActivateTarget,
} from "@gausszhou/j2me-symbian";
import { applyRect, hex, setIgnored, TRANSPARENT } from "../style.ts";
import type { SceneContext } from "../types.ts";

/** 列表类行共用的选中底色、描边与分隔线；点击处理器挂在整行上。 */
export class RowBase {
  readonly group = new Group();
  readonly fill: Rect;
  readonly border: Rect;
  readonly separator: Rect;
  index = -1;

  constructor(
    context: SceneContext,
    view: ShellActivateTarget,
  ) {
    this.fill = new Rect({ style: { fill: TRANSPARENT } });
    this.border = new Rect({
      style: { fill: "none", stroke: hex(S60.cellSelectedBorder), lineWidth: 1 },
    });
    this.separator = new Rect({ style: { fill: hex(S60.listSeparator) } });
    this.group.add(this.fill);
    this.group.add(this.border);
    this.group.add(this.separator);
    this.group.on("click", () => {
      if (this.index >= 0) {
        context.emit({ kind: "activate", view, index: this.index });
      }
    });
  }

  apply(rect: LayoutRect, selected: boolean, separator: LayoutRect | null): void {
    applyRect(this.fill, rect);
    this.fill.setStyle({
      fill: selected ? hex(S60.cellSelectedBg) : TRANSPARENT,
    });
    applyRect(this.border, rect);
    setIgnored(this.border, !selected);
    if (separator) {
      applyRect(this.separator, separator);
      setIgnored(this.separator, false);
    } else {
      setIgnored(this.separator, true);
    }
  }
}
