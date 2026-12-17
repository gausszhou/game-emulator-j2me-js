import { Group, Text } from "zrender";
import { layoutOptions, S60 } from "@gausszhou/j2me-symbian";
import { ViewFrame } from "../components/frame.ts";
import { RowBase } from "../components/row.ts";
import { applyText, hex, setIgnored } from "../style.ts";
import type { SceneContext, ViewScene } from "../types.ts";

interface OptionRow {
  readonly base: RowBase;
  readonly label: Text;
}

/** 应用选项页：菜单与商店共用。 */
export function createOptionsScene(context: SceneContext): ViewScene {
  const root = new Group();
  const frame = new ViewFrame(context);
  frame.addTo(root);
  const rows: OptionRow[] = [];

  return {
    root,
    update(snapshot) {
      if (snapshot.view !== "options") return;
      const layout = layoutOptions(snapshot.screen, snapshot.options);
      frame.updateBackground(snapshot.screen, layout.content);
      frame.updateHeader(layout.header);

      while (rows.length < layout.rows.length) {
        const base = new RowBase(context, "options");
        const label = new Text({ style: { text: "" } });
        base.group.add(label);
        root.add(base.group);
        rows.push({ base, label });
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
        applyText(
          row.label,
          item.text,
          context.fontMode,
          hex(item.selected ? S60.cellSelectedText : S60.cellText),
        );
      }
    },
  };
}
