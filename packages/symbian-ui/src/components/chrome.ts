import { Group, Rect, Text } from "zrender";
import {
  layoutSoftkeyBar,
  layoutStatusBar,
  S60,
  type ShellSnapshot,
  type SoftkeyBarLayout,
  type StatusBarLayout,
} from "@gausszhou/j2me-symbian";
import { applyRect, applyText, hex, setIgnored, TRANSPARENT } from "../style.ts";
import type { SceneContext } from "../types.ts";

/**
 * 状态栏与软键栏。永远叠在视图场景之上；全屏应用时整体隐藏。
 *
 * 软键的点击出口只发语义意图，不直接修改 Shell。
 */
export class Chrome {
  readonly group = new Group();
  private readonly context: SceneContext;
  private readonly statusGroup = new Group();
  private readonly softkeyGroup = new Group();
  private readonly statusBar: Rect;
  private readonly signalBars: readonly Rect[];
  private readonly batteryFrame: Rect;
  private readonly batteryCap: Rect;
  private readonly batteryFill: Rect;
  private readonly clock: Text;
  private readonly softkeyBar: Rect;
  private readonly softkeySeparator: Rect;
  private readonly leftHit: Rect;
  private readonly rightHit: Rect;
  private readonly leftText: Text;
  private readonly rightText: Text;
  private leftEnabled = false;
  private rightEnabled = false;
  private view: ShellSnapshot["view"] = "standby";

  constructor(context: SceneContext) {
    this.context = context;
    this.statusBar = new Rect({ style: { fill: hex(S60.statusBg) } });
    this.signalBars = Array.from({ length: 4 }, () => new Rect());
    this.batteryFrame = new Rect({
      style: { fill: "none", stroke: hex(S60.statusGlyph), lineWidth: 1 },
    });
    this.batteryCap = new Rect({ style: { fill: hex(S60.statusGlyph) } });
    this.batteryFill = new Rect({ style: { fill: hex(S60.statusGlyph) } });
    this.clock = new Text({ style: { text: "", x: 0, y: 0 } });

    this.softkeyBar = new Rect({ style: { fill: hex(S60.softkeyBg) } });
    this.softkeySeparator = new Rect({ style: { fill: hex(S60.softkeySeparator) } });
    this.leftHit = new Rect({ style: { fill: TRANSPARENT } });
    this.rightHit = new Rect({ style: { fill: TRANSPARENT } });
    this.leftText = new Text({ style: { text: "", x: 0, y: 0 } });
    this.rightText = new Text({ style: { text: "", x: 0, y: 0 } });

    this.statusGroup.add(this.statusBar);
    for (const bar of this.signalBars) this.statusGroup.add(bar);
    this.statusGroup.add(this.batteryFrame);
    this.statusGroup.add(this.batteryCap);
    this.statusGroup.add(this.batteryFill);
    this.statusGroup.add(this.clock);
    this.softkeyGroup.add(this.softkeyBar);
    this.softkeyGroup.add(this.softkeySeparator);
    this.softkeyGroup.add(this.leftHit);
    this.softkeyGroup.add(this.rightHit);
    this.softkeyGroup.add(this.leftText);
    this.softkeyGroup.add(this.rightText);
    this.group.add(this.statusGroup);
    this.group.add(this.softkeyGroup);

    this.leftHit.on("click", () => this.click("left"));
    this.leftText.on("click", () => this.click("left"));
    this.rightHit.on("click", () => this.click("right"));
    this.rightText.on("click", () => this.click("right"));
  }

  private click(side: "left" | "right"): void {
    if (side === "left" ? !this.leftEnabled : !this.rightEnabled) return;
    this.context.emit({ kind: "softkey", view: this.view, side });
  }

  update(snapshot: ShellSnapshot): void {
    this.view = snapshot.view;
    this.updateStatusBar(snapshot);
    this.updateSoftkeys(snapshot);
    const hidden = snapshot.view === "app" && snapshot.app?.fullscreen === true;
    setIgnored(this.statusGroup, hidden);
    setIgnored(this.softkeyGroup, hidden);
  }

  private updateStatusBar(snapshot: ShellSnapshot): void {
    const layout: StatusBarLayout = layoutStatusBar(snapshot.screen, snapshot.status);
    applyRect(this.statusBar, layout.bar);
    for (const [index, bar] of this.signalBars.entries()) {
      const item = layout.signalBars[index]!;
      applyRect(bar, item.rect);
      bar.setStyle({
        fill: hex(item.lit ? S60.statusGlyph : S60.statusBarDim),
      });
    }
    applyRect(this.batteryFrame, layout.batteryFrame);
    applyRect(this.batteryCap, layout.batteryCap);
    applyRect(this.batteryFill, layout.batteryFill);
    applyText(this.clock, layout.clock, this.context.fontMode, hex(S60.statusText));
  }

  private updateSoftkeys(snapshot: ShellSnapshot): void {
    const layout: SoftkeyBarLayout = layoutSoftkeyBar(snapshot.screen, snapshot.softkeys);
    applyRect(this.softkeyBar, layout.bar);
    applyRect(this.softkeySeparator, layout.separator);
    applyRect(this.leftHit, layout.leftHit);
    applyRect(this.rightHit, layout.rightHit);
    this.leftEnabled = snapshot.softkeys.left !== "";
    this.rightEnabled = snapshot.softkeys.right !== "";
    this.leftHit.cursor = this.leftEnabled ? "pointer" : "default";
    this.rightHit.cursor = this.rightEnabled ? "pointer" : "default";
    applyText(this.leftText, layout.left, this.context.fontMode, hex(S60.softkeyText));
    applyText(this.rightText, layout.right, this.context.fontMode, hex(S60.softkeyText));
  }
}
