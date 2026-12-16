import { describe, expect, it, vi } from "vitest";
import { Shell } from "../src/shell.ts";
import { KEY } from "../src/input.ts";
import { gridCellWidth, gridColumns, visibleRows, type GridCell } from "../src/ui/grid.ts";
import { visibleListRows } from "../src/ui/list.ts";
import type { MenuLayout } from "../src/views/menu.ts";
import { SCREEN, SOFTKEY_BAR_HEIGHT, STATUS_BAR_HEIGHT } from "../src/types.ts";

const FIXED = new Date(2026, 11, 14, 10, 30, 0);
const makeShell = (
  apps: GridCell[] = [],
  onSelect?: (index: number) => void,
  menuLayout: MenuLayout = "list",
): Shell => {
  const shell = new Shell({ clock: () => FIXED, onSelect, menuLayout });
  shell.setApps(apps);
  return shell;
};
const cells = (count: number): GridCell[] =>
  Array.from({ length: count }, (_, index) => ({ label: `应用 ${index + 1}` }));

const pixelAt = (shell: Shell, x: number, y: number): string => {
  const pixels = shell.screen.surface.pixels;
  const at = (y * shell.screen.width + x) * 4;
  return [pixels[at], pixels[at + 1], pixels[at + 2]].join(",");
};

describe("Shell 状态机", () => {
  it("从待机开始，左软键进主菜单，右软键退回待机", () => {
    const shell = makeShell(cells(2));
    expect(shell.currentView).toBe("standby");
    shell.handleKey(KEY.softLeft);
    expect(shell.currentView).toBe("menu");
    shell.handleKey(KEY.softRight);
    expect(shell.currentView).toBe("standby");
  });

  it("默认使用单列列表：上下逐项移动，左右键不移动", () => {
    const shell = makeShell(cells(4));
    shell.show("menu");
    shell.handleKey(KEY.down);
    expect(shell.selectedIndex).toBe(1);
    shell.handleKey(KEY.up);
    expect(shell.selectedIndex).toBe(0);
    shell.handleKey(KEY.right);
    expect(shell.selectedIndex).toBe(0);
    shell.handleKey(KEY.left);
    expect(shell.selectedIndex).toBe(0);
    shell.handleKey(KEY.up);
    expect(shell.selectedIndex).toBe(0);
    shell.handleKey(KEY.down);
    shell.handleKey(KEY.down);
    shell.handleKey(KEY.down);
    expect(shell.selectedIndex).toBe(3);
    shell.handleKey(KEY.down);
    expect(shell.selectedIndex).toBe(3);
  });

  it("显式选择宫格布局时，方向键按 3 列网格移动，到边停住不回绕", () => {
    const shell = makeShell(cells(5), undefined, "grid");
    shell.show("menu");

    shell.handleKey(KEY.right);
    expect(shell.selectedIndex).toBe(1);
    shell.handleKey(KEY.down);
    expect(shell.selectedIndex).toBe(4);
    // 4 是第二行第 2 列，再往下越界 → 停住。
    shell.handleKey(KEY.down);
    expect(shell.selectedIndex).toBe(4);
    shell.handleKey(KEY.right);
    expect(shell.selectedIndex).toBe(4);
    shell.handleKey(KEY.up);
    expect(shell.selectedIndex).toBe(1);
    shell.handleKey(KEY.left);
    expect(shell.selectedIndex).toBe(0);
  });

  it("宫格上下移动不会跳列（最后一行的短行）", () => {
    // 4 个格子：第一行 3 个，第二行 1 个。
    const shell = makeShell(cells(4), undefined, "grid");
    shell.show("menu");
    shell.handleKey(KEY.right);
    shell.handleKey(KEY.right);
    expect(shell.selectedIndex).toBe(2);
    // 从第 2 列往下：第 5 个不存在，应停在原地而不是跳到第 3 个。
    shell.handleKey(KEY.down);
    expect(shell.selectedIndex).toBe(2);
  });

  it("确认键触发 onSelect，空菜单不触发", () => {
    const onSelect = vi.fn();
    const shell = makeShell(cells(3), onSelect);
    shell.show("menu");
    shell.handleKey(KEY.select);
    expect(onSelect).toHaveBeenCalledWith(0);

    const empty = makeShell([], onSelect);
    empty.show("menu");
    empty.handleKey(KEY.select);
    expect(onSelect).toHaveBeenCalledTimes(1);
  });

  it("未映射的键返回 false，交给宿主透传", () => {
    const shell = makeShell(cells(1));
    expect(shell.handleKey(12345)).toBe(false);
    expect(shell.handleKey(KEY.up)).toBe(true);
  });

  it("菜单左软键打开选项页，上下移动，右软键返回", () => {
    const shell = makeShell(cells(2));
    shell.show("menu");
    shell.handleKey(KEY.softLeft);
    expect(shell.currentView).toBe("options");
    expect(shell.selectedOptionIndex).toBe(0);
    shell.handleKey(KEY.down);
    expect(shell.selectedOptionIndex).toBe(1);
    shell.handleKey(KEY.up);
    expect(shell.selectedOptionIndex).toBe(0);
    shell.handleKey(KEY.softRight);
    expect(shell.currentView).toBe("menu");
  });

  it("选项页的打开/卸载分别回调 onSelect / onUninstall", () => {
    const onSelect = vi.fn();
    const onUninstall = vi.fn();
    const openShell = new Shell({ clock: () => FIXED, onSelect, onUninstall });
    openShell.setApps(cells(2));
    openShell.show("menu");
    openShell.handleKey(KEY.softLeft);
    openShell.handleKey(KEY.select);
    expect(onSelect).toHaveBeenCalledWith(0);
    expect(onUninstall).not.toHaveBeenCalled();

    const removeShell = new Shell({ clock: () => FIXED, onSelect, onUninstall });
    removeShell.setApps(cells(2));
    removeShell.show("menu");
    removeShell.handleKey(KEY.softLeft);
    removeShell.handleKey(KEY.down);
    removeShell.handleKey(KEY.select);
    expect(onUninstall).toHaveBeenCalledWith(0, false);
    expect(removeShell.currentView).toBe("menu");

    const keepShell = new Shell({ clock: () => FIXED, onSelect, onUninstall });
    keepShell.setApps(cells(2));
    keepShell.show("menu");
    keepShell.handleKey(KEY.softLeft);
    keepShell.handleKey(KEY.down);
    keepShell.handleKey(KEY.down);
    keepShell.handleKey(KEY.select);
    expect(onUninstall).toHaveBeenLastCalledWith(0, true);
  });

  it("setApps 收缩时把选中项夹回合法范围", () => {
    const shell = makeShell(cells(6));
    shell.show("menu");
    for (let index = 0; index < 5; index += 1) shell.handleKey(KEY.down);
    expect(shell.selectedIndex).toBe(5);
    shell.setApps(cells(2));
    expect(shell.selectedIndex).toBe(1);
  });
});

describe("Shell 安装 / 任务 / 设置", () => {
  it("安装确认页：确认/取消/结果确认分别回调", () => {
    const onInstallConfirm = vi.fn();
    const onInstallCancel = vi.fn();
    const onInstallDismiss = vi.fn();
    const shell = new Shell({
      clock: () => FIXED,
      onInstallConfirm,
      onInstallCancel,
      onInstallDismiss,
    });
    shell.beginInstall("Demo");
    expect(shell.currentView).toBe("install");
    expect(shell.currentInstall?.phase).toBe("confirm");
    shell.handleKey(KEY.select);
    expect(onInstallConfirm).toHaveBeenCalledTimes(1);

    shell.beginInstall("Demo");
    shell.handleKey(KEY.softRight);
    expect(onInstallCancel).toHaveBeenCalledTimes(1);

    shell.installProgress("Demo");
    shell.finishInstall(false, "文件已损坏");
    expect(shell.currentInstall?.phase).toBe("error");
    shell.handleKey(KEY.select);
    expect(onInstallDismiss).toHaveBeenCalledTimes(1);

    // 离开安装页后不残留上一次对话框状态。
    shell.show("menu");
    expect(shell.currentInstall).toBeUndefined();
  });

  it("任务列表上下选择、OK 切换、左软键清空与右软键取消回调", () => {
    const onTaskSelect = vi.fn();
    const onTaskClear = vi.fn();
    const onTaskCancel = vi.fn();
    const shell = new Shell({
      clock: () => FIXED,
      onTaskSelect,
      onTaskClear,
      onTaskCancel,
    });
    shell.openTasks(cells(3), "应用 1");
    expect(shell.currentView).toBe("tasks");
    shell.handleKey(KEY.down);
    expect(shell.selectedTaskIndex).toBe(1);
    shell.handleKey(KEY.select);
    expect(onTaskSelect).toHaveBeenCalledWith(1);
    shell.handleKey(KEY.softLeft);
    expect(onTaskClear).toHaveBeenCalledTimes(1);
    expect(onTaskSelect).toHaveBeenCalledTimes(1);
    shell.clearTasks();
    expect(shell.currentTasks).toHaveLength(0);
    expect(shell.foreground).toBeUndefined();
    shell.handleKey(KEY.softRight);
    expect(onTaskCancel).toHaveBeenCalledTimes(1);
  });

  it("主菜单末尾内建应用商店入口，选择后进入商店视图并回调", () => {
    const onOpenStore = vi.fn();
    const shell = new Shell({ clock: () => FIXED, onOpenStore, storeEnabled: true });
    shell.setApps(cells(2));
    shell.show("menu");
    shell.handleKey(KEY.down);
    shell.handleKey(KEY.down);
    expect(shell.selectedIndex).toBe(2);
    shell.handleKey(KEY.select);
    expect(shell.currentView).toBe("store");
    expect(onOpenStore).toHaveBeenCalledTimes(1);
  });

  it("应用商店上下选择、确认安装与右软键返回菜单", () => {
    const onStoreSelect = vi.fn();
    const onStoreClose = vi.fn();
    const shell = new Shell({ clock: () => FIXED, onStoreSelect, onStoreClose, storeEnabled: true });
    shell.setApps(cells(1));
    shell.show("menu");
    shell.openStore([
      { name: "应用甲" },
      { name: "应用乙", installed: true },
    ]);
    expect(shell.currentView).toBe("store");
    shell.handleKey(KEY.down);
    expect(shell.selectedStoreIndex).toBe(1);
    shell.handleKey(KEY.select);
    expect(onStoreSelect).toHaveBeenCalledWith(1);
    shell.render();
    shell.handleKey(KEY.softRight);
    expect(shell.currentView).toBe("menu");
    expect(onStoreClose).toHaveBeenCalledTimes(1);
  });

  it("待机页右软键进设置，选择设置项回调 key", () => {
    const onOpenSettings = vi.fn();
    const onSettingSelect = vi.fn();
    const shell = new Shell({
      clock: () => FIXED,
      onOpenSettings,
      onSettingSelect,
    });
    shell.handleKey(KEY.softRight);
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
    shell.openSettings([
      { key: "menuLayout", label: "应用列表布局", value: "列表" },
      { key: "appCount", label: "已安装应用", value: "2" },
    ]);
    shell.handleKey(KEY.down);
    shell.handleKey(KEY.select);
    expect(onSettingSelect).toHaveBeenCalledWith("appCount");
    shell.handleKey(KEY.softRight);
    expect(shell.currentView).toBe("standby");
  });
});

describe("Shell 分辨率切换", () => {
  it("176×208 下宫格采用 2 列，方向键按 2 列移动", () => {
    expect(gridColumns(240)).toBe(3);
    expect(gridColumns(176)).toBe(2);
    expect(gridCellWidth(176)).toBe(88);
    expect(visibleRows(208)).toBe(2);
    expect(visibleListRows(208)).toBe(3);

    const shell = new Shell({
      clock: () => FIXED,
      menuLayout: "grid",
      screenSize: "176x208",
    });
    shell.setApps(cells(5));
    shell.show("menu");
    shell.handleKey(KEY.right);
    expect(shell.selectedIndex).toBe(1);
    shell.handleKey(KEY.down);
    expect(shell.selectedIndex).toBe(3);
    shell.handleKey(KEY.down);
    expect(shell.selectedIndex).toBe(3);
    shell.handleKey(KEY.up);
    expect(shell.selectedIndex).toBe(1);
    shell.handleKey(KEY.left);
    expect(shell.selectedIndex).toBe(0);
  });

  it("setScreenSize 重建屏幕并保持默认 240×320 不变", () => {
    const shell = makeShell(cells(2));
    expect(shell.screenSize).toEqual({ width: 240, height: 320 });
    expect(shell.setScreenSize("176x208")).toBe(true);
    expect(shell.screen.width).toBe(176);
    expect(shell.screen.height).toBe(208);
    expect(shell.setScreenSize({ width: 176, height: 208 })).toBe(false);
    shell.show("menu");
    shell.render();
    // 状态栏与软键栏按新尺寸绘制。
    expect(pixelAt(shell, 100, 2)).toBe("11,26,38");
    expect(shell.setScreenSize("240x320")).toBe(true);
    expect(shell.screen.width).toBe(240);
  });

  it("176×208 下任务/选项/设置页都把内容限制在新屏幕内", () => {
    const shell = new Shell({ clock: () => FIXED, screenSize: "176x208", storeEnabled: true });
    shell.setApps(cells(2));
    shell.openTasks(cells(4), "应用 1");
    expect(() => shell.render()).not.toThrow();
    shell.show("menu");
    shell.handleKey(KEY.softLeft);
    expect(shell.currentView).toBe("options");
    expect(() => shell.render()).not.toThrow();
    shell.openSettings([
      { key: "screenSize", label: "屏幕尺寸", value: "176×208" },
      { key: "menuLayout", label: "应用列表布局", value: "列表" },
      { key: "appCount", label: "已安装应用", value: "2" },
    ]);
    expect(() => shell.render()).not.toThrow();
  });
});

describe("Shell 渲染", () => {
  it("状态栏在视图之上，不会被内容清掉", () => {
    const shell = makeShell(cells(2));
    shell.show("menu");
    shell.render();
    // 状态栏底色必须还在（曾经因为绘制顺序被菜单背景覆盖）。
    expect(pixelAt(shell, 120, 2)).toBe("11,26,38");
    expect(pixelAt(shell, 2, 2)).toBe("11,26,38");
  });

  it("软键栏与内容区有可见区分", () => {
    const shell = makeShell(cells(2));
    shell.show("menu");
    shell.render();
    const content = pixelAt(shell, 120, SCREEN.height - SOFTKEY_BAR_HEIGHT - 4);
    const softkey = pixelAt(shell, 120, SCREEN.height - 4);
    expect(softkey).not.toBe(content);
  });

  it("列表选中行与未选中行颜色不同", () => {
    const shell = makeShell(cells(4));
    shell.show("menu");
    shell.render();
    // 选中行整行高亮；第二行背景是内容区渐变。
    const selected = pixelAt(shell, 120, STATUS_BAR_HEIGHT + 20 + 6);
    const other = pixelAt(shell, 120, STATUS_BAR_HEIGHT + 20 + 42 + 6);
    expect(selected).not.toBe(other);
  });

  it("宫格选中格与未选中格颜色不同", () => {
    const shell = makeShell(cells(4), undefined, "grid");
    shell.show("menu");
    shell.render();
    const selected = pixelAt(shell, 4, STATUS_BAR_HEIGHT + 20 + 4);
    const other = pixelAt(shell, 84, STATUS_BAR_HEIGHT + 20 + 4);
    expect(selected).not.toBe(other);
  });

  it("列表一屏 6 行，宫格一屏 4 行", () => {
    expect(visibleListRows()).toBe(6);
    expect(visibleRows()).toBe(4);
  });

  it("列表超过一屏时选中项会滚动进可见范围", () => {
    const shell = makeShell(cells(12));
    shell.show("menu");
    shell.render();
    const before = shell.screen.surface.pixels.slice();
    // 一屏 6 行，移到第 7 项（index 6）必须滚动一行。
    for (let index = 0; index < 6; index += 1) shell.handleKey(KEY.down);
    shell.render();
    const after = shell.screen.surface.pixels;
    expect(Buffer.compare(Buffer.from(before), Buffer.from(after))).not.toBe(0);
  });
});

describe("应用商店图标与安装阶段", () => {
  it("商店条目画出图标；缺图标时仍画占位框", () => {
    const shell = new Shell({ clock: () => FIXED, storeEnabled: true });
    shell.openStore([
      {
        name: "带图标",
        icon: { width: 2, height: 2, argb: new Uint32Array([0xffff0000, 0xffff0000, 0xffff0000, 0xffff0000]) },
      },
      { name: "无图标" },
    ]);
    shell.render();
    expect(pixelAt(shell, 24, 65)).toBe("255,0,0");
    // 第二行也能正常渲染，不抛异常。
    expect(() => shell.handleKey(KEY.down)).not.toThrow();
    expect(shell.selectedStoreIndex).toBe(1);
    expect(() => shell.render()).not.toThrow();
  });

  it("安装流程包含开始、下载进度、安装中与完成阶段", () => {
    const shell = new Shell({ clock: () => FIXED });
    shell.startInstall("Demo", "正在连接下载…");
    expect(shell.currentView).toBe("install");
    expect(shell.currentInstall?.phase).toBe("starting");
    expect(shell.currentInstall?.message).toBe("正在连接下载…");
    shell.render();

    shell.downloadInstall("Demo", 0.45, "正在下载 45%");
    expect(shell.currentInstall?.phase).toBe("downloading");
    expect(shell.currentInstall?.progress).toBeCloseTo(0.45);
    shell.render();

    shell.installProgress("Demo", "正在安装…", 0.8);
    expect(shell.currentInstall?.phase).toBe("progress");
    shell.render();

    shell.finishInstall(true, "已安装");
    expect(shell.currentInstall?.phase).toBe("done");
    shell.render();
  });
});

describe("全部分辨率档案渲染", () => {
  it("五套竖屏屏幕尺寸都能渲染各系统页面，且画布尺寸与档案一致", () => {
    const sizes = [
      ["128x160", 128, 160],
      ["176x208", 176, 208],
      ["176x220", 176, 220],
      ["208x208", 208, 208],
      ["240x320", 240, 320],
    ] as const;
    for (const [id, width, height] of sizes) {
      const shell = new Shell({
        clock: () => FIXED,
        screenSize: id,
        storeEnabled: true,
      });
      shell.setApps(cells(8));
      expect([shell.screen.width, shell.screen.height]).toEqual([width, height]);
      for (const view of ["standby", "menu", "settings", "tasks", "store"] as const) {
        if (view === "store") {
          shell.openStore([{ name: "测试应用" }]);
        } else if (view === "settings") {
          shell.setSettings([
            { key: "screenSize", label: "屏幕尺寸", value: "240×320" },
            { key: "menuLayout", label: "应用列表布局", value: "列表" },
            { key: "appCount", label: "已安装应用", value: "8" },
          ]);
          shell.openSettings();
        } else if (view === "tasks") {
          shell.openTasks(cells(3), "应用 1");
        } else {
          shell.show(view);
        }
        expect(() => shell.render()).not.toThrow();
        // 状态栏与软键栏的固定像素仍在画布内。
        expect(shell.screen.surface.pixels.length).toBe(width * height * 4);
      }
      // 128 宽宫格两列 64px；宽屏三列。
      expect(gridColumns(width)).toBe(width < 240 ? 2 : 3);
      expect(gridCellWidth(width)).toBe(Math.floor(width / gridColumns(width)));
    }
  });

  it("128×160 宫格两列导航与列表滚动可切换选中项", () => {
    const shell = new Shell({ clock: () => FIXED, screenSize: "128x160", menuLayout: "grid" });
    shell.setApps(cells(5));
    shell.show("menu");
    expect(gridColumns(shell.screen.width)).toBe(2);
    expect(gridCellWidth(shell.screen.width)).toBe(64);
    shell.handleKey(KEY.right);
    expect(shell.selectedIndex).toBe(1);
    shell.handleKey(KEY.down);
    expect(shell.selectedIndex).toBe(3);
    // 2 列布局下第 2 列没有第 3 行，先左移到第 1 列再下移。
    shell.handleKey(KEY.left);
    expect(shell.selectedIndex).toBe(2);
    shell.handleKey(KEY.down);
    expect(shell.selectedIndex).toBe(4);
    expect(() => shell.render()).not.toThrow();
  });

  it("128×160 安装对话框不越过软键栏", () => {
    const shell = new Shell({ clock: () => FIXED, screenSize: "128x160" });
    shell.startInstall("Demo App", "一段较长的安装提示信息用于验证换行与高度限制");
    shell.render();
    const softTop = 160 - SOFTKEY_BAR_HEIGHT;
    // 软键栏顶部的分隔线颜色必须仍处于软键栏位置（没有被对话框覆盖）。
    const pixels = shell.screen.surface.pixels;
    const at = (softTop * 128 + 64) * 4;
    // 对话框背景 0x1b344d 不应占据软键栏中心像素。
    expect([pixels[at], pixels[at + 1], pixels[at + 2]]).not.toEqual([0x1b, 0x34, 0x4d]);
  });
});
