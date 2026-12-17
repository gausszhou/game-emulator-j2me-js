import { Group, Text } from "zrender";
import { layoutTasks, S60 } from "@gausszhou/j2me-symbian";
import { ViewFrame } from "../components/frame.ts";
import { RowBase } from "../components/row.ts";
import { applyText, hex, setIgnored } from "../style.ts";
import type { SceneContext, ViewScene } from "../types.ts";

interface TaskRow {
  readonly base: RowBase;
  readonly label: Text;
}

/** 任务列表：前台与后台仍存活的 MIDlet。 */
export function createTasksScene(context: SceneContext): ViewScene {
  const root = new Group();
  const frame = new ViewFrame(context);
  frame.addTo(root);
  const rows: TaskRow[] = [];
  const empty = new Text({ style: { text: "" } });
  root.add(empty);

  return {
    root,
    update(snapshot) {
      if (snapshot.view !== "tasks") return;
      const layout = layoutTasks(snapshot.screen, snapshot.tasks);
      frame.updateBackground(snapshot.screen, layout.content);
      frame.updateHeader(layout.header);
      if (layout.empty) {
        setIgnored(empty, false);
        applyText(empty, layout.empty, context.fontMode, hex(S60.hintText));
      } else {
        setIgnored(empty, true);
      }

      while (rows.length < layout.rows.length) {
        const base = new RowBase(context, "tasks");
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
