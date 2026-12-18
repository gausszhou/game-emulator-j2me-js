import { keyToAction, type OsAction } from "./input.ts";
import type { SoftkeyLabels, StatusInfo } from "./layout/chrome.ts";
import type { InstallState } from "./layout/install.ts";
import {
  gridColumns,
  normalizeMenuTop,
  type GridCell,
  type MenuLayout,
} from "./layout/menu.ts";
import {
  MENU_OPTION_ITEMS,
  STORE_OPTION_ITEMS,
  type OptionsSource,
} from "./layout/options.ts";
import type { SettingsItem } from "./layout/settings.ts";
import { storeSoftkeyLeft, type StoreItem } from "./layout/store.ts";
import type { AppData, ShellSnapshot, ShellSurface, ShellView } from "./snapshot.ts";
import { appArea, resolveScreenSize, type ScreenSize, type ScreenSizeId } from "./types.ts";

export type { ShellView } from "./snapshot.ts";

/** 前台应用需要向 OS 提供的最小接口，便于测试注入假实现。 */
export interface ShellApp {
  readonly surface: ShellSurface;
  readonly isFullscreen: boolean;
  readonly status: string;
  /** 是否仍然存活；应用自己 notifyDestroyed 之后变 false。 */
  step(): boolean;
  keyPressed(code: number): boolean;
  keyReleased(code: number): void;
  pause(): void;
  destroy(): void;
}

export interface ShellOptions {
  /** 注入时钟，测试里可以固定时间。 */
  clock?: () => Date;
  signal?: number;
  battery?: number;
  /** 选中菜单项时回调；S3 用它启动应用，S2 只观察。 */
  onSelect?: (index: number) => void;
  /** `soft-left` 在菜单里打开选项页前回调，宿主可记录意图。 */
  onOptions?: () => void;
  /** 主菜单选项页选择「导出应用」时回调，参数是当前菜单项索引。 */
  onExport?: (index: number) => void;
  /** 选项页选择「卸载应用」时回调，参数是当前菜单项索引。 */
  onUninstall?: (index: number, keepRms: boolean) => void;
  /** 安装确认/取消/结果确认回调。 */
  onInstallConfirm?: () => void;
  onInstallCancel?: () => void;
  onInstallDismiss?: () => void;
  /** 任务列表切换/关闭选中任务/取消回调。 */
  onTaskSelect?: (index: number) => void;
  onTaskClose?: (index: number) => void;
  onTaskCancel?: () => void;
  /** 待机页进入设置、设置项修改回调。 */
  onOpenSettings?: () => void;
  onSettingSelect?: (key: string) => void;
  /** 应用退出（自己销毁或宿主 closeApp）后回调，宿主据此清理会话。 */
  onAppExit?: () => void;
  /** 挂断键把应用切到后台（pauseApp 后回菜单）时回调，宿主据此停止推进。 */
  onAppBackground?: () => void;
  /** 打开应用商店 / 在商店内确认安装 / 离开商店。 */
  onOpenStore?: () => void;
  onStoreSelect?: (index: number) => void;
  /** 商店选项页「卸载应用/卸载并保留存档」回调。 */
  onStoreUninstall?: (index: number, keepRms: boolean) => void;
  onStoreClose?: () => void;
  /** 主菜单末尾是否显示内建「应用商店」入口（默认关闭，测试不受影响）。 */
  storeEnabled?: boolean;
  /** 应用列表布局，默认单列列表（`list`）；传 `grid` 可切回宫格。 */
  menuLayout?: MenuLayout;
  /** 屏幕尺寸档案，缺省 240×320；可传 `176x208`/`240x320` 或尺寸对象。 */
  screenSize?: ScreenSize | ScreenSizeId;
}

const WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

/**
 * OS 外壳：持有界面状态，接收按键与点击意图，产出只读快照。
 *
 * 完全 DOM-free（ADR-0015 / ADR-0028）：不依赖 DOM、zrender 或任何绘制库。
 * 宿主把它当状态机用——喂键/点击，取快照，再交给浏览器渲染器。
 */
export class Shell {
  private view: ShellView = "standby";
  private screenSizeValue: ScreenSize;
  private cells: GridCell[] = [];
  private selected = 0;
  private topIndex = 0;
  private readonly clock: () => Date;
  private readonly signal: number;
  private readonly battery: number;
  private readonly onSelect: ((index: number) => void) | undefined;
  private readonly onOptions: (() => void) | undefined;
  private readonly onExport: ((index: number) => void) | undefined;
  private readonly onUninstall: ((index: number, keepRms: boolean) => void) | undefined;
  private readonly onInstallConfirm: (() => void) | undefined;
  private readonly onInstallCancel: (() => void) | undefined;
  private readonly onInstallDismiss: (() => void) | undefined;
  private readonly onTaskSelect: ((index: number) => void) | undefined;
  private readonly onTaskClose: ((index: number) => void) | undefined;
  private readonly onTaskCancel: (() => void) | undefined;
  private readonly onOpenSettings: (() => void) | undefined;
  private readonly onSettingSelect: ((key: string) => void) | undefined;
  private readonly onAppExit: (() => void) | undefined;
  private readonly onAppBackground: (() => void) | undefined;
  private readonly onOpenStore: (() => void) | undefined;
  private readonly onStoreSelect: ((index: number) => void) | undefined;
  private readonly onStoreUninstall: ((index: number, keepRms: boolean) => void) | undefined;
  private readonly onStoreClose: (() => void) | undefined;
  private storeEnabled: boolean;
  private menuLayout: MenuLayout;
  private optionSelected = 0;
  private optionSource: OptionsSource = "menu";
  private optionIndex = 0;
  private installState: InstallState | undefined;
  private taskCells: GridCell[] = [];
  private taskSelected = 0;
  private taskActiveLabel: string | undefined;
  private settingsItems: SettingsItem[] = [];
  private settingSelected = 0;
  private storeItems: StoreItem[] = [];
  private storeSelected = 0;
  private storeMessage: string | undefined;
  private app: ShellApp | undefined;

  constructor(options: ShellOptions = {}) {
    this.screenSizeValue = resolveScreenSize(options.screenSize);
    this.clock = options.clock ?? (() => new Date());
    this.signal = options.signal ?? 4;
    this.battery = options.battery ?? 100;
    this.onSelect = options.onSelect;
    this.onOptions = options.onOptions;
    this.onExport = options.onExport;
    this.onUninstall = options.onUninstall;
    this.onInstallConfirm = options.onInstallConfirm;
    this.onInstallCancel = options.onInstallCancel;
    this.onInstallDismiss = options.onInstallDismiss;
    this.onTaskSelect = options.onTaskSelect;
    this.onTaskClose = options.onTaskClose;
    this.onTaskCancel = options.onTaskCancel;
    this.onOpenSettings = options.onOpenSettings;
    this.onSettingSelect = options.onSettingSelect;
    this.onAppExit = options.onAppExit;
    this.onAppBackground = options.onAppBackground;
    this.onOpenStore = options.onOpenStore;
    this.onStoreSelect = options.onStoreSelect;
    this.onStoreUninstall = options.onStoreUninstall;
    this.onStoreClose = options.onStoreClose;
    this.storeEnabled = options.storeEnabled ?? false;
    this.menuLayout = options.menuLayout ?? "list";
  }

  /** 前台应用；未启动时 undefined。 */
  get foreground(): ShellApp | undefined {
    return this.app;
  }

  /** 当前整屏尺寸。 */
  get screenSize(): ScreenSize {
    return { ...this.screenSizeValue };
  }

  /** 切换整屏尺寸；返回尺寸是否真的变化。 */
  setScreenSize(size: ScreenSize | ScreenSizeId | string): boolean {
    const next = resolveScreenSize(size);
    if (
      next.width === this.screenSizeValue.width &&
      next.height === this.screenSizeValue.height
    ) {
      return false;
    }
    this.screenSizeValue = next;
    this.settleMenuTop();
    return true;
  }

  /**
   * 进入应用视图。
   *
   * 应用区在整屏里的落点由 `appArea()` 决定：普通模式从状态栏下方开始、
   * 高度扣掉两条栏；全屏模式占满整屏。
   */
  launch(app: ShellApp): void {
    this.app = app;
    this.view = "app";
  }

  /** 关闭前台应用并回到菜单。 */
  closeApp(): void {
    if (!this.app) return;
    this.app.destroy();
    this.app = undefined;
    this.view = "menu";
    this.onAppExit?.();
  }

  /**
   * 挂断/结束键：应用视图下把应用切到后台并回菜单，不销毁会话。
   *
   * 与应用调用 `pauseApp()` 后回主菜单一致：任务仍保留在宿主任务列表中，
   * 之后可从菜单重新进入或经任务列表切回；真正销毁走 `closeApp()` 或应用
   * 自己的 `notifyDestroyed()`。
   */
  hangup(): void {
    if (this.view !== "app" || !this.app) return;
    this.app.pause();
    this.app = undefined;
    this.view = "menu";
    this.onAppBackground?.();
  }

  get currentView(): ShellView {
    return this.view;
  }

  get selectedIndex(): number {
    return this.selected;
  }

  /** 选项页当前高亮项，供宿主/测试观察。 */
  get selectedOptionIndex(): number {
    return this.optionSelected;
  }

  /** 当前安装对话框状态，供宿主/测试观察。 */
  get currentInstall(): InstallState | undefined {
    return this.installState;
  }

  get selectedTaskIndex(): number {
    return this.taskSelected;
  }

  get selectedSettingIndex(): number {
    return this.settingSelected;
  }

  /** 动态切换应用列表布局（设置页修改后立即生效）。 */
  setMenuLayout(layout: MenuLayout): void {
    this.menuLayout = layout;
    this.settleMenuTop();
  }

  setStoreEnabled(enabled: boolean): void {
    this.storeEnabled = enabled;
    this.selected = Math.max(0, Math.min(this.selected, this.menuCells().length - 1));
    this.settleMenuTop();
  }

  /** 进入应用商店视图；宿主可先传当前目录条目。 */
  openStore(items?: readonly StoreItem[]): void {
    if (items) {
      this.storeItems = [...items];
      this.storeSelected = Math.max(0, Math.min(this.storeSelected, this.storeItems.length - 1));
    }
    this.view = "store";
  }

  setStoreItems(items: readonly StoreItem[], message?: string): void {
    this.storeItems = [...items];
    this.storeMessage = message;
    this.storeSelected = Math.max(0, Math.min(this.storeSelected, Math.max(0, items.length - 1)));
    if (items.length === 0) this.storeSelected = 0;
  }

  setStoreMessage(message?: string): void {
    this.storeMessage = message;
  }

  get selectedStoreIndex(): number {
    return this.storeSelected;
  }

  get currentStoreItems(): readonly StoreItem[] {
    return this.storeItems;
  }

  get currentMenuLayout(): MenuLayout {
    return this.menuLayout;
  }

  /** 进入安装确认页。 */
  beginInstall(name: string, detail?: string): void {
    this.installState = { phase: "confirm", name, message: detail };
    this.view = "install";
  }

  /** 显示安装开始页（校验/连接/准备阶段）。 */
  startInstall(name: string, message = "正在开始安装…"): void {
    this.installState = { phase: "starting", name, message };
    this.view = "install";
  }

  /** 更新下载进度页；progress 为 undefined 表示总大小未知。 */
  downloadInstall(name: string, progress?: number, message = "正在下载…"): void {
    this.installState = { phase: "downloading", name, message, progress };
    this.view = "install";
  }

  /** 显示安装进度页。 */
  installProgress(name: string, message = "正在安装…", progress = 0.6): void {
    this.installState = { phase: "progress", name, message, progress };
    this.view = "install";
  }

  /** 显示安装成功或失败结果页。 */
  finishInstall(ok: boolean, message: string): void {
    const name = this.installState?.name ?? "";
    this.installState = { phase: ok ? "done" : "error", name, message };
    this.view = "install";
  }

  /** 直接显示一个安装错误（例如文件无法解析）。 */
  showInstallError(name: string, message: string): void {
    this.installState = { phase: "error", name, message };
    this.view = "install";
  }

  /** 打开任务列表。 */
  openTasks(cells: GridCell[], activeLabel?: string): void {
    this.taskCells = cells;
    this.taskActiveLabel = activeLabel;
    this.taskSelected = Math.max(0, Math.min(this.taskSelected, cells.length - 1));
    if (cells.length === 0) this.taskSelected = 0;
    this.view = "tasks";
  }

  setTasks(cells: GridCell[], activeLabel?: string): void {
    this.taskCells = cells;
    this.taskActiveLabel = activeLabel;
    this.taskSelected = Math.max(0, Math.min(this.taskSelected, cells.length - 1));
    if (cells.length === 0) this.taskSelected = 0;
  }

  /**
   * 清空任务列表（宿主已经销毁全部会话）。
   *
   * 同时丢掉已销毁的前台引用，否则从任务列表返回时可能切回一个
   * 已经销毁的应用。视图保持不变，由列表页自行显示空状态。
   */
  clearTasks(): void {
    this.taskCells = [];
    this.taskActiveLabel = undefined;
    this.taskSelected = 0;
    this.app = undefined;
  }

  get currentTasks(): readonly GridCell[] {
    return this.taskCells;
  }

  openSettings(items?: SettingsItem[]): void {
    if (items) {
      this.settingsItems = items;
      this.settingSelected = 0;
    }
    this.view = "settings";
  }

  setSettings(items: SettingsItem[]): void {
    this.settingsItems = items;
    this.settingSelected = Math.max(0, Math.min(this.settingSelected, items.length - 1));
    if (items.length === 0) this.settingSelected = 0;
  }

  get currentSettings(): readonly SettingsItem[] {
    return this.settingsItems;
  }

  get apps(): readonly GridCell[] {
    return this.cells;
  }

  /** 主菜单实际显示的条目：已安装应用，加上内建应用商店入口（若启用）。 */
  private menuCells(): GridCell[] {
    if (!this.storeEnabled) return this.cells;
    return [...this.cells, { label: "应用商店" }];
  }

  /** 更新菜单内容。当前选中项越界时夹回合法范围。 */
  setApps(cells: GridCell[]): void {
    this.cells = cells;
    const count = this.menuCells().length;
    this.selected = Math.max(0, Math.min(this.selected, Math.max(0, count - 1)));
    if (cells.length === 0) this.topIndex = 0;
    this.settleMenuTop();
  }

  show(view: ShellView): void {
    // 离开安装页就清掉对话框状态，下一次安装失败才不会沿用上一次的应用名。
    if (view !== "install") this.installState = undefined;
    this.view = view;
  }

  /**
   * 处理一个按键。返回是否被 OS 消费。
   *
   * 应用视图下所有 MIDP 键码（包括左右软键 -6/-7）都透传给应用，由 MIDlet
   * 按真机语义自行处理；独立的挂断键 `hangup()` 负责把应用切到后台。
   */
  handleKey(code: number): boolean {
    const action = keyToAction(code);
    if (!action) return false;

    if (this.view === "app" && this.app) {
      this.app.keyPressed(code);
      return true;
    }

    if (this.view === "install") {
      this.performInstall(action);
      return true;
    }

    this.perform(action);
    return true;
  }

  /** 应用视图下把松键也交给应用，保证 pressed/released 成对。 */
  handleKeyUp(code: number): void {
    if (this.view === "app" && this.app) this.app.keyReleased(code);
  }

  /** 直接执行动作（手柄/触屏也可以走这里）。 */
  perform(action: OsAction): void {
    if (this.view === "standby") {
      // 待机界面：左软键进主菜单，右软键进设置。
      if (action === "soft-left") {
        this.view = "menu";
        return;
      }
      if (action === "soft-right") {
        if (this.onOpenSettings) this.onOpenSettings();
        else this.openSettings();
        return;
      }
      return;
    }
    if (this.view === "options") {
      this.performOptions(action);
      return;
    }
    if (this.view === "install") {
      this.performInstall(action);
      return;
    }
    if (this.view === "tasks") {
      this.performTasks(action);
      return;
    }
    if (this.view === "settings") {
      this.performSettings(action);
      return;
    }
    if (this.view === "store") {
      this.performStore(action);
      return;
    }
    this.performMenu(action);
  }

  private performInstall(action: OsAction): void {
    const phase = this.installState?.phase;
    if (!phase) return;
    if (phase === "confirm") {
      if (action === "select" || action === "soft-left") this.onInstallConfirm?.();
      else if (action === "soft-right") this.onInstallCancel?.();
      return;
    }
    if (phase === "progress") return;
    if (action === "select" || action === "soft-left" || action === "soft-right") {
      this.onInstallDismiss?.();
    }
  }

  private performTasks(action: OsAction): void {
    const count = this.taskCells.length;
    if (action === "up" && count > 0) this.taskSelected = (this.taskSelected + count - 1) % count;
    else if (action === "down" && count > 0) this.taskSelected = (this.taskSelected + 1) % count;
    else if (action === "select" && count > 0) {
      this.onTaskSelect?.(this.taskSelected);
    } else if (action === "soft-left" && count > 0) {
      this.onTaskClose?.(this.taskSelected);
    } else if (action === "soft-right") {
      if (this.onTaskCancel) this.onTaskCancel();
      else this.view = this.app ? "app" : "menu";
    }
  }

  private performSettings(action: OsAction): void {
    const count = this.settingsItems.length;
    if (action === "up" && count > 0) this.settingSelected = (this.settingSelected + count - 1) % count;
    else if (action === "down" && count > 0) this.settingSelected = (this.settingSelected + 1) % count;
    else if ((action === "select" || action === "soft-left") && count > 0) {
      const item = this.settingsItems[this.settingSelected];
      if (item) this.onSettingSelect?.(item.key);
    } else if (action === "soft-right") {
      this.view = "standby";
    }
  }

  private performStore(action: OsAction): void {
    const count = this.storeItems.length;
    if (action === "up" && count > 0) this.storeSelected = (this.storeSelected + count - 1) % count;
    else if (action === "down" && count > 0) this.storeSelected = (this.storeSelected + 1) % count;
    else if (action === "select" && count > 0) {
      this.onStoreSelect?.(this.storeSelected);
    } else if (action === "soft-left" && count > 0) {
      // 已安装条目进入商店内的选项页；未安装条目仍然执行安装。
      if (this.storeItems[this.storeSelected]?.installed) this.openStoreOptions();
      else this.onStoreSelect?.(this.storeSelected);
    } else if (action === "soft-right") {
      this.view = "menu";
      this.onStoreClose?.();
    }
  }

  private performMenu(action: OsAction): void {
    const columns =
      this.menuLayout === "grid" ? gridColumns(this.screenSizeValue.width) : 1;
    const cells = this.menuCells();
    const count = cells.length;
    const onStoreCell = this.storeEnabled && this.selected === this.cells.length;
    switch (action) {
      case "left":
        if (this.menuLayout === "grid") this.moveBy(-1, columns);
        break;
      case "right":
        if (this.menuLayout === "grid") this.moveBy(1, columns);
        break;
      case "up":
        this.moveBy(-columns, columns);
        break;
      case "down":
        this.moveBy(columns, columns);
        break;
      case "select":
        if (onStoreCell) {
          this.openStore();
          this.onOpenStore?.();
        } else if (count > 0) this.onSelect?.(this.selected);
        break;
      case "soft-left":
        this.onOptions?.();
        this.openOptions();
        break;
      case "soft-right":
        this.view = "standby";
        break;
      default:
        break;
    }
  }

  /** 打开当前选中应用的选项页。 */
  private openOptions(): void {
    this.optionSource = "menu";
    this.optionIndex = this.selected;
    this.optionSelected = 0;
    this.view = "options";
  }

  /** 打开商店里当前已安装条目的选项页。 */
  private openStoreOptions(): void {
    this.optionSource = "store";
    this.optionIndex = this.storeSelected;
    this.optionSelected = 0;
    this.view = "options";
  }

  private optionItems(): readonly string[] {
    return this.optionSource === "store" ? STORE_OPTION_ITEMS : MENU_OPTION_ITEMS;
  }

  private performOptions(action: OsAction): void {
    const count = this.optionItems().length;
    switch (action) {
      case "up":
        this.optionSelected = (this.optionSelected + count - 1) % count;
        break;
      case "down":
        this.optionSelected = (this.optionSelected + 1) % count;
        break;
      case "select":
      case "soft-left":
        this.chooseOption();
        break;
      case "soft-right":
        this.view = this.optionSource === "store" ? "store" : "menu";
        break;
      default:
        break;
    }
  }

  private chooseOption(): void {
    const option = this.optionSelected;
    const index = this.optionIndex;
    const source = this.optionSource;
    this.optionSelected = 0;

    if (source === "store") {
      this.view = "store";
      if (option === 0) {
        if (this.storeItems[index]?.installed) this.onStoreSelect?.(index);
      } else if (option === 1) {
        this.onStoreUninstall?.(index, false);
      } else if (option === 2) {
        this.onStoreUninstall?.(index, true);
      }
      return;
    }

    this.view = "menu";
    if (this.storeEnabled && index === this.cells.length) {
      if (option === 0) {
        this.openStore();
        this.onOpenStore?.();
      }
      return;
    }
    if (this.cells[index] === undefined) return;
    if (option === 0) {
      this.onSelect?.(index);
    } else if (option === 1) {
      this.onExport?.(index);
    } else if (option === 2) {
      this.onUninstall?.(index, false);
    } else if (option === 3) {
      this.onUninstall?.(index, true);
    }
  }

  /** 当前选项页对应的应用名，供渲染器和测试读取。 */
  private optionAppLabel(): string | undefined {
    if (this.optionSource === "store") return this.storeItems[this.optionIndex]?.name;
    return this.menuCells()[this.optionIndex]?.label;
  }

  /** 让菜单滚动位置跟随当前选中项。 */
  private settleMenuTop(): void {
    this.topIndex = normalizeMenuTop(
      this.screenSizeValue,
      this.menuLayout,
      this.menuCells().length,
      this.selected,
      this.topIndex,
    );
  }

  /** 按网格移动选中项；到边就停住，不回绕（S60 也是停住）。 */
  private moveBy(delta: number, columns: number): void {
    const cells = this.menuCells();
    if (cells.length === 0) return;
    const next = this.selected + delta;
    if (next < 0 || next >= cells.length) return;
    // 上下移动要求同一列，否则最后一行的短行会跳列。
    if (
      this.menuLayout === "grid" &&
      Math.abs(delta) === columns &&
      Math.floor(next / columns) !== Math.floor(this.selected / columns) + Math.sign(delta)
    ) {
      return;
    }
    this.selected = next;
    this.settleMenuTop();
  }

  /**
   * 点击某个可视条目：先把选中项切到目标，再执行该视图的「确认」语义。
   *
   * 菜单/选项/任务/设置/商店分别有自己的作用域，索引只在对应视图有效。
   * 渲染器只发出意图，真正改状态和触发回调都在这里。
   */
  activate(target: ShellActivateTarget, index: number): boolean {
    if (!Number.isInteger(index) || index < 0) return false;
    switch (target) {
      case "menu": {
        if (this.view !== "menu" || index >= this.menuCells().length) return false;
        this.selected = index;
        this.settleMenuTop();
        this.performMenu("select");
        return true;
      }
      case "options": {
        if (this.view !== "options" || index >= this.optionItems().length) return false;
        this.optionSelected = index;
        this.chooseOption();
        return true;
      }
      case "tasks": {
        if (this.view !== "tasks" || index >= this.taskCells.length) return false;
        this.taskSelected = index;
        this.performTasks("select");
        return true;
      }
      case "settings": {
        if (this.view !== "settings") return false;
        const item = this.settingsItems[index];
        if (!item) return false;
        this.settingSelected = index;
        this.onSettingSelect?.(item.key);
        return true;
      }
      case "store": {
        if (this.view !== "store" || index >= this.storeItems.length) return false;
        this.storeSelected = index;
        this.performStore("select");
        return true;
      }
    }
  }

  /** 面向前台渲染器的只读快照。 */
  snapshot(): ShellSnapshot {
    const now = this.clock();
    const status: StatusInfo = {
      clock: `${pad(now.getHours())}:${pad(now.getMinutes())}`,
      signal: this.signal,
      battery: this.battery,
    };
    const base = { screen: { ...this.screenSizeValue }, status };

    switch (this.view) {
      case "standby":
        return {
          ...base,
          view: "standby",
          softkeys: { left: "菜单", right: "设置" },
          standby: {
            operator: "NOKIA",
            clock: status.clock,
            date: `${now.getMonth() + 1}月${now.getDate()}日 ${WEEKDAYS[now.getDay()]}`,
            hint:
              this.cells.length > 0
                ? `已安装 ${this.cells.length} 个应用`
                : "拖入 JAR 以安装",
          },
        };
      case "menu":
        return {
          ...base,
          view: "menu",
          softkeys: { left: "选项", right: "返回" },
          menu: {
            title: "主菜单",
            cells: this.menuCells(),
            selected: this.selected,
            topIndex: this.topIndex,
            layout: this.menuLayout,
          },
        };
      case "options":
        return {
          ...base,
          view: "options",
          softkeys: { left: "选择", right: "返回" },
          options: {
            appLabel: this.optionAppLabel(),
            selected: this.optionSelected,
            source: this.optionSource,
            items: this.optionItems(),
          },
        };
      case "install": {
        const install = this.installState;
        return {
          ...base,
          view: "install",
          softkeys: installSoftkeys(install),
          install,
        };
      }
      case "tasks":
        return {
          ...base,
          view: "tasks",
          softkeys: { left: "关闭", right: "返回" },
          tasks: {
            labels: this.taskCells.map((cell) => cell.label),
            selected: this.taskSelected,
            active: this.taskActiveLabel,
          },
        };
      case "settings":
        return {
          ...base,
          view: "settings",
          softkeys: { left: "修改", right: "返回" },
          settings: {
            items: this.settingsItems,
            selected: this.settingSelected,
          },
        };
      case "store": {
        const data = {
          items: this.storeItems,
          selected: this.storeSelected,
          message: this.storeMessage,
        };
        return {
          ...base,
          view: "store",
          softkeys: { left: storeSoftkeyLeft(data), right: "返回" },
          store: data,
        };
      }
      case "app": {
        const app = this.app;
        const fullscreen = app?.isFullscreen ?? false;
        let data: AppData | undefined;
        if (app) {
          const area = appArea(fullscreen, this.screenSizeValue);
          data = {
            fullscreen,
            area: {
              x: 0,
              y: area.y,
              width: this.screenSizeValue.width,
              height: area.height,
            },
            surface: app.surface,
          };
        }
        return {
          ...base,
          view: "app",
          softkeys:
            app && !fullscreen
              ? { left: "选项", right: "退出" }
              : { left: "", right: "" },
          app: data,
        };
      }
    }
  }
}

/** 渲染器可以点击的条目所属视图。 */
export type ShellActivateTarget = "menu" | "options" | "tasks" | "settings" | "store";

function installSoftkeys(state: InstallState | undefined): SoftkeyLabels {
  if (!state) return { left: "", right: "" };
  if (state.phase === "confirm") return { left: "安装", right: "取消" };
  if (state.phase === "done" || state.phase === "error") {
    return { left: "确定", right: "" };
  }
  return { left: "", right: "" };
}
