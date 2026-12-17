import { Group, Text } from "zrender";
import { layoutSettings, S60 } from "@gausszhou/j2me-symbian";
import { ViewFrame } from "../components/frame.ts";
import { RowBase } from "../components/row.ts";
import { applyText, hex, setIgnored } from "../style.ts";
import type { SceneContext, ViewScene } from "../types.ts";

interface SettingRow {
  readonly base: RowBase;
  readonly label: Text;
  readonly value: Text;
}

/** 设置页：条目名居左，当前值居右。 */
export function createSettingsScene(context: SceneContext): ViewScene {
  const root = new Group();
  const frame = new ViewFrame(context);
  frame.addTo(root);
  const rows: SettingRow[] = [];

  return {
    root,
    update(snapshot) {
      if (snapshot.view !== "settings") return;
      const layout = layoutSettings(snapshot.screen, snapshot.settings);
      frame.updateBackground(snapshot.screen, layout.content);
      frame.updateHeader(layout.header);

      while (rows.length < layout.rows.length) {
        const base = new RowBase(context, "settings");
        const label = new Text({ style: { text: "" } });
        const value = new Text({ style: { text: "" } });
        base.group.add(label);
        base.group.add(value);
        root.add(base.group);
        rows.push({ base, label, value });
      }
      for (const [index, row] of rows.entries()) {
        const item = layout.rows[index];
        if (!item) {
          setIgnored(row.base.group, true);
          continue;
        }
        setIgnored(row.base.group, false);
        row.base.index = item.index;
        row.base.apply(item.rect, item.selected, item.separator);
        const fill = item.selected ? S60.cellSelectedText : S60.cellText;
        applyText(row.label, item.label, context.fontMode, hex(fill));
        if (item.value) {
          setIgnored(row.value, false);
          applyText(row.value, item.value, context.fontMode, hex(fill));
        } else {
          setIgnored(row.value, true);
        }
      }
    },
  };
}
