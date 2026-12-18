import { Group, Rect, Text } from "zrender";
import { layoutMenu, S60 } from "@gausszhou/j2me-symbian";
import { ViewFrame } from "../components/frame.ts";
import { IconSlot } from "../components/iconSlot.ts";
import { RowBase } from "../components/row.ts";
import { applyRect, applyText, hex, setIgnored, TRANSPARENT } from "../style.ts";
import type { SceneContext, ViewScene } from "../types.ts";

interface ListRow {
  readonly base: RowBase;
  readonly icon: IconSlot;
  readonly label: Text;
}

interface GridCell {
  readonly group: Group;
  readonly hit: Rect;
  readonly highlight: Rect;
  readonly border: Rect;
  readonly icon: IconSlot;
  readonly label: Text;
  index: number;
}

/** 宫格选中框圆角：小圆角更接近 S60 原生的方正高亮。 */
const GRID_SELECTED_RADIUS = 4;

/** 主菜单：单列列表与宫格，两者共用常驻行/格对象池。 */
export function createMenuScene(context: SceneContext): ViewScene {
  const root = new Group();
  const frame = new ViewFrame(context);
  frame.addTo(root);
  const emptyLines = [new Text({ style: { text: "" } }), new Text({ style: { text: "" } })];
  for (const line of emptyLines) root.add(line);
  const listGroup = new Group();
  const gridGroup = new Group();
  root.add(listGroup);
  root.add(gridGroup);

  const listRows: ListRow[] = [];
  const gridCells: GridCell[] = [];

  return {
    root,
    update(snapshot) {
      if (snapshot.view !== "menu") return;
      const layout = layoutMenu(snapshot.screen, snapshot.menu);
      frame.updateBackground(snapshot.screen, layout.content);
      frame.updateHeader(layout.header);

      for (const [index, line] of emptyLines.entries()) {
        const item = layout.empty[index];
        if (!item) {
          setIgnored(line, true);
          continue;
        }
        setIgnored(line, false);
        applyText(line, item, context.fontMode, hex(S60.hintText));
      }

      setIgnored(listGroup, layout.list === null);
      setIgnored(gridGroup, layout.grid === null);

      const listItems = layout.list?.rows ?? [];
      while (listRows.length < listItems.length) {
        const base = new RowBase(context, "menu");
        const icon = new IconSlot();
        const label = new Text({ style: { text: "" } });
        icon.addTo(base.group);
        base.group.add(label);
        listGroup.add(base.group);
        listRows.push({ base, icon, label });
      }
      for (const [index, row] of listRows.entries()) {
        const item = listItems[index];
        if (!item) {
          setIgnored(row.base.group, true);
          continue;
        }
        setIgnored(row.base.group, false);
        row.base.index = item.index;
        row.base.apply(item.rect, item.selected, item.separator);
        row.icon.update(snapshot.menu.cells[item.index]?.icon, item.icon, item.selected, {
          placeholderInset: 3,
          placeholderRadius: 5,
        });
        applyText(
          row.label,
          item.text,
          context.fontMode,
          hex(item.selected ? S60.cellSelectedText : S60.cellText),
        );
      }

      const gridItems = layout.grid?.cells ?? [];
      while (gridCells.length < gridItems.length) {
        const group = new Group();
        const hit = new Rect({ style: { fill: TRANSPARENT } });
        const highlight = new Rect({
          style: { fill: hex(S60.cellSelectedBg) },
        });
        const border = new Rect({
          style: {
            fill: "none",
            stroke: hex(S60.cellSelectedBorder),
            lineWidth: 1,
          },
        });
        const icon = new IconSlot();
        const label = new Text({ style: { text: "" } });
        group.add(hit);
        group.add(highlight);
        group.add(border);
        icon.addTo(group);
        group.add(label);
        const cell: GridCell = { group, hit, highlight, border, icon, label, index: -1 };
        group.on("click", () => {
          if (cell.index >= 0) {
            context.emit({ kind: "activate", view: "menu", index: cell.index });
          }
        });
        gridGroup.add(group);
        gridCells.push(cell);
      }
      for (const [index, cell] of gridCells.entries()) {
        const item = gridItems[index];
        if (!item) {
          setIgnored(cell.group, true);
          continue;
        }
        setIgnored(cell.group, false);
        cell.index = item.index;
        applyRect(cell.hit, item.rect);
        cell.highlight.setShape({
          x: item.highlight.x,
          y: item.highlight.y,
          width: item.highlight.width,
          height: item.highlight.height,
          r: GRID_SELECTED_RADIUS,
        });
        cell.highlight.setStyle({ fill: hex(S60.cellSelectedBg) });
        setIgnored(cell.highlight, !item.selected);
        cell.border.setShape({
          x: item.highlight.x,
          y: item.highlight.y,
          width: item.highlight.width,
          height: item.highlight.height,
          r: GRID_SELECTED_RADIUS,
        });
        setIgnored(cell.border, !item.selected);
        cell.icon.update(snapshot.menu.cells[item.index]?.icon, item.icon, item.selected, {
          placeholderInset: 0,
          placeholderRadius: 0,
        });
        applyText(
          cell.label,
          item.text,
          context.fontMode,
          hex(item.selected ? S60.cellSelectedText : S60.cellText),
        );
      }
    },
  };
}
