import type { Group } from "zrender";
import { Rect, Text } from "zrender";
import {
  S60,
  type HeaderLayout,
  type Rect as LayoutRect,
  type ScreenSize,
} from "@gausszhou/j2me-symbian";
import { applyRect, applyText, contentGradient, hex, setIgnored } from "../style.ts";
import type { SceneContext } from "../types.ts";

/**
 * 系统页面共用的底图、内容渐变与标题带。
 *
 * 背景与标题对象常驻，视图切换时只更新形状/文字；旧像素渲染里的
 * `screen.begin + gradient + header` 由这里一次性替代。
 */
export class ViewFrame {
  readonly background: Rect;
  readonly contentBg: Rect;
  private readonly context: SceneContext;
  private readonly headerBar: Rect;
  private readonly title: Text;
  private readonly trailing: Text;

  constructor(context: SceneContext) {
    this.context = context;
    this.background = new Rect({
      shape: { x: 0, y: 0, width: 0, height: 0 },
      style: { fill: hex(S60.contentBottom) },
    });
    this.contentBg = new Rect({
      shape: { x: 0, y: 0, width: 0, height: 0 },
      style: { fill: contentGradient },
    });
    this.headerBar = new Rect({
      shape: { x: 0, y: 0, width: 0, height: 0 },
      style: { fill: hex(S60.headerBg) },
    });
    this.title = new Text({ style: { text: "", x: 0, y: 0 } });
    this.trailing = new Text({ style: { text: "", x: 0, y: 0 } });
    this.headerBar.ignore = true;
    this.title.ignore = true;
    this.trailing.ignore = true;
  }

  addTo(root: Group): void {
    root.add(this.background);
    root.add(this.contentBg);
    root.add(this.headerBar);
    root.add(this.title);
    root.add(this.trailing);
  }

  updateBackground(size: ScreenSize, content: LayoutRect): void {
    this.background.setShape({
      x: 0,
      y: 0,
      width: size.width,
      height: size.height,
    });
    this.background.setStyle({ fill: hex(S60.contentBottom) });
    applyRect(this.contentBg, content);
    this.contentBg.setStyle({ fill: contentGradient });
  }

  updateHeader(header: HeaderLayout | undefined): void {
    if (!header) {
      setIgnored(this.headerBar, true);
      setIgnored(this.title, true);
      setIgnored(this.trailing, true);
      return;
    }
    setIgnored(this.headerBar, false);
    applyRect(this.headerBar, header.bar);
    this.headerBar.setStyle({ fill: hex(S60.headerBg) });
    setIgnored(this.title, false);
    applyText(this.title, header.title, this.context.fontMode, hex(S60.headerText));
    if (header.trailing) {
      setIgnored(this.trailing, false);
      applyText(this.trailing, header.trailing, this.context.fontMode, hex(S60.headerText));
    } else {
      setIgnored(this.trailing, true);
    }
  }
}
