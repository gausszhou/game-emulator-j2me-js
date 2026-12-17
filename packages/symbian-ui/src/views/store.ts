import { Group, Text } from "zrender";
import { layoutStore, S60 } from "@gausszhou/j2me-symbian";
import { ViewFrame } from "../components/frame.ts";
import { IconSlot } from "../components/iconSlot.ts";
import { RowBase } from "../components/row.ts";
import { applyText, hex, setIgnored } from "../style.ts";
import type { SceneContext, ViewScene } from "../types.ts";

interface StoreRow {
  readonly base: RowBase;
  readonly icon: IconSlot;
  readonly name: Text;
  readonly status: Text;
}

/** 应用商店：条目图标 + 安装状态；已安装条目由 Shell 负责显示「选项」。 */
export function createStoreScene(context: SceneContext): ViewScene {
  const root = new Group();
  const frame = new ViewFrame(context);
  frame.addTo(root);
  const rowLayer = new Group();
  root.add(rowLayer);
  const empty = new Text({ style: { text: "" } });
  const message = new Text({ style: { text: "" } });
  root.add(empty);
  root.add(message);
  const rows: StoreRow[] = [];

  return {
    root,
    update(snapshot) {
      if (snapshot.view !== "store") return;
      const layout = layoutStore(snapshot.screen, snapshot.store);
      frame.updateBackground(snapshot.screen, layout.content);
      frame.updateHeader(layout.header);

      while (rows.length < layout.rows.length) {
        const base = new RowBase(context, "store");
        const icon = new IconSlot();
        const name = new Text({ style: { text: "" } });
        const status = new Text({ style: { text: "" } });
        icon.addTo(base.group);
        base.group.add(name);
        base.group.add(status);
        rowLayer.add(base.group);
        rows.push({ base, icon, name, status });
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
        row.icon.update(snapshot.store.items[item.index]?.icon, item.icon, item.selected, {
          placeholderInset: 3,
          placeholderRadius: 5,
        });
        applyText(
          row.name,
          item.name,
          context.fontMode,
          hex(item.selected ? S60.cellSelectedText : S60.cellText),
        );
        applyText(
          row.status,
          item.status,
          context.fontMode,
          hex(item.selected ? S60.cellSelectedText : S60.hintText),
        );
      }

      if (layout.empty) {
        setIgnored(empty, false);
        applyText(empty, layout.empty, context.fontMode, hex(S60.hintText));
      } else {
        setIgnored(empty, true);
      }
      if (layout.message) {
        setIgnored(message, false);
        applyText(message, layout.message, context.fontMode, hex(S60.hintText));
      } else {
        setIgnored(message, true);
      }
    },
  };
}
