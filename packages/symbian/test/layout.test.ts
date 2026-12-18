import { describe, expect, it } from "vitest";
import {
  appArea,
  DEFAULT_SCREEN_SIZE,
  nextScreenSizeId,
  resolveScreenSize,
  SCREEN,
  SCREEN_SIZES,
  screenSizeId,
  screenSizeLabel,
  SOFTKEY_BAR_HEIGHT,
  STATUS_BAR_HEIGHT,
} from "../src/types.ts";
import {
  contentArea,
  layoutHeader,
  layoutSoftkeyBar,
  layoutStatusBar,
} from "../src/layout/chrome.ts";
import { layoutInstall } from "../src/layout/install.ts";
import { layoutMenu, LIST_TOP, normalizeMenuTop, visibleListRows, visibleRows } from "../src/layout/menu.ts";
import { layoutOptions } from "../src/layout/options.ts";
import { layoutSettings } from "../src/layout/settings.ts";
import { layoutStore, storeSoftkeyLeft, storeStatus } from "../src/layout/store.ts";
import { layoutTasks } from "../src/layout/tasks.ts";
import type { GridCell } from "../src/layout/menu.ts";

const cells = (count: number): GridCell[] =>
  Array.from({ length: count }, (_, index) => ({ label: `应用 ${index + 1}` }));

describe("分辨率档案", () => {
  it("提供最大 240×320 的五套竖屏尺寸，默认 240×320", () => {
    expect(SCREEN).toEqual({ width: 240, height: 320 });
    expect(SCREEN_SIZES.map((size) => [size.id, size.label, size.width, size.height])).toEqual([
      ["128x160", "128×160", 128, 160],
      ["176x208", "176×208", 176, 208],
      ["176x220", "176×220", 176, 220],
      ["208x208", "208×208", 208, 208],
      ["240x320", "240×320", 240, 320],
    ]);
    expect(DEFAULT_SCREEN_SIZE.id).toBe("240x320");
    expect(screenSizeId({ width: 176, height: 208 })).toBe("176x208");
    expect(screenSizeLabel({ width: 176, height: 208 })).toBe("176×208");
    expect(screenSizeId({ width: 360, height: 640 })).toBe("240x320");
    expect(nextScreenSizeId("240x320")).toBe("128x160");
    expect(nextScreenSizeId("176x208")).toBe("176x220");
    expect(resolveScreenSize("176x208")).toEqual({ width: 176, height: 208 });
    expect(resolveScreenSize("bogus")).toEqual(SCREEN);
  });

  it("非全屏应用区扣掉两条栏，全屏占满整屏", () => {
    expect(appArea(false)).toEqual({
      y: STATUS_BAR_HEIGHT,
      height: SCREEN.height - STATUS_BAR_HEIGHT - SOFTKEY_BAR_HEIGHT,
    });
    expect(appArea(true)).toEqual({ y: 0, height: SCREEN.height });
    expect(contentArea({ width: 176, height: 208 })).toEqual({
      x: 0,
      y: STATUS_BAR_HEIGHT,
      width: 176,
      height: 208 - STATUS_BAR_HEIGHT - SOFTKEY_BAR_HEIGHT,
    });
  });
});

describe("状态栏与软键栏布局", () => {
  it("4 格信号按强度点亮，电池按百分比填充，时钟居中", () => {
    const layout = layoutStatusBar(
      { width: 240, height: 320 },
      { clock: "10:30", signal: 2, battery: 63 },
    );
    expect(layout.bar).toEqual({ x: 0, y: 0, width: 240, height: STATUS_BAR_HEIGHT });
    expect(layout.signalBars).toHaveLength(4);
    expect(layout.signalBars.filter((bar) => bar.lit).map((bar) => bar.index)).toEqual([0, 1]);
    expect(layout.batteryFill.width).toBe(Math.round((12 * 63) / 100));
    expect(layout.batteryFrame.x).toBe(216);
    expect(layout.clock.text).toBe("10:30");
    expect(layout.clock.x).toBe(120);
    expect(layout.clock.verticalAlign).toBe("middle");
    // 信号、时钟、电量在状态栏内垂直居中。
    const centerY = STATUS_BAR_HEIGHT / 2;
    expect(layout.clock.y).toBe(centerY);
    expect(layout.batteryFrame.y + layout.batteryFrame.height / 2).toBe(centerY);
    const tallest = layout.signalBars[3]!.rect;
    expect(tallest.y + tallest.height / 2).toBe(centerY - 0.5);
    for (const bar of layout.signalBars) {
      expect(bar.rect.y + bar.rect.height).toBe(tallest.y + tallest.height);
    }
  });

  it("软键栏贴底，左右命中区平分屏幕，文案靠左右边缘", () => {
    const layout = layoutSoftkeyBar(
      { width: 240, height: 320 },
      { left: "选项", right: "返回" },
    );
    expect(layout.bar.y).toBe(320 - SOFTKEY_BAR_HEIGHT);
    expect(layout.leftHit).toEqual({
      x: 0,
      y: 296,
      width: 120,
      height: SOFTKEY_BAR_HEIGHT,
    });
    expect(layout.rightHit.x).toBe(120);
    expect(layout.left.text).toBe("选项");
    expect(layout.right.text).toBe("返回");
    expect(layout.left.x).toBe(8);
    expect(layout.right.x).toBe(232);
  });

  it("标题带居中文字，右侧计数存在时不压到标题", () => {
    const header = layoutHeader({ width: 240, height: 320 }, "主菜单", "12");
    expect(header.bar).toEqual({
      x: 0,
      y: STATUS_BAR_HEIGHT,
      width: 240,
      height: 20,
    });
    expect(header.title.y).toBe(STATUS_BAR_HEIGHT + 10);
    expect(header.trailing?.text).toBe("12");
    expect(header.trailing?.align).toBe("right");
    expect(header.title.width).toBeLessThan(240);
  });
});

describe("主菜单布局", () => {
  it("列表一屏 6 行，选中项滚进可见范围时 topIndex 跟着修正", () => {
    expect(visibleListRows()).toBe(6);
    const size = { width: 240, height: 320 };
    expect(normalizeMenuTop(size, "list", 12, 8, 0)).toBe(3);
    const layout = layoutMenu(size, {
      title: "主菜单",
      cells: cells(12),
      selected: 8,
      topIndex: 0,
      layout: "list",
    });
    expect(layout.header.trailing?.text).toBe("12");
    expect(layout.list?.rows.map((row) => row.index)).toEqual([3, 4, 5, 6, 7, 8]);
    expect(layout.list?.rows[5]?.selected).toBe(true);
    expect(layout.list?.rows[0]?.rect.y).toBe(LIST_TOP);
    expect(layout.grid).toBeNull();
    expect(layout.empty).toEqual([]);
  });

  it("空列表显示两行安装提示", () => {
    const layout = layoutMenu(
      { width: 240, height: 320 },
      { title: "主菜单", cells: [], selected: 0, topIndex: 0, layout: "list" },
    );
    expect(layout.empty.map((line) => line.text)).toEqual([
      "尚未安装应用",
      "拖入 JAR 以安装",
    ]);
    expect(layout.list?.rows).toEqual([]);
  });

  it("176×208 宫格两列，第二行被选定时滚动到该行", () => {
    const size = { width: 176, height: 208 };
    expect(visibleRows(208)).toBe(2);
    const layout = layoutMenu(size, {
      title: "主菜单",
      cells: cells(5),
      selected: 4,
      topIndex: 0,
      layout: "grid",
    });
    expect(layout.grid?.columns).toBe(2);
    expect(layout.grid?.cellWidth).toBe(88);
    expect(layout.grid?.cells.map((cell) => cell.index)).toEqual([2, 3, 4]);
    expect(layout.grid?.cells[2]?.selected).toBe(true);
    expect(layout.grid?.cells[2]?.rect.y).toBeLessThan(size.height - SOFTKEY_BAR_HEIGHT);
  });
});

describe("其余页面布局", () => {
  it("选项/任务/设置在 128×160 下都把行限制在软键栏之上", () => {
    const size = { width: 128, height: 160 };
    const bottom = size.height - SOFTKEY_BAR_HEIGHT;
    const options = layoutOptions(size, {
      appLabel: "Demo",
      selected: 0,
      source: "menu",
      items: ["打开应用", "导出应用", "卸载应用", "卸载并保留存档", "取消"],
    });
    expect(options.rows.every((row) => row.rect.y + row.rect.height <= bottom)).toBe(true);

    const tasks = layoutTasks(size, { labels: ["应用 1", "应用 2", "应用 3"], selected: 2 });
    expect(tasks.rows.every((row) => row.rect.y + row.rect.height <= bottom)).toBe(true);
    expect(tasks.rows.find((row) => row.selected)?.index).toBe(2);

    const settings = layoutSettings(size, {
      items: [
        { key: "screenSize", label: "屏幕尺寸", value: "128×160" },
        { key: "menuLayout", label: "应用列表布局", value: "列表" },
        { key: "appCount", label: "已安装应用", value: "2" },
      ],
      selected: 1,
    });
    expect(settings.rows.every((row) => row.rect.y + row.rect.height <= bottom)).toBe(true);
    expect(settings.rows[1]?.value?.text).toBe("列表");
  });

  it("128×160 安装对话框与进度条不越过软键栏", () => {
    const size = { width: 128, height: 160 };
    const layout = layoutInstall(size, {
      phase: "downloading",
      name: "Demo App",
      message: "一段较长的安装提示信息用于验证换行与高度限制",
      progress: 0.45,
    });
    expect(layout.box.y + layout.box.height).toBeLessThan(size.height - SOFTKEY_BAR_HEIGHT);
    expect(layout.message?.width).toBeGreaterThan(0);
    if (!layout.progress) throw new Error("应生成安装进度条");
    expect(layout.progress.track.y + layout.progress.track.height).toBeLessThan(
      size.height - SOFTKEY_BAR_HEIGHT,
    );
    expect(layout.progress?.percent?.text).toBe("45%");
  });

  it("商店一屏 6 行，滚动后显示末尾条目；状态与左软键随安装状态变化", () => {
    const size = { width: 240, height: 320 };
    const items = Array.from({ length: 8 }, (_, index) => ({
      name: `应用 ${index + 1}`,
      installed: index === 7,
    }));
    const layout = layoutStore(size, { items, selected: 7 });
    expect(layout.rows.map((row) => row.index)).toEqual([2, 3, 4, 5, 6, 7]);
    expect(layout.rows[5]?.selected).toBe(true);
    expect(layout.rows[5]?.status.text).toBe("已安装");
    expect(storeSoftkeyLeft({ items, selected: 7 })).toBe("选项");
    expect(storeSoftkeyLeft({ items, selected: 0 })).toBe("安装");
    expect(storeSoftkeyLeft({ items: [], selected: 0 })).toBe("");
    expect(storeStatus({ name: "x", busy: true })).toBe("安装中…");
  });
});
