import { Group, Text } from "zrender";
import { layoutStandby, S60 } from "@gausszhou/j2me-symbian";
import { ViewFrame } from "../components/frame.ts";
import { applyText, hex, setIgnored } from "../style.ts";
import type { SceneContext, ViewScene } from "../types.ts";

/** 待机界面：运营商、大号时钟、日期与安装提示。 */
export function createStandbyScene(context: SceneContext): ViewScene {
  const root = new Group();
  const frame = new ViewFrame(context);
  frame.addTo(root);
  const operator = new Text({ style: { text: "" } });
  const clock = new Text({ style: { text: "" } });
  const date = new Text({ style: { text: "" } });
  const hint = new Text({ style: { text: "" } });
  root.add(operator);
  root.add(clock);
  root.add(date);
  root.add(hint);

  return {
    root,
    update(snapshot) {
      if (snapshot.view !== "standby") return;
      const layout = layoutStandby(snapshot.screen, snapshot.standby);
      frame.updateBackground(snapshot.screen, layout.content);
      frame.updateHeader(undefined);
      applyText(operator, layout.operator, context.fontMode, hex(S60.headerText));
      applyText(clock, layout.clock, context.fontMode, hex(S60.headerText));
      applyText(date, layout.date, context.fontMode, hex(S60.statusText));
      if (layout.hint) {
        setIgnored(hint, false);
        applyText(hint, layout.hint, context.fontMode, hex(S60.hintText));
      } else {
        setIgnored(hint, true);
      }
    },
  };
}
