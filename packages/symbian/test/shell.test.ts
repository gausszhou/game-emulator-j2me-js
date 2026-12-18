import { describe, expect, it, vi } from "vitest";
import { Shell, type ShellOptions } from "../src/shell.ts";
import { KEY } from "../src/input.ts";
import {
  gridCellWidth,
  gridColumns,
  visibleListRows,
  visibleRows,
  type GridCell,
  type MenuLayout,
} from "../src/layout/menu.ts";
import type { ShellSnapshot } from "../src/snapshot.ts";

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

function expectView<V extends ShellSnapshot["view"]>(
  snapshot: ShellSnapshot,
  view: V,
): Extract<ShellSnapshot, { view: V }> {
  if (snapshot.view !== view) {
    throw new Error(`期望视图 ${view}，实际 ${snapshot.view}`);
  }
  return snapshot as Extract<ShellSnapshot, { view: V }>;
}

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
    const shell = makeShell(cells(4), undefined, "grid");
    shell.show("menu");
    shell.handleKey(KEY.right);
    shell.handleKey(KEY.right);
    expect(shell.selectedIndex).toBe(2);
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

  it("菜单选项页的打开/导出/卸载分别回调 onSelect / onExport / onUninstall", () => {
    const onSelect = vi.fn();
    const onExport = vi.fn();
    const onUninstall = vi.fn();
    const shell = new Shell({ clock: () => FIXED, onSelect, onExport, onUninstall });
    shell.setApps(cells(2));
    shell.show("menu");
    shell.handleKey(KEY.softLeft);
    const options = expectView(shell.snapshot(), "options");
    expect(options.options.items).toEqual([
      "打开应用",
      "导出应用",
      "卸载应用",
      "卸载并保留存档",
      "取消",
    ]);
    shell.handleKey(KEY.select);
    expect(onSelect).toHaveBeenCalledWith(0);
    expect(onExport).not.toHaveBeenCalled();
    expect(onUninstall).not.toHaveBeenCalled();

    shell.handleKey(KEY.softLeft);
    shell.handleKey(KEY.down);
    shell.handleKey(KEY.select);
    expect(onExport).toHaveBeenCalledWith(0);
    expect(shell.currentView).toBe("menu");

    shell.handleKey(KEY.softLeft);
    shell.handleKey(KEY.down);
    shell.handleKey(KEY.down);
    shell.handleKey(KEY.select);
    expect(onUninstall).toHaveBeenLastCalledWith(0, false);
    expect(shell.currentView).toBe("menu");

    shell.handleKey(KEY.softLeft);
    shell.handleKey(KEY.down);
    shell.handleKey(KEY.down);
    shell.handleKey(KEY.down);
    shell.handleKey(KEY.select);
    expect(onUninstall).toHaveBeenLastCalledWith(0, true);
  });

  it("setApps 收缩时把选中项夹回合法范围，并修正滚动位置", () => {
    const shell = makeShell(cells(12));
    shell.show("menu");
    for (let index = 0; index < 8; index += 1) shell.handleKey(KEY.down);
    expect(shell.selectedIndex).toBe(8);
    expect(expectView(shell.snapshot(), "menu").menu.topIndex).toBe(3);
    shell.setApps(cells(2));
    expect(shell.selectedIndex).toBe(1);
    expect(expectView(shell.snapshot(), "menu").menu.topIndex).toBe(0);
  });
});

describe("Shell 安装 / 任务 / 设置", () => {
  it("安装确认页：确认/取消/结果确认分别回调，快照软键随阶段变化", () => {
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
    expect(expectView(shell.snapshot(), "install").softkeys).toEqual({
      left: "安装",
      right: "取消",
    });
    shell.handleKey(KEY.select);
    expect(onInstallConfirm).toHaveBeenCalledTimes(1);

    shell.beginInstall("Demo");
    shell.handleKey(KEY.softRight);
    expect(onInstallCancel).toHaveBeenCalledTimes(1);

    shell.installProgress("Demo");
    expect(expectView(shell.snapshot(), "install").softkeys).toEqual({
      left: "",
      right: "",
    });
    shell.finishInstall(false, "文件已损坏");
    expect(shell.currentInstall?.phase).toBe("error");
    expect(expectView(shell.snapshot(), "install").softkeys).toEqual({
      left: "确定",
      right: "",
    });
    shell.handleKey(KEY.select);
    expect(onInstallDismiss).toHaveBeenCalledTimes(1);

    // 离开安装页后不残留上一次对话框状态。
    shell.show("menu");
    expect(shell.currentInstall).toBeUndefined();
  });

  it("任务列表上下选择、OK 切换、左软键关闭选中任务与右软键取消回调", () => {
    const onTaskSelect = vi.fn();
    const onTaskClose = vi.fn();
    const onTaskCancel = vi.fn();
    const shell = new Shell({
      clock: () => FIXED,
      onTaskSelect,
      onTaskClose,
      onTaskCancel,
    });
    shell.openTasks(cells(3), "应用 1");
    expect(shell.currentView).toBe("tasks");
    expect(expectView(shell.snapshot(), "tasks").softkeys.left).toBe("关闭");
    shell.handleKey(KEY.down);
    expect(shell.selectedTaskIndex).toBe(1);
    shell.handleKey(KEY.select);
    expect(onTaskSelect).toHaveBeenCalledWith(1);
    shell.handleKey(KEY.softLeft);
    expect(onTaskClose).toHaveBeenCalledWith(1);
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

describe("Shell 应用商店", () => {
  const makeStore = (overrides: Partial<ShellOptions> = {}) => {
    const onStoreSelect = vi.fn();
    const onStoreUninstall = vi.fn();
    const onStoreClose = vi.fn();
    const shell = new Shell({
      clock: () => FIXED,
      onStoreSelect,
      onStoreUninstall,
      onStoreClose,
      storeEnabled: true,
      ...overrides,
    });
    shell.openStore([
      { name: "已安装", installed: true },
      { name: "未安装" },
    ]);
    return { shell, onStoreSelect, onStoreUninstall, onStoreClose };
  };

  it("已安装条目左软键是选项，确认键仍触发启动回调", () => {
    const { shell, onStoreSelect } = makeStore();
    const store = expectView(shell.snapshot(), "store");
    expect(store.softkeys.left).toBe("选项");
    shell.handleKey(KEY.select);
    expect(onStoreSelect).toHaveBeenCalledWith(0);
    expect(shell.currentView).toBe("store");
  });

  it("未安装条目的左软键保持安装语义", () => {
    const { shell, onStoreSelect } = makeStore();
    shell.handleKey(KEY.down);
    expect(expectView(shell.snapshot(), "store").softkeys.left).toBe("安装");
    shell.handleKey(KEY.softLeft);
    expect(onStoreSelect).toHaveBeenCalledWith(1);
    expect(shell.currentView).toBe("store");
  });

  it("商店选项页作用于当前条目，取消/卸载后回商店", () => {
    const { shell, onStoreSelect, onStoreUninstall } = makeStore();
    shell.handleKey(KEY.softLeft);
    const options = expectView(shell.snapshot(), "options");
    expect(options.options.source).toBe("store");
    expect(options.options.appLabel).toBe("已安装");
    expect(options.options.items).toEqual([
      "打开应用",
      "卸载应用",
      "卸载并保留存档",
      "取消",
    ]);
    expect(options.softkeys).toEqual({ left: "选择", right: "返回" });

    // 取消（第 4 项）回商店，不触发回调。
    shell.handleKey(KEY.down);
    shell.handleKey(KEY.down);
    shell.handleKey(KEY.down);
    shell.handleKey(KEY.select);
    expect(shell.currentView).toBe("store");
    expect(onStoreSelect).not.toHaveBeenCalled();
    expect(onStoreUninstall).not.toHaveBeenCalled();

    // 打开应用。
    shell.handleKey(KEY.softLeft);
    shell.handleKey(KEY.select);
    expect(onStoreSelect).toHaveBeenCalledWith(0);
    expect(shell.currentView).toBe("store");

    // 卸载应用。
    shell.handleKey(KEY.softLeft);
    shell.handleKey(KEY.down);
    shell.handleKey(KEY.select);
    expect(onStoreUninstall).toHaveBeenLastCalledWith(0, false);
    expect(shell.currentView).toBe("store");

    // 卸载并保留存档。
    shell.handleKey(KEY.softLeft);
    shell.handleKey(KEY.down);
    shell.handleKey(KEY.down);
    shell.handleKey(KEY.select);
    expect(onStoreUninstall).toHaveBeenLastCalledWith(0, true);
    expect(shell.currentView).toBe("store");
  });

  it("商店选项页右软键也回商店", () => {
    const { shell } = makeStore();
    shell.handleKey(KEY.softLeft);
    shell.handleKey(KEY.softRight);
    expect(shell.currentView).toBe("store");
  });

  it("空商店左软键为空，右软键仍能关闭商店", () => {
    const onStoreClose = vi.fn();
    const shell = new Shell({
      clock: () => FIXED,
      storeEnabled: true,
      onStoreClose,
    });
    shell.openStore([]);
    expect(expectView(shell.snapshot(), "store").softkeys.left).toBe("");
    shell.handleKey(KEY.softRight);
    expect(shell.currentView).toBe("menu");
    expect(onStoreClose).toHaveBeenCalledTimes(1);
  });
});

describe("Shell 点击与快照", () => {
  it("activate 按目标索引切换选中并执行确认语义", () => {
    const onSelect = vi.fn();
    const shell = makeShell(cells(4), onSelect);
    shell.show("menu");
    expect(shell.activate("menu", 2)).toBe(true);
    expect(shell.selectedIndex).toBe(2);
    expect(onSelect).toHaveBeenCalledWith(2);

    const tasks = vi.fn();
    const taskShell = new Shell({
      clock: () => FIXED,
      onTaskSelect: tasks,
      onTaskClose: () => undefined,
      onTaskCancel: () => undefined,
    });
    taskShell.openTasks(cells(3), "应用 1");
    expect(taskShell.activate("tasks", 2)).toBe(true);
    expect(tasks).toHaveBeenCalledWith(2);
    expect(taskShell.selectedTaskIndex).toBe(2);

    expect(taskShell.activate("menu", 0)).toBe(false);
    expect(taskShell.activate("tasks", 9)).toBe(false);
  });

  it("快照始终包含屏幕、状态栏与软键文案，时间来自注入时钟", () => {
    const shell = new Shell({
      clock: () => FIXED,
      screenSize: "176x208",
      signal: 2,
      battery: 63,
    });
    shell.setApps(cells(2));
    const standby = expectView(shell.snapshot(), "standby");
    expect(standby.screen).toEqual({ width: 176, height: 208 });
    expect(standby.status).toEqual({ clock: "10:30", signal: 2, battery: 63 });
    expect(standby.softkeys).toEqual({ left: "菜单", right: "设置" });
    expect(standby.standby.date).toContain("12月14日");
    expect(standby.standby.hint).toBe("已安装 2 个应用");

    shell.show("menu");
    const menu = expectView(shell.snapshot(), "menu");
    expect(menu.softkeys).toEqual({ left: "选项", right: "返回" });
    expect(menu.menu.cells).toHaveLength(2);
  });

  it("应用视图快照带应用区、全屏状态与前台 surface；全屏软键为空", () => {
    const surface = {
      width: 240,
      height: 272,
      pixels: new Uint8ClampedArray(240 * 272 * 4),
    };
    let fullscreen = false;
    const app = {
      surface,
      get isFullscreen() {
        return fullscreen;
      },
      status: "running",
      step: () => true,
      keyPressed: () => true,
      keyReleased: () => undefined,
      pause: () => undefined,
      destroy: () => undefined,
    };
    const shell = new Shell({ clock: () => FIXED });
    shell.launch(app);
    const normal = expectView(shell.snapshot(), "app");
    expect(normal.app?.area).toEqual({ x: 0, y: 24, width: 240, height: 272 });
    expect(normal.app?.surface).toBe(surface);
    expect(normal.softkeys).toEqual({ left: "选项", right: "退出" });

    fullscreen = true;
    const full = expectView(shell.snapshot(), "app");
    expect(full.app?.fullscreen).toBe(true);
    expect(full.app?.area).toEqual({ x: 0, y: 0, width: 240, height: 320 });
    expect(full.softkeys).toEqual({ left: "", right: "" });
  });
});

describe("Shell 分辨率切换与布局参数", () => {
  it("176×208 宫格两列导航；快照屏幕与布局参数一致", () => {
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
    expect(expectView(shell.snapshot(), "menu").screen).toEqual({
      width: 176,
      height: 208,
    });
  });

  it("setScreenSize 更新快照尺寸，重复尺寸返回 false", () => {
    const shell = makeShell(cells(2));
    expect(shell.screenSize).toEqual({ width: 240, height: 320 });
    expect(shell.setScreenSize("176x208")).toBe(true);
    expect(expectView(shell.snapshot(), "standby").screen).toEqual({
      width: 176,
      height: 208,
    });
    expect(shell.setScreenSize({ width: 176, height: 208 })).toBe(false);
    expect(shell.setScreenSize("240x320")).toBe(true);
    expect(shell.screenSize).toEqual({ width: 240, height: 320 });
  });

  it("五套竖屏尺寸下快照都可用，菜单滚动位置不越界", () => {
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
      shell.show("menu");
      const snapshot = expectView(shell.snapshot(), "menu");
      expect(snapshot.screen).toEqual({ width, height });
      expect(snapshot.menu.topIndex).toBeGreaterThanOrEqual(0);
      expect(gridColumns(width)).toBe(width < 240 ? 2 : 3);
      expect(gridCellWidth(width)).toBe(Math.floor(width / gridColumns(width)));
    }
  });

  it("128×160 宫格两列导航仍按快照布局工作", () => {
    const shell = new Shell({
      clock: () => FIXED,
      screenSize: "128x160",
      menuLayout: "grid",
    });
    shell.setApps(cells(5));
    shell.show("menu");
    expect(gridColumns(128)).toBe(2);
    expect(gridCellWidth(128)).toBe(64);
    shell.handleKey(KEY.right);
    expect(shell.selectedIndex).toBe(1);
    shell.handleKey(KEY.down);
    expect(shell.selectedIndex).toBe(3);
    shell.handleKey(KEY.left);
    expect(shell.selectedIndex).toBe(2);
    shell.handleKey(KEY.down);
    expect(shell.selectedIndex).toBe(4);
  });
});
