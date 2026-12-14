import { Screen } from "./screen.ts";
import { keyToAction, type OsAction } from "./input.ts";
import type { GridCell } from "./ui/grid.ts";
import { drawStatusBar, type StatusInfo } from "./ui/statusBar.ts";
import { drawSoftkeyBar } from "./ui/softkeyBar.ts";
import { renderMenu, type MenuLayout } from "./views/menu.ts";
import { OPTION_ITEMS, renderOptions } from "./views/options.ts";
import { renderStandby } from "./views/standby.ts";
import { appArea } from "./types.ts";

/** 当前显示哪个界面。`app` 表示前台有一个应用在跑（S3），`options` 是应用选项页。 */
export type ShellView = "standby" | "menu" | "app" | "options";

/** 前台应用需要向 OS 提供的最小接口，便于测试注入假实现。 */
export interface ShellApp {
  readonly surface: { readonly width: number; readonly height: number; readonly pixels: Uint8ClampedArray };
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
  /** 选项页选择「卸载应用」时回调，参数是当前菜单项索引。 */
  onUninstall?: (index: number) => void;
  /** 应用退出（自己销毁或被用户挂断）后回调，宿主据此清理会话。 */
  onAppExit?: () => void;
  /** 应用列表布局，默认单列列表（`list`）；传 `grid` 可切回宫格。 */
  menuLayout?: MenuLayout;
}

const WEEKDAYS = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

/**
 * OS 外壳：持有屏幕与界面状态，接收按键，产出可上屏的一帧。
 *
 * 完全 DOM-free（ADR-0015）：宿主把它当纯函数对象用——喂键、取 pixels。
 */
export class Shell {
  readonly screen = new Screen();

  private view: ShellView = "standby";
  private cells: GridCell[] = [];
  private selected = 0;
  private topIndex = 0;
  private readonly clock: () => Date;
  private readonly signal: number;
  private readonly battery: number;
  private readonly onSelect: ((index: number) => void) | undefined;
  private readonly onOptions: (() => void) | undefined;
  private readonly onUninstall: ((index: number) => void) | undefined;
  private readonly onAppExit: (() => void) | undefined;
  private readonly menuLayout: MenuLayout;
  private optionSelected = 0;
  private app: ShellApp | undefined;

  constructor(options: ShellOptions = {}) {
    this.clock = options.clock ?? (() => new Date());
    this.signal = options.signal ?? 4;
    this.battery = options.battery ?? 100;
    this.onSelect = options.onSelect;
    this.onOptions = options.onOptions;
    this.onUninstall = options.onUninstall;
    this.onAppExit = options.onAppExit;
    this.menuLayout = options.menuLayout ?? "list";
  }

  /** 前台应用；未启动时 undefined。 */
  get foreground(): ShellApp | undefined {
    return this.app;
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

  get apps(): readonly GridCell[] {
    return this.cells;
  }

  /** 更新菜单内容。当前选中项越界时夹回合法范围。 */
  setApps(cells: GridCell[]): void {
    this.cells = cells;
    this.selected = Math.max(0, Math.min(this.selected, cells.length - 1));
    if (cells.length === 0) this.topIndex = 0;
  }

  show(view: ShellView): void {
    this.view = view;
  }

  /**
   * 处理一个按键。返回是否被 OS 消费。
   *
   * 应用视图下**不拦截**按键：只有挂断键（右软键/-7）与左软键是 OS 保留的，
   * 其余（方向、确认、数字）全部透传给应用，和真机一致。
   */
  handleKey(code: number): boolean {
    const action = keyToAction(code);
    if (!action) return false;

    if (this.view === "app" && this.app) {
      if (action === "soft-right") {
        // 挂断 = 退出应用（S60 的通用约定）。
        this.closeApp();
        return true;
      }
      if (action === "soft-left") {
        // 左软键交给应用自己当「选项/确认」处理（很多游戏把它当菜单键）。
        this.app.keyPressed(-6);
        return true;
      }
      this.app.keyPressed(code);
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
      // 待机界面：左软键进主菜单，上下键也可以直接进（S60 里菜单键才进，这里放宽）。
      if (action === "soft-left") {
        this.view = "menu";
        return;
      }
      return;
    }
    if (this.view === "options") {
      this.performOptions(action);
      return;
    }
    this.performMenu(action);
  }

  private performMenu(action: OsAction): void {
    const columns = this.menuLayout === "grid" ? 3 : 1;
    const count = this.cells.length;
    switch (action) {
      case "left":
        if (this.menuLayout === "grid") this.moveBy(-1);
        break;
      case "right":
        if (this.menuLayout === "grid") this.moveBy(1);
        break;
      case "up":
        this.moveBy(-columns);
        break;
      case "down":
        this.moveBy(columns);
        break;
      case "select":
        if (count > 0) this.onSelect?.(this.selected);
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
    this.optionSelected = 0;
    this.view = "options";
  }

  private performOptions(action: OsAction): void {
    const count = OPTION_ITEMS.length;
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
        this.view = "menu";
        break;
      default:
        break;
    }
  }

  private chooseOption(): void {
    const index = this.selected;
    const option = this.optionSelected;
    this.view = "menu";
    this.optionSelected = 0;
    if (this.cells[index] === undefined) return;
    if (option === 0) {
      this.onSelect?.(index);
    } else if (option === 1) {
      this.onUninstall?.(index);
    }
  }

  /** 按网格移动选中项；到边就停住，不回绕（S60 也是停住）。 */
  private moveBy(delta: number): void {
    if (this.cells.length === 0) return;
    const next = this.selected + delta;
    if (next < 0 || next >= this.cells.length) return;
    // 上下移动要求同一列，否则最后一行的短行会跳列。
    if (Math.abs(delta) === 3 && Math.floor(next / 3) !== Math.floor(this.selected / 3) + Math.sign(delta)) {
      return;
    }
    this.selected = next;
  }

  /** 画一帧，返回屏幕（供宿主取 pixels 上屏）。 */
  render(): Screen {
    const now = this.clock();
    const status: StatusInfo = {
      clock: `${pad(now.getHours())}:${pad(now.getMinutes())}`,
      signal: this.signal,
      battery: this.battery,
    };
    // 先画视图（它会 begin/清屏），最后压状态栏，否则状态栏会被视图清掉。
    if (this.view === "app") {
      this.renderApp();
      if (this.app?.isFullscreen) return this.screen;
    } else if (this.view === "options") {
      renderOptions(this.screen, {
        appLabel: this.cells[this.selected]?.label,
        selected: this.optionSelected,
      });
    } else if (this.view === "menu") {
      this.topIndex = renderMenu(this.screen, {
        cells: this.cells,
        selected: this.selected,
        topIndex: this.topIndex,
        layout: this.menuLayout,
      });
    } else {
      renderStandby(this.screen, {
        operator: "NOKIA",
        clock: status.clock,
        date: `${now.getMonth() + 1}月${now.getDate()}日 ${WEEKDAYS[now.getDay()]}`,
        hint: this.cells.length > 0 ? `已安装 ${this.cells.length} 个应用` : "拖入 JAR 以安装",
      });
    }
    drawStatusBar(this.screen.pen, status);
    return this.screen;
  }

  /**
   * 应用视图的合成：清屏 → 把应用 surface 贴到应用区 → 画两条栏。
   *
   * 关键点是**应用区只贴应用高度那一段**：应用自己以为从 (0,0) 开始画，
   * OS 负责把它放到状态栏下方。
   */
  private renderApp(): void {
    const app = this.app;
    this.screen.begin(0x000000);
    if (!app) return;

    const area = appArea(app.isFullscreen);
    // 应用 surface 高度即应用区高度；宽度与整屏一致。
    this.screen.blit(app.surface, 0, area.y);

    if (!app.isFullscreen) {
      drawSoftkeyBar(this.screen.pen, "选项", "退出");
    }
  }
}
