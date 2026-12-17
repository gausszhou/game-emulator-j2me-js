import type { SoftkeyLabels, StatusInfo } from "./layout/chrome.ts";
import type { InstallState } from "./layout/install.ts";
import type { MenuData } from "./layout/menu.ts";
import type { OptionsData } from "./layout/options.ts";
import type { SettingsData } from "./layout/settings.ts";
import type { StandbyData } from "./layout/standby.ts";
import type { StoreData } from "./layout/store.ts";
import type { TasksData } from "./layout/tasks.ts";
import type { Rect } from "./layout/primitives.ts";
import type { ScreenSize } from "./types.ts";

/** 前台应用画面的最小像素源。 */
export interface ShellSurface {
  readonly width: number;
  readonly height: number;
  readonly pixels: Uint8ClampedArray;
}

/** 应用视图的数据。`app` 在极少数误用 `show("app")` 时可能缺失。 */
export interface AppData {
  readonly fullscreen: boolean;
  readonly area: Rect;
  readonly surface: ShellSurface;
}

/** 当前显示哪个界面。`app` 表示前台有应用在跑，其余是 S60 系统页面。 */
export type ShellView =
  | "standby"
  | "menu"
  | "app"
  | "options"
  | "install"
  | "tasks"
  | "settings"
  | "store";

interface SnapshotBase {
  readonly screen: ScreenSize;
  readonly status: StatusInfo;
  readonly softkeys: SoftkeyLabels;
}

/**
 * Shell 对当前界面的只读描述。
 *
 * 渲染器只消费这份快照，不读取 Shell 私有字段，也不修改它。
 */
export type ShellSnapshot =
  | (SnapshotBase & { readonly view: "standby"; readonly standby: StandbyData })
  | (SnapshotBase & { readonly view: "menu"; readonly menu: MenuData })
  | (SnapshotBase & { readonly view: "options"; readonly options: OptionsData })
  | (SnapshotBase & { readonly view: "install"; readonly install?: InstallState })
  | (SnapshotBase & { readonly view: "tasks"; readonly tasks: TasksData })
  | (SnapshotBase & { readonly view: "settings"; readonly settings: SettingsData })
  | (SnapshotBase & { readonly view: "store"; readonly store: StoreData })
  | (SnapshotBase & {
      readonly view: "app";
      readonly app: AppData | undefined;
    });
