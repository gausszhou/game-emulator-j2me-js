import { Group, Image, Rect } from "zrender";
import { S60, type DecodedIcon, type Rect as LayoutRect } from "@gausszhou/j2me-symbian";
import { iconCanvas } from "../icons.ts";
import { hex, setIgnored } from "../style.ts";

export interface IconSlotOptions {
  /** 占位框相对图标矩形的内缩。 */
  readonly placeholderInset: number;
  /** 占位框圆角；0 表示直角。 */
  readonly placeholderRadius: number;
}

/** 图标槽：有图标时贴最近邻放大后的像素图，没有时显示占位框。 */
export class IconSlot {
  readonly image: Image;
  readonly placeholder: Rect;

  constructor() {
    this.image = new Image({ style: { image: undefined } });
    this.placeholder = new Rect({
      style: { fill: "none", stroke: hex(S60.hintText), lineWidth: 1 },
    });
    this.image.ignore = true;
    this.placeholder.ignore = true;
  }

  addTo(group: Group): void {
    group.add(this.image);
    group.add(this.placeholder);
  }

  update(
    icon: DecodedIcon | undefined,
    rect: LayoutRect,
    selected: boolean,
    options: IconSlotOptions,
  ): void {
    if (icon) {
      setIgnored(this.image, false);
      setIgnored(this.placeholder, true);
      this.image.setStyle({
        image: iconCanvas(icon, rect.width, rect.height),
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
      });
      this.image.dirty();
      return;
    }
    setIgnored(this.image, true);
    setIgnored(this.placeholder, false);
    this.placeholder.setShape({
      x: rect.x + options.placeholderInset,
      y: rect.y + options.placeholderInset,
      width: Math.max(1, rect.width - options.placeholderInset * 2),
      height: Math.max(1, rect.height - options.placeholderInset * 2),
      r: options.placeholderRadius,
    });
    this.placeholder.setStyle({
      fill: "none",
      stroke: hex(selected ? S60.cellSelectedBorder : S60.hintText),
      lineWidth: 1,
    });
  }
}
