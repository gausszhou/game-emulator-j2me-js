import { Screen } from "./screen.ts";
import { keyToAction, type OsAction } from "./input.ts";
import type { GridCell } from "./ui/grid.ts";
import { drawStatusBar, type StatusInfo } from "./ui/statusBar.ts";
import { renderMenu } from "./views/menu.ts";
import { renderStandby } from "./views/standby.ts";

/** 当前显示哪个界面。`app` 在 S3 接入运行时后启用。 */
export type ShellView = "standby" | "menu";

export interface ShellOptions {
  /** 注入时钟，测试里可以固定时间。 */
  clock?: () => Date;
  signal?: number;
  battery?: number;
  /** 选中菜单项时回调；S3 用它启动应用，S2 只观察。 */
  onSelect?: (index: number) => void;
  /** `soft-left` 在菜单里打开选项菜单；S2 先记录意图。 */
  onOptions?: () => void;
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

  constructor(options: ShellOptions = {}) {
    this.clock = options.clock ?? (() => new Date());
    this.signal = options.signal ?? 4;
    this.battery = options.battery ?? 100;
    this.onSelect = options.onSelect;
    this.onOptions = options.onOptions;
  }

  get currentView(): ShellView {
    return this.view;
  }

  get selectedIndex(): number {
    return this.selected;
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

  /** 处理一个按键。返回是否被 OS 消费（未被消费的可以透传给应用）。 */
  handleKey(code: number): boolean {
    const action = keyToAction(code);
    if (!action) return false;
    this.perform(action);
    return true;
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
    this.performMenu(action);
  }

  private performMenu(action: OsAction): void {
    const columns = 3;
    const count = this.cells.length;
    switch (action) {
      case "left":
        this.moveBy(-1);
        break;
      case "right":
        this.moveBy(1);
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
        break;
      case "soft-right":
        this.view = "standby";
        break;
      default:
        break;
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
    if (this.view === "menu") {
      this.topIndex = renderMenu(this.screen, {
        cells: this.cells,
        selected: this.selected,
        topIndex: this.topIndex,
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
}
