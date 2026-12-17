import { Group, Rect, Text } from "zrender";
import { contentArea, layoutInstall, S60 } from "@gausszhou/j2me-symbian";
import { ViewFrame } from "../components/frame.ts";
import { applyRect, applyText, hex, setIgnored } from "../style.ts";
import type { SceneContext, ViewScene } from "../types.ts";

const DIALOG_BG = 0x1b344d;

/** 安装确认 / 下载 / 进度 / 结果对话框。 */
export function createInstallScene(context: SceneContext): ViewScene {
  const root = new Group();
  const frame = new ViewFrame(context);
  frame.addTo(root);
  const box = new Rect({
    style: {
      fill: hex(DIALOG_BG),
      stroke: hex(S60.cellSelectedBorder),
      lineWidth: 1,
    },
  });
  const name = new Text({ style: { text: "" } });
  const message = new Text({ style: { text: "" } });
  const progressTrack = new Rect({ style: { fill: hex(S60.statusBg) } });
  const progressFill = new Rect({ style: { fill: hex(S60.statusGlyph) } });
  const percent = new Text({ style: { text: "" } });
  root.add(box);
  root.add(name);
  root.add(message);
  root.add(progressTrack);
  root.add(progressFill);
  root.add(percent);

  return {
    root,
    update(snapshot) {
      if (snapshot.view !== "install") return;
      const state = snapshot.install;
      if (!state) {
        frame.updateBackground(snapshot.screen, contentArea(snapshot.screen));
        frame.updateHeader(undefined);
        for (const element of [box, name, message, progressTrack, progressFill, percent]) {
          setIgnored(element, true);
        }
        return;
      }

      const layout = layoutInstall(snapshot.screen, state);
      frame.updateBackground(snapshot.screen, layout.content);
      frame.updateHeader(layout.header);
      setIgnored(box, false);
      applyRect(box, layout.box);
      box.setShape({
        x: layout.box.x,
        y: layout.box.y,
        width: layout.box.width,
        height: layout.box.height,
        r: 10,
      });
      box.setStyle({
        fill: hex(DIALOG_BG),
        stroke: hex(S60.cellSelectedBorder),
        lineWidth: 1,
      });
      setIgnored(name, false);
      applyText(name, layout.name, context.fontMode, hex(S60.cellText));
      if (layout.message) {
        setIgnored(message, false);
        applyText(message, layout.message, context.fontMode, hex(S60.cellText));
      } else {
        setIgnored(message, true);
      }
      if (layout.progress) {
        setIgnored(progressTrack, false);
        setIgnored(progressFill, false);
        applyRect(progressTrack, layout.progress.track);
        applyRect(progressFill, layout.progress.fill);
        progressTrack.setStyle({ fill: hex(S60.statusBg) });
        progressFill.setStyle({ fill: hex(S60.statusGlyph) });
        if (layout.progress.percent) {
          setIgnored(percent, false);
          applyText(percent, layout.progress.percent, context.fontMode, hex(S60.cellText));
        } else {
          setIgnored(percent, true);
        }
      } else {
        for (const element of [progressTrack, progressFill, percent]) {
          setIgnored(element, true);
        }
      }
    },
  };
}
