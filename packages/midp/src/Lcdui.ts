import {
  ClassFile,
  ConstantPool,
  diagnostics,
  type FieldInfo,
  type Interpreter,
  JavaException,
  type MethodInfo,
  type Runtime,
} from "@gausszhou/j2me-cldc";
import { Font } from "./Font.ts";
import { Graphics, JavaError } from "./Graphics.ts";
import { markPixelBufferDirty } from "./Canvas2DGraphics.ts";
import { Image, checkImageDimensions } from "./Image.ts";
import { Surface, type DeviceSink, type FileStorage, type HostServices, type PimStorage } from "@gausszhou/j2me-pal";
import { installGame } from "./Game.ts";
import { installIo } from "./Io.ts";
import { attachPimStorage, installPim } from "./Pim.ts";
import { dispatchBluetoothEvents, installBluetooth } from "./Bluetooth.ts";
import { dispatchWirelessEvents } from "./WirelessMessaging.ts";
import { dispatchSensorEvents, installSensor } from "./Sensor.ts";
import { installLegacyVendor } from "./LegacyVendor.ts";
import { installVendor } from "./Vendor.ts";
import { installM3g } from "./m3g/index.ts";
import type { M3gRenderBackend } from "./m3g/backend.ts";
import type { M3dRenderBackend } from "./m3d/backend.ts";
import { installM3d } from "./m3d/index.ts";
import {
  clearMediaEvents,
  dispatchMediaEvents,
  installMedia,
  renderVideoOverlays,
  type AudioOutput,
} from "./Media.ts";
import { installRms, type RmsStorage } from "./Rms.ts";

/**
 * LCDUI 的 VM 绑定（M1.5）。
 *
 * 这里把 `javax/microedition/lcdui/*` 的类签名注册成核心类，并用原生方法接到
 * midp 侧的 `Graphics` / `Font` / `Image` 上。宿主拿 `DisplayHost` 做三件事：
 * 创建 `Runtime` 后 `installLcdui`、按键时调用 `keyPressed/keyReleased`、
 * 每次重绘调用 `render`（内部以 `invokeVirtual` 进入 Java 的 `Canvas.paint`）。
 *
 * 原生方法保持叶子语义，不回调 Java（ADR-0003）；`setCurrent` 只记录状态并
 * 标记重绘，由宿主在下一拍统一调用 `render`。
 */
const PUBLIC = 0x0001;
const PROTECTED = 0x0004;
const STATIC = 0x0008;
const NATIVE = 0x0100;
const ABSTRACT = 0x0400;

const MIDLET = "javax/microedition/midlet/MIDlet";
const DISPLAYABLE = "javax/microedition/lcdui/Displayable";
const SCREEN = "javax/microedition/lcdui/Screen";
const CANVAS = "javax/microedition/lcdui/Canvas";
const DISPLAY = "javax/microedition/lcdui/Display";
const GRAPHICS = "javax/microedition/lcdui/Graphics";
const IMAGE = "javax/microedition/lcdui/Image";
const FONT = "javax/microedition/lcdui/Font";
const COMMAND = "javax/microedition/lcdui/Command";
const COMMAND_LISTENER = "javax/microedition/lcdui/CommandListener";
const TEXTBOX = "javax/microedition/lcdui/TextBox";
const ALERT = "javax/microedition/lcdui/Alert";
const ALERT_TYPE = "javax/microedition/lcdui/AlertType";
const ITEM_STATE_LISTENER = "javax/microedition/lcdui/ItemStateListener";
const ITEM_COMMAND_LISTENER = "javax/microedition/lcdui/ItemCommandListener";
const CUSTOM_ITEM = "javax/microedition/lcdui/CustomItem";
const MIDLET_STATE_CHANGE = "javax/microedition/midlet/MIDletStateChangeException";
const CHOICE = "javax/microedition/lcdui/Choice";
const LIST = "javax/microedition/lcdui/List";
const FORM = "javax/microedition/lcdui/Form";
const ITEM = "javax/microedition/lcdui/Item";
const STRING_ITEM = "javax/microedition/lcdui/StringItem";
const IMAGE_ITEM = "javax/microedition/lcdui/ImageItem";
const SPACER = "javax/microedition/lcdui/Spacer";
const TEXT_FIELD = "javax/microedition/lcdui/TextField";
const CHOICE_GROUP = "javax/microedition/lcdui/ChoiceGroup";
const GAUGE = "javax/microedition/lcdui/Gauge";
const DATE_FIELD = "javax/microedition/lcdui/DateField";
const TICKER = "javax/microedition/lcdui/Ticker";

function nativeMethod(
  name: string,
  descriptor: string,
  isStatic = false,
  access = PUBLIC,
): MethodInfo {
  return {
    access: access | NATIVE | (isStatic ? STATIC : 0),
    name,
    descriptor,
    attributes: [],
    code: null,
  };
}

function abstractMethod(name: string, descriptor: string): MethodInfo {
  return {
    access: PUBLIC | ABSTRACT,
    name,
    descriptor,
    attributes: [],
    code: null,
  };
}

function classDef(
  name: string,
  superName: string,
  methods: MethodInfo[],
  accessFlags = PUBLIC,
  fields: FieldInfo[] = [],
  interfaces: string[] = [],
): ClassFile {
  return new ClassFile(name, new Uint8Array(0), {
    minor: 0,
    major: 48,
    accessFlags,
    superName,
    interfaces,
    fields,
    methods,
    attributes: [],
    constantPool: new ConstantPool([]),
  });
}

/**
 * javax.microedition.lcdui.Canvas 的游戏动作常量（MIDP 2.0 规范）。
 * 注意不是连续的 1..5：LEFT=2、RIGHT=5、DOWN=6、FIRE=8，
 * 因为 `GameCanvas.getKeyStates()` 的比特位就是 `1 << action`。
 */
const CANVAS_CONSTANTS: ReadonlyArray<[string, number]> = [
  ["UP", 1],
  ["DOWN", 6],
  ["LEFT", 2],
  ["RIGHT", 5],
  ["FIRE", 8],
  ["GAME_A", 9],
  ["GAME_B", 10],
  ["GAME_C", 11],
  ["GAME_D", 12],
  ["KEY_NUM0", 48],
  ["KEY_NUM1", 49],
  ["KEY_NUM2", 50],
  ["KEY_NUM3", 51],
  ["KEY_NUM4", 52],
  ["KEY_NUM5", 53],
  ["KEY_NUM6", 54],
  ["KEY_NUM7", 55],
  ["KEY_NUM8", 56],
  ["KEY_NUM9", 57],
  ["KEY_STAR", 42],
  ["KEY_POUND", 35],
];

function constantField(name: string, descriptor = "I", access = PUBLIC | STATIC | 0x0010): FieldInfo {
  return {
    access,
    name,
    descriptor,
    attributes: [],
  };
}

/** 宿主侧的显示状态：屏幕、当前 Displayable、属性与重绘标记。 */
type HostInputEvent =
  | { readonly kind: "key"; readonly code: number; readonly pressed: boolean }
  | { readonly kind: "repeat"; readonly code: number }
  | {
      readonly kind: "pointer";
      readonly name: "pointerPressed" | "pointerReleased" | "pointerDragged";
      readonly x: number;
      readonly y: number;
    };

interface ListState {
  items: string[];
  selected: number;
  /** MULTIPLE 列表每项的选中状态；单选列表由 selected 决定。 */
  flags: boolean[];
  images: number[];
  fonts?: Array<number | undefined>;
}

export class DisplayHost {
  /* 尺寸与绘制目标可变：应用调用 `Canvas.setFullScreenMode` 时应用区高度会变
     （240×272 ↔ 240×320），宿主据此重新分配 surface。 */
  width: number;
  height: number;
  surface: Surface;
  graphics: Graphics;
  /** 画软键栏/菜单专用，避免与 Java paint 的裁剪、平移状态互相影响。 */
  uiGraphics: Graphics;
  readonly properties = new Map<string, string>();
  /** 宿主提供的 RMS 存储；缺省时只看内存。 */
  readonly storage: RmsStorage | undefined;
  /** 宿主音频输出；缺省时静音。 */
  readonly audio: AudioOutput | undefined;
  /** 宿主可选设备能力（振动/灯光/电量）。 */
  device: DeviceSink | undefined;
  /** 宿主提供的 JSR-75 虚拟盘持久化适配器。 */
  readonly fileStorage: FileStorage | undefined;
  /** 虚拟盘快照的命名空间（按应用 uid 或直接模式命名）。 */
  readonly fileStorageName: string | undefined;
  /** 宿主提供的 JSR-75 PIM 联系人持久化适配器。 */
  readonly pimStorage: PimStorage | undefined;
  /** PIM 快照的命名空间（按应用 uid 或直接模式命名）。 */
  readonly pimStorageName: string | undefined;
  /** 宿主注入的可选硬件/服务后端（蓝牙/传感器/消息网关/媒体）。 */
  readonly services: HostServices | undefined;
  /** 可选 M3G GPU 渲染后端；未注入时由软件光栅器处理。 */
  readonly m3gBackend: M3gRenderBackend | undefined;
  /** 可选 Micro3D GPU 渲染后端（WebGL2）；未注入时由软件光栅器处理。 */
  readonly m3dBackend: M3dRenderBackend | undefined;
  /** FullCanvas 自动请求的全屏状态，切换回普通界面时要恢复。 */
  autoFullScreen = false;
  /** GameCanvas 的按键位图（Canvas.*_PRESSED）。 */
  readonly pressedBits = { pressed: 0 };

  current = 0;
  /** 已经收到 showNotify 的 Displayable，用于检测切换。 */
  shown = 0;
  midlet = 0;
  private readonly commands = new Map<number, number[]>();
  private readonly commandPriorities = new Map<number, number>();
  private readonly listeners = new Map<number, number>();
  displayHandle = 0;
  fontHandle = 0;
  destroyed = false;
  /** 网络后端是否已随会话关闭（`shutdown` 与自毁路径可能先后触发）。 */
  private networkClosed = false;
  /** MIDlet 主动 notifyPaused 后置真；重新 startApp 时由宿主/测试复位。 */
  midletPaused = false;
  /** MIDlet 调用 resumeRequest 后置真，等待宿主重新激活。 */
  resumeRequested = false;
  /**
   * 宿主可选的 `platformRequest(URL)` 处理器。
   *
   * 返回 true 表示 MIDlet 套件必须先退出才能处理该 URL，false 表示已受理/
   * 无需退出；返回 undefined 或未提供回调时按「当前平台不支持外部 URL」处理，
   * 离线运行时不打开任何外部应用，但仍返回 false 避免打断退出流程。
   */
  onPlatformRequest: ((url: string) => boolean | undefined) | undefined;
  /** 宿主可选钩子：MIDlet 通过 resumeRequest 请求回到前台。 */
  onResumeRequest: (() => void) | undefined;
  /** 是否已经调用过 `onDestroy`，避免宿主销毁与 MIDlet 自毁重复通知。 */
  private destroyNotified = false;
  /** 是否已经进入过宿主发起的销毁流程（避免 destroyApp 重入）。 */
  private destroyDispatched = false;
  repaintRequested = true;
  /** Command 菜单是否展开，以及当前选中项。 */
  private menuOpen = false;
  private menuIndex = 0;
  private graphicsHandle = 0;
  /** Alert 关闭后要返回的 Displayable。 */
  returnDisplay = 0;
  /** 当前 Alert 的显示时刻；undefined 表示当前不是 Alert。 */
  alertShownAt: number | undefined;
  /** 已经为该 Alert 触发过超时，避免自定义监听器不切界面时每拍重复触发。 */
  alertTimeoutFiredFor = 0;
  /** Alert.DISMISS_COMMAND 的 Java 句柄，供默认/自定义监听器回调使用。 */
  alertDismissCommand = 0;
  onRepaint: (() => void) | undefined;
  onDestroy: (() => void) | undefined;
  /**
   * `Canvas.serviceRepaints()` 的宿主回调。
   *
   * 很多国产游戏用「repaint + serviceRepaints」写忙等循环来等待按键，例如：
   * `for (int i = 8; i == 8; ) { repaint(); serviceRepaints(); }`
   * 真机上 serviceRepaints 会同步把画面刷出去，并让事件队列有机会投递；
   * 如果它是空实现，这个循环就永远等不到按键。
   */
  onServiceRepaints: (() => void) | undefined;
  /** 由宿主回填，serviceRepaints 需要它来重置死循环预算。 */
  interpreter: Interpreter | undefined;
  /** 画布尺寸变化监听（离屏缓冲需在触发 sizeChanged 前跟随重建）。 */
  private readonly sizeListeners = new Set<(width: number, height: number) => void>();

  /**
   * 应用请求切换全屏模式时回调。
   *
   * 平台层（如 Symbian 外壳）据此决定应用区尺寸：普通模式扣掉状态栏与软键栏，
   * 全屏模式占满整屏。`DisplayHost` 自己不知道「状态栏多高」，只负责转发意图。
   */
  onFullScreenChange: ((fullscreen: boolean) => void) | undefined;

  constructor(
    width = 240,
    height = 320,
    storage?: RmsStorage,
    audio?: AudioOutput,
    device?: DeviceSink,
    fileStorage?: FileStorage,
    fileStorageName?: string,
    pimStorage?: PimStorage,
    pimStorageName?: string,
    services?: HostServices,
    m3gBackend?: M3gRenderBackend,
    m3dBackend?: M3dRenderBackend,
  ) {
    this.width = width;
    this.height = height;
    this.storage = storage;
    this.audio = audio;
    this.device = device;
    this.fileStorage = fileStorage;
    this.fileStorageName = fileStorageName;
    this.pimStorage = pimStorage;
    this.pimStorageName = pimStorageName;
    this.services = services;
    this.m3gBackend = m3gBackend;
    this.m3dBackend = m3dBackend;
    this.surface = new Surface(width, height);
    this.graphics = new Graphics(this.surface);
    this.uiGraphics = new Graphics(this.surface);
  }

  /**
   * 改变应用区尺寸并重新分配绘制目标。
   *
   * 传入 `interpreter` 时会触发当前 Displayable 的 `sizeChanged(w,h)`——
   * 规范要求尺寸变化先于下一次 `paint`，游戏靠它重排界面。
   */
  setSize(width: number, height: number, interpreter?: Interpreter): boolean {
    if (width === this.width && height === this.height) return false;
    this.width = width;
    this.height = height;
    this.surface = new Surface(width, height);
    this.graphics = new Graphics(this.surface);
    this.uiGraphics = new Graphics(this.surface);
    // Java 侧的 Graphics 对象在首次绘制时创建、绑定了旧 surface；
    // 换缓冲后必须让它重建，否则 `paint` 会画进已经丢弃的旧缓冲，
    // 表现为「尺寸变了但画面不更新」。
    this.graphicsHandle = 0;
    // 尺寸变了必须重绘，否则宿主会一直上屏旧内容。
    this.repaintRequested = true;
    // 先让 GameCanvas 等离屏缓冲跟随重建，再通知 Java sizeChanged，避免
    // 应用在回调里通过已取得的 Graphics 继续往旧尺寸缓冲绘制。
    for (const listener of [...this.sizeListeners]) listener(width, height);
    if (interpreter && this.current !== 0 && interpreter.hasVirtual(this.current, "sizeChanged", "(II)V")) {
      interpreter.invokeNested(this.current, "sizeChanged", "(II)V", [width, height]);
    }
    return true;
  }

  /**
   * 注册画布尺寸变化监听；在 surface 重建之后、Java sizeChanged 之前同步触发。
   * 返回取消注册函数。
   */
  addSizeListener(listener: (width: number, height: number) => void): () => void {
    this.sizeListeners.add(listener);
    return () => {
      this.sizeListeners.delete(listener);
    };
  }

  private readonly serialQueue: number[] = [];

  private readonly eventQueue: HostInputEvent[] = [];

  private eventThread = false;

  /** 打开后按键先入队，由宿主每拍调用 `dispatchEvents` 统一分派。 */
  enableEventThread(): void {
    this.eventThread = true;
  }

  /**
   * 处理排队事件：按键 → `keyPressed`/`keyReleased`，再执行 `callSerially`。
   * 返回本拍处理的事件数。事件线程与渲染分离，避免在绘制中重入 Java。
   */
  dispatchEvents(interpreter: Interpreter): number {
    if (interpreter.isWaiting) return 0;
    let count = 0;
    while (this.eventQueue.length > 0 && count < 64) {
      const event = this.eventQueue.shift();
      if (!event) break;
      if (event.kind === "key") {
        if (event.pressed) this.dispatchKeyPressed(interpreter, event.code);
        else this.dispatchKeyReleased(interpreter, event.code);
      } else if (event.kind === "repeat") {
        this.dispatchKeyRepeated(interpreter, event.code);
      } else {
        this.dispatchPointer(interpreter, event.name, event.x, event.y);
      }
      count += 1;
    }
    count += this.dispatchSerial(interpreter);
    count += dispatchMediaEvents(interpreter);
    count += dispatchWirelessEvents(interpreter);
    count += dispatchBluetoothEvents(interpreter);
    count += dispatchSensorEvents(interpreter);
    if (this.checkAlertTimeout(interpreter)) count += 1;
    return count;
  }

  /** `Display.callSerially`：排队到宿主下一拍执行。 */
  callSerially(runnable: number): void {
    this.serialQueue.push(runnable);
  }

  /**
   * 执行本拍开始前已排队的 callSerially 回调；返回执行个数。
   *
   * 只处理进入本方法时已在队列里的任务，执行期间新入队的任务留到下一拍。
   * 否则像 JBenchmark 这类在 `run()` 末尾重新 `callSerially(this)` 的动画循环，
   * 会在同一次 dispatchSerial 里连续跑到 256 次上限，把中间的 repaint/paint
   * 全部饿死，导致它按帧计时的测试直接跳过。
   */
  dispatchSerial(interpreter: Interpreter): number {
    const pending = Math.min(this.serialQueue.length, 256);
    let count = 0;
    while (count < pending) {
      const runnable = this.serialQueue.shift();
      if (runnable === undefined) break;
      interpreter.invokeNested(runnable, "run", "()V");
      count += 1;
    }
    return count;
  }

  /** 执行一次 Java 的 `Canvas.paint(Graphics)`；返回是否真的画了。 */
  render(interpreter: Interpreter): boolean {
    if (interpreter.isWaiting) return false;
    if (this.current === 0) return false;
    if (this.current !== this.shown) {
      if (this.shown !== 0 && interpreter.hasVirtual(this.shown, "hideNotify", "()V")) {
        interpreter.invokeNested(this.shown, "hideNotify", "()V");
      }
      this.shown = this.current;
      if (interpreter.hasVirtual(this.shown, "showNotify", "()V")) {
        interpreter.invokeNested(this.shown, "showNotify", "()V");
      }
    }

    // 本次 paint 完成即消费掉待处理重绘请求；若 paint 内部又调用 repaint()，
    // 或仍有视频覆盖层在播放，下面会重新置位。否则宿主每帧都会误以为需要重绘，
    // 对「repaint + serviceRepaints 主循环」的游戏会造成每帧重复 paint（闪屏）。
    this.repaintRequested = false;
    this.graphics.resetForPaint();
    this.uiGraphics.resetForPaint();
    const kind = interpreter.runtime.classNameOf(this.current);
    const highLevel = [TEXTBOX, ALERT, LIST, FORM].find((base) =>
      this.isSubclassOf(interpreter, kind, base),
    );
    if (highLevel) {
      this.drawHighLevel(interpreter, highLevel);
      if (renderVideoOverlays(interpreter.runtime, this.surface) > 0) this.repaintRequested = true;
      this.drawCommandArea(interpreter);
      this.drawTicker(interpreter);
      return true;
    }
    if (this.graphicsHandle === 0) {
      this.graphicsHandle = interpreter.runtime.allocateNative(GRAPHICS, this.graphics);
    }
    interpreter.invokeNested(this.current, "paint", `(L${GRAPHICS};)V`, [this.graphicsHandle]);
    if (renderVideoOverlays(interpreter.runtime, this.surface) > 0) this.repaintRequested = true;
    this.drawCommandArea(interpreter);
    this.drawTicker(interpreter);
    return true;
  }

  private isSubclassOf(interpreter: Interpreter, className: string, base: string): boolean {
    let current: string | null = className;
    const visited = new Set<string>();
    while (current && !visited.has(current)) {
      if (current === base) return true;
      visited.add(current);
      current = interpreter.runtime.getClass(current)?.superName ?? null;
    }
    return false;
  }

  private static gameBit(code: number): number {
    switch (code) {
      case -1: return 2; // UP_PRESSED
      case -2: return 64; // DOWN_PRESSED
      case -3: return 4; // LEFT_PRESSED
      case -4: return 32; // RIGHT_PRESSED
      case -5: return 256; // FIRE_PRESSED
      default: return 0;
    }
  }

  keyPressed(interpreter: Interpreter, code: number): void {
    if (this.eventThread) {
      this.eventQueue.push({ kind: "key", code, pressed: true });
      return;
    }
    this.dispatchKeyPressed(interpreter, code);
  }

  private dispatchKeyPressed(interpreter: Interpreter, code: number): void {
    this.pressedBits.pressed |= DisplayHost.gameBit(code);
    if (this.menuOpen) {
      const commands = this.commands.get(this.current) ?? [];
      if (code === -1) {
        this.menuIndex = (this.menuIndex + commands.length - 1) % commands.length;
        this.repaintRequested = true;
        return;
      }
      if (code === -2) {
        this.menuIndex = (this.menuIndex + 1) % commands.length;
        this.repaintRequested = true;
        return;
      }
      if (code === -5 || code === 10 || code === 13) {
        const command = commands[this.menuIndex];
        this.menuOpen = false;
        this.repaintRequested = true;
        this.invokeCommand(interpreter, command);
        return;
      }
      if (code === -3 || code === -7) {
        this.menuOpen = false;
        this.repaintRequested = true;
        return;
      }
    }
    if (this.current === 0) return;
    // 左右软键走 MIDP Command 语义：左侧触发/展开命令菜单，右侧触发 Exit。
    // 没有对应 Command 时继续按原键码透传给 Canvas 游戏（真机也是软键码 -6/-7）。
    if (code === -6) {
      if (this.handleLeftSoftCommand(interpreter)) return;
    } else if (code === -7) {
      if (this.handleRightSoftExit(interpreter)) return;
    }
    const kind = interpreter.runtime.classNameOf(this.current);
    // 应用可以继承 List/Form/TextBox/Alert；按键导航按继承链判断，
    // 不能只比较精确类名，否则子类界面会吞掉所有按键。
    const highLevel = [TEXTBOX, ALERT, LIST, FORM].find((base) =>
      this.isSubclassOf(interpreter, kind, base),
    );
    if (highLevel === TEXTBOX) {
      this.editTextBox(interpreter, code);
      return;
    }
    if (highLevel === ALERT) {
      if (code === -5 || code === 10 || code === 13 || code === -3) {
        this.dismissAlert(interpreter);
      }
      return;
    }
    if (highLevel === LIST) {
      this.navigateList(interpreter, code);
      return;
    }
    if (highLevel === FORM) {
      const state = interpreter.runtime.hostAt<{ items: number[]; scroll: number; focus: number }>(
        this.current,
      );
      if (code === -1 || code === -2) {
        const fields = state.items
          .map((item, index) => ({ item, index }))
          .filter(({ item }) => {
            const itemKind = interpreter.runtime.classNameOf(item);
            return itemKind === TEXT_FIELD || itemKind === CHOICE_GROUP;
          });
        if (fields.length > 0) {
          const current = Math.max(0, fields.findIndex(({ index }) => index === state.focus));
          const next = Math.max(0, Math.min(fields.length - 1, current + (code === -1 ? -1 : 1)));
          state.focus = fields[next].index;
        } else if (code === -1) {
          state.scroll = Math.max(0, state.scroll - 12);
        } else {
          state.scroll += 12;
        }
        this.repaintRequested = true;
        return;
      }
      this.editFormField(interpreter, state, code);
      return;
    }
    if (interpreter.hasVirtual(this.current, "keyPressed", "(I)V")) {
      diagnostics.info("input", "按键交给 MIDlet", { code, target: kind });
      interpreter.invokeNested(this.current, "keyPressed", "(I)V", [code]);
    } else {
      // 没有处理器就是按键丢失，必须可见——否则表现为「按键没反应」却查不到原因。
      diagnostics.warn("input", "按键无人处理", { code, target: kind });
    }
  }

  keyReleased(interpreter: Interpreter, code: number): void {
    if (this.eventThread) {
      this.eventQueue.push({ kind: "key", code, pressed: false });
      return;
    }
    this.dispatchKeyReleased(interpreter, code);
  }

  /** `Canvas.keyRepeated`：只在当前 Canvas 声明支持重复按键时派发。 */
  keyRepeated(interpreter: Interpreter, code: number): void {
    if (this.eventThread) {
      this.eventQueue.push({ kind: "repeat", code });
      return;
    }
    this.dispatchKeyRepeated(interpreter, code);
  }

  private dispatchKeyRepeated(interpreter: Interpreter, code: number): void {
    if (this.current === 0) return;
    if (!interpreter.hasVirtual(this.current, "hasRepeatEvents", "()Z")) return;
    if (!interpreter.invokeNested(this.current, "hasRepeatEvents", "()Z")) return;
    if (!interpreter.hasVirtual(this.current, "keyRepeated", "(I)V")) return;
    interpreter.invokeNested(this.current, "keyRepeated", "(I)V", [code]);
  }

  /** 指针事件：只有声明支持指针的 Canvas 才会收到；拖动事件还要求支持拖动。 */
  pointerPressed(interpreter: Interpreter, x: number, y: number): void {
    this.queueOrDispatchPointer(interpreter, "pointerPressed", x, y);
  }

  pointerReleased(interpreter: Interpreter, x: number, y: number): void {
    this.queueOrDispatchPointer(interpreter, "pointerReleased", x, y);
  }

  pointerDragged(interpreter: Interpreter, x: number, y: number): void {
    this.queueOrDispatchPointer(interpreter, "pointerDragged", x, y);
  }

  private queueOrDispatchPointer(
    interpreter: Interpreter,
    name: "pointerPressed" | "pointerReleased" | "pointerDragged",
    x: number,
    y: number,
  ): void {
    if (this.eventThread) {
      this.eventQueue.push({ kind: "pointer", name, x, y });
      return;
    }
    this.dispatchPointer(interpreter, name, x, y);
  }

  private dispatchPointer(
    interpreter: Interpreter,
    name: "pointerPressed" | "pointerReleased" | "pointerDragged",
    x: number,
    y: number,
  ): void {
    if (this.current === 0) return;
    if (!interpreter.hasVirtual(this.current, "hasPointerEvents", "()Z")) return;
    if (!interpreter.invokeNested(this.current, "hasPointerEvents", "()Z")) return;
    if (name === "pointerDragged") {
      if (!interpreter.hasVirtual(this.current, "hasPointerMotionEvents", "()Z")) return;
      if (!interpreter.invokeNested(this.current, "hasPointerMotionEvents", "()Z")) return;
    }
    if (!interpreter.hasVirtual(this.current, name, "(II)V")) return;
    interpreter.invokeNested(this.current, name, "(II)V", [x, y]);
  }

  private dispatchKeyReleased(interpreter: Interpreter, code: number): void {
    this.pressedBits.pressed &= ~DisplayHost.gameBit(code);
    if (this.current !== 0) {
      if (interpreter.hasVirtual(this.current, "keyReleased", "(I)V")) {
      interpreter.invokeNested(this.current, "keyReleased", "(I)V", [code]);
    }
    }
  }

  /** 左软键的 Command 语义；没有 Command/监听器时返回 false，由调用方透传 -6。 */
  private handleLeftSoftCommand(interpreter: Interpreter): boolean {
    if (this.current === 0) return false;
    const commands = this.commands.get(this.current);
    const listener = this.listeners.get(this.current);
    if (!commands || commands.length === 0 || listener === undefined || listener === 0) {
      return false;
    }
    if (commands.length === 1) {
      this.invokeCommand(interpreter, commands[0]);
      return true;
    }
    this.menuOpen = !this.menuOpen;
    this.menuIndex = 0;
    this.repaintRequested = true;
    return true;
  }

  /** 右软键的 Command 语义：关闭菜单或触发 Exit Command；否则返回 false 透传 -7。 */
  private handleRightSoftExit(interpreter: Interpreter): boolean {
    if (this.menuOpen) {
      this.menuOpen = false;
      this.repaintRequested = true;
      return true;
    }
    const commands = this.current === 0 ? [] : (this.commands.get(this.current) ?? []);
    const exit = commands.find((command) => {
      const label = this.commandLabel(interpreter, command);
      return /^(exit|退出|关闭)$/i.test(label);
    });
    if (exit !== undefined) {
      this.invokeCommand(interpreter, exit);
      return true;
    }
    return false;
  }

  /**
   * 左软键：有 Command 时触发第一个命令/展开菜单；没有 Command 时把 -6
   * 兼容地透传给当前 Displayable（很多 Canvas 游戏用左软键当菜单键）。
   * 返回是否触发了 Command 菜单。
   */
  softKeyLeft(interpreter: Interpreter): boolean {
    if (this.current === 0) return false;
    if (this.handleLeftSoftCommand(interpreter)) return true;
    this.keyPressed(interpreter, -6);
    return false;
  }

  /**
   * 右软键：优先触发 Exit 命令；否则把 -7 透传给当前 Displayable。
   *
   * 真机上右软键是软键 2，Canvas/GameCanvas 会收到 keyPressed(-7)，由游戏
   * 自己决定暂停/返回/菜单；只有宿主销毁（`shutdown`）才结束 MIDlet，
   * 不能因为没找到 Exit Command 就静默退出。
   */
  softKeyRight(interpreter: Interpreter): void {
    if (this.handleRightSoftExit(interpreter)) return;
    if (this.current !== 0) this.keyPressed(interpreter, -7);
  }

  /**
   * MIDlet 调用 `notifyDestroyed()` 后的收尾：标记销毁、静音、通知宿主一次。
   *
   * 按 MIDP 语义，MIDlet 主动 `notifyDestroyed()` 表示它自己已完成清理，
   * 宿主不再调用 `destroyApp`；但音频属于宿主资源，必须由宿主停掉。
   */
  markSelfDestroyed(): void {
    this.stopAudio();
    this.closeNetwork();
    if (this.interpreter) clearMediaEvents(this.interpreter.runtime);
    this.destroyed = true;
    this.eventQueue.length = 0;
    this.serialQueue.length = 0;
    if (!this.destroyNotified) {
      this.destroyNotified = true;
      this.onDestroy?.();
    }
  }

  /**
   * 宿主主动关闭宿主会话：无条件调用 `destroyApp(true)`、停止音频并清空事件队列。
   *
   * 重置 / 切换 MIDlet / 退出应用都必须走这里，不能只是把引用置空——旧的
   * WebAudio 节点与 MIDI 定时器不会因为丢掉 JS 引用就停下来。方法幂等。
   */
  shutdown(interpreter?: Interpreter): void {
    const target = interpreter ?? this.interpreter;
    if (!this.destroyed && !this.destroyDispatched && target && this.midlet !== 0) {
      this.destroyDispatched = true;
      try {
        target.invokeNested(this.midlet, "destroyApp", "(Z)V", [1]);
      } catch (error) {
        // destroyApp 抛异常不该阻断退出流程，但要打出来。
        const message = error instanceof Error ? error.message : String(error);
        diagnostics.warn("midlet", "destroyApp 抛出异常", { message });
        console.warn(`[j2me] destroyApp 抛出异常：${message}`);
      }
    }
    this.stopAudio();
    this.closeNetwork();
    if (target) clearMediaEvents(target.runtime);
    this.destroyed = true;
    this.eventQueue.length = 0;
    this.serialQueue.length = 0;
    if (!this.destroyNotified) {
      this.destroyNotified = true;
      this.onDestroy?.();
    }
  }

  private stopAudio(): void {
    try {
      this.audio?.stop();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      diagnostics.warn("audio", "停止音频失败", { message });
    }
  }

  /**
   * 关闭宿主注入的网络后端（ADR-0048 会话清理）。
   *
   * 应用自毁与宿主销毁都会走到这里；后端实现负责取消未决授权、在途请求和
   * 会话级授权。关闭失败只记诊断，不能阻断退出流程。
   */
  private closeNetwork(): void {
    if (this.networkClosed) return;
    this.networkClosed = true;
    try {
      this.services?.network?.close?.();
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      diagnostics.warn("network", "关闭网络后端失败", { message });
    }
  }

  private drawTicker(interpreter: Interpreter): void {
    const ticker = interpreter.runtime.getField(this.current, "__ticker");
    if (ticker === 0) return;
    const text = this.fieldString(interpreter, ticker, "__text");
    if (text === "") return;
    const g = this.uiGraphics;
    g.setColor(0x333333);
    g.fillRect(0, 0, this.width, 10);
    g.setColor(0xffffff);
    g.drawString(text, 2, 2, Graphics.TOP | Graphics.LEFT);
  }

  private commandLabel(interpreter: Interpreter, command: number): string {
    const label = interpreter.runtime.getField(command, "__label");
    if (label === 0) return "";
    try {
      return interpreter.runtime.stringAt(label);
    } catch (error) {
      // 读不到标题/文案时返回空串，但把原因打出来，别让它静默。
      console.warn("[j2me] 读取字符串失败：", error);
      return "";
    }
  }

  private invokeCommand(interpreter: Interpreter, command: number): void {
    if (command === 0) return;
    const listener = this.listeners.get(this.current);
    if (listener === undefined || listener === 0) return;
    interpreter.invokeNested(
      listener,
      "commandAction",
      `(L${COMMAND};L${DISPLAYABLE};)V`,
      [command, this.current],
    );
  }

  /**
   * 关闭 Alert：存在应用自定义监听器时只回调 `commandAction`，由应用决定
   * 后续显示什么；默认监听器（无监听器）才自动切回 `returnDisplay`。
   */
  private dismissAlert(interpreter: Interpreter): void {
    const alert = this.current;
    const listener = this.listeners.get(alert) ?? 0;
    if (listener !== 0) {
      interpreter.invokeNested(
        listener,
        "commandAction",
        `(L${COMMAND};L${DISPLAYABLE};)V`,
        [this.alertDismissCommand, alert],
      );
      return;
    }
    const next = this.returnDisplay;
    this.returnDisplay = 0;
    this.current = next;
    this.repaintRequested = true;
    this.onRepaint?.();
  }

  /**
   * `Alert.setTimeout` 的自动关闭：事件线程每拍检查一次，到点后走与用户关闭
   * 相同的 `dismissAlert` 路径（默认监听器切回 `returnDisplay`；自定义监听器只收
   * `DISMISS_COMMAND`，由应用决定后续界面）。FOREVER (-2) 与已触发的 Alert 不重复触发。
   */
  private checkAlertTimeout(interpreter: Interpreter): boolean {
    const alert = this.current;
    if (alert === 0 || this.alertShownAt === undefined || this.alertTimeoutFiredFor === alert) {
      return false;
    }
    const runtime = interpreter.runtime;
    if (!runtime.isAssignable(runtime.classNameOf(alert), ALERT)) return false;
    const timeout = runtime.getField(alert, "__timeout");
    if (timeout <= 0) return false;
    if (runtime.now() < this.alertShownAt + timeout) return false;
    this.alertTimeoutFiredFor = alert;
    this.dismissAlert(interpreter);
    return true;
  }

  /** 在画面底部画软键栏；Command 多于一个时 F1 展开选择列表。 */
  private drawCommandArea(interpreter: Interpreter): void {
    if (this.current === 0) return;
    const commands = this.commands.get(this.current) ?? [];
    if (commands.length === 0) return;
    const g = this.uiGraphics;
    const fontHeight = Math.max(8, g.getFont().getHeight());
    const barHeight = Math.max(12, fontHeight + 4);
    const top = this.height - barHeight;
    const textPadding = Math.max(1, Math.floor((barHeight - fontHeight) / 2));
    g.setColor(0x222222);
    g.fillRect(0, top, this.width, barHeight);
    g.setColor(0xffffff);
    g.drawString(this.commandLabel(interpreter, commands[0]), 4, top + textPadding, Graphics.TOP | Graphics.LEFT);
    if (commands.length > 1) {
      const last = this.commandLabel(interpreter, commands[commands.length - 1]);
      if (last !== "") {
        g.drawString(last, this.width - 4, top + textPadding, Graphics.TOP | Graphics.RIGHT);
      }
    }
    if (!this.menuOpen) return;

    const itemHeight = Math.max(12, fontHeight + 2);
    const itemPadding = Math.max(1, Math.floor((itemHeight - fontHeight) / 2));
    const boxHeight = commands.length * itemHeight + 4;
    const boxWidth = Math.min(160, this.width - 8);
    const boxLeft = 4;
    const boxTop = Math.max(0, top - boxHeight);
    g.setColor(0xffffff);
    g.fillRect(boxLeft, boxTop, boxWidth, boxHeight);
    g.setColor(0x000000);
    g.drawRect(boxLeft, boxTop, boxWidth, boxHeight);
    for (let i = 0; i < commands.length; i += 1) {
      const itemTop = boxTop + 2 + i * itemHeight;
      if (i === this.menuIndex) {
        g.setColor(0x3366cc);
        g.fillRect(boxLeft + 1, itemTop, boxWidth - 2, itemHeight);
        g.setColor(0xffffff);
      } else {
        g.setColor(0x000000);
      }
      g.drawString(
        this.commandLabel(interpreter, commands[i]),
        boxLeft + 4,
        itemTop + itemPadding,
        Graphics.TOP | Graphics.LEFT,
      );
    }
  }

  private fieldString(interpreter: Interpreter, handle: number, field: string): string {
    const value = interpreter.runtime.getField(handle, field);
    return value === 0 ? "" : interpreter.runtime.stringAt(value);
  }

  private wrapText(text: string, width: number): string[] {
    const lines: string[] = [];
    const max = Math.max(1, Math.floor((width - 8) / 5));
    for (const paragraph of text.split("\n")) {
      if (paragraph.length === 0) {
        lines.push("");
        continue;
      }
      for (let i = 0; i < paragraph.length; i += max) {
        lines.push(paragraph.slice(i, i + max));
      }
    }
    return lines;
  }

  private drawHighLevel(interpreter: Interpreter, kind: string): void {
    const g = this.uiGraphics;
    g.clear(0xffffff);
    g.setColor(0x222222);
    g.fillRect(0, 0, this.width, 14);
    g.setColor(0xffffff);
    g.drawString(this.fieldString(interpreter, this.current, "__title"), 4, 3, Graphics.TOP | Graphics.LEFT);

    if (kind === TEXTBOX) {
      g.setColor(0x000000);
      const text = this.fieldString(interpreter, this.current, "__text");
      const lines = this.wrapText(text, this.width);
      let y = 22;
      for (const line of lines) {
        g.drawString(line, 4, y, Graphics.TOP | Graphics.LEFT);
        y += 10;
      }
      const last = lines[lines.length - 1] ?? "";
      g.drawString("_", 4 + last.length * 5, y - 10, Graphics.TOP | Graphics.LEFT);
      g.setColor(0x666666);
      g.drawString(
        `${[...text].length}/${interpreter.runtime.getField(this.current, "__maxSize")}`,
        this.width - 4,
        this.height - 12,
        Graphics.TOP | Graphics.RIGHT,
      );
      return;
    }

    if (kind === ALERT) {
      g.setColor(0x000000);
      const lines = this.wrapText(this.fieldString(interpreter, this.current, "__text"), this.width);
      let y = Math.floor(this.height / 2) - lines.length * 5;
      for (const line of lines) {
        g.drawString(line, Math.floor(this.width / 2), y, Graphics.TOP | Graphics.HCENTER);
        y += 10;
      }
      g.setColor(0x666666);
      g.drawString("按 FIRE 关闭", this.width / 2, this.height - 16, Graphics.TOP | Graphics.HCENTER);
      return;
    }

    if (kind === FORM) {
      const state = interpreter.runtime.hostAt<{ items: number[]; scroll: number; focus: number }>(
        this.current,
      );
      let y = 18 - state.scroll;
      for (let index = 0; index < state.items.length; index += 1) {
        const item = state.items[index];
        const itemKind = interpreter.runtime.classNameOf(item);
        if (itemKind === STRING_ITEM) {
          const label = this.fieldString(interpreter, item, "__label");
          if (label !== "") {
            g.setColor(0x666666);
            g.drawString(label, 4, y, Graphics.TOP | Graphics.LEFT);
            y += 10;
          }
          g.setColor(0x000000);
          for (const line of this.wrapText(this.fieldString(interpreter, item, "__text"), this.width)) {
            g.drawString(line, 4, y, Graphics.TOP | Graphics.LEFT);
            y += 10;
          }
          y += 2;
        } else if (itemKind === IMAGE_ITEM) {
          const image = interpreter.runtime.getField(item, "__image");
          if (image !== 0) {
            const picture = interpreter.runtime.hostAt<Image>(image);
            if (y + picture.height > 14) g.drawImage(picture, Math.floor((this.width - picture.width) / 2), y);
            y += picture.height + 2;
          } else {
            g.setColor(0x666666);
            g.drawString(
              this.fieldString(interpreter, item, "__alt"),
              Math.floor(this.width / 2),
              y,
              Graphics.TOP | Graphics.HCENTER,
            );
            y += 10;
          }
        } else if (itemKind === TEXT_FIELD) {
          const label = this.fieldString(interpreter, item, "__label");
          if (label !== "") {
            g.setColor(0x666666);
            g.drawString(label, 4, y, Graphics.TOP | Graphics.LEFT);
            y += 10;
          }
          const constraints = interpreter.runtime.getField(item, "__constraints");
          const raw = this.fieldString(interpreter, item, "__text");
          const text = (constraints & 0x10000) !== 0 ? "•".repeat([...raw].length) : raw;
          g.setColor(index === state.focus ? 0xdde8ff : 0xeeeeee);
          g.fillRect(0, y - 1, this.width, 12);
          g.setColor(0x000000);
          g.drawString(text, 4, y, Graphics.TOP | Graphics.LEFT);
          if (index === state.focus) {
            g.drawRect(0, y - 1, this.width - 1, 12);
            g.drawString("_", 4 + [...text].length * 5, y, Graphics.TOP | Graphics.LEFT);
          }
          y += 14;
        } else if (itemKind === CHOICE_GROUP) {
          const label = this.fieldString(interpreter, item, "__label");
          if (label !== "") {
            g.setColor(0x666666);
            g.drawString(label, 4, y, Graphics.TOP | Graphics.LEFT);
            y += 10;
          }
          const choice = interpreter.runtime.hostAt<{ items: string[]; selected: number; flags: boolean[] }>(
            item,
          );
          const type = interpreter.runtime.getField(item, "__type");
          for (let i = 0; i < choice.items.length; i += 1) {
            const chosen = type === 2 ? choice.flags[i] : i === choice.selected;
            g.setColor(0x000000);
            g.drawString(type === 1 ? (chosen ? "(*)" : "( )") : chosen ? "[x]" : "[ ]", 6, y, Graphics.TOP | Graphics.LEFT);
            g.drawString(choice.items[i], 30, y, Graphics.TOP | Graphics.LEFT);
            y += 11;
          }
          y += 2;
        } else if (itemKind === DATE_FIELD) {
          const label = this.fieldString(interpreter, item, "__label");
          if (label !== "") {
            g.setColor(0x666666);
            g.drawString(label, 4, y, Graphics.TOP | Graphics.LEFT);
            y += 10;
          }
          const mode = interpreter.runtime.getField(item, "__mode");
          const dateHandle = interpreter.runtime.getField(item, "__date");
          let text = "--";
          if (dateHandle !== 0) {
            const millis =
              interpreter.runtime.getField(dateHandle, "__hi") * 4294967296 +
              (interpreter.runtime.getField(dateHandle, "__lo") >>> 0);
            const date = new Date(millis);
            const day = date.toISOString().slice(0, 10);
            const time = date.toISOString().slice(11, 16);
            text = mode === 1 ? day : mode === 2 ? time : `${day} ${time}`;
          }
          g.setColor(0x000000);
          g.drawString(text, 4, y, Graphics.TOP | Graphics.LEFT);
          y += 12;
        } else if (itemKind === GAUGE) {
          const label = this.fieldString(interpreter, item, "__label");
          if (label !== "") {
            g.setColor(0x666666);
            g.drawString(label, 4, y, Graphics.TOP | Graphics.LEFT);
            y += 10;
          }
          const max = Math.max(1, interpreter.runtime.getField(item, "__maxValue"));
          const value = interpreter.runtime.getField(item, "__value");
          const barWidth = this.width - 8;
          g.setColor(0xcccccc);
          g.fillRect(4, y, barWidth, 8);
          g.setColor(0x3366cc);
          g.fillRect(4, y, Math.floor((barWidth * value) / max), 8);
          y += 12;
        } else if (itemKind === SPACER) {
          y += interpreter.runtime.getField(item, "__minHeight");
        } else {
          g.setColor(0x000000);
          g.drawString(this.fieldString(interpreter, item, "__label"), 4, y, Graphics.TOP | Graphics.LEFT);
          y += 12;
        }
        if (y > this.height) break;
      }
      return;
    }

    // List
    const state = interpreter.runtime.hostAt<ListState>(this.current);
    const type = interpreter.runtime.getField(this.current, "__type");
    const rowHeight = 14;
    const rows = Math.max(1, Math.floor((this.height - 20) / rowHeight));
    const first = Math.max(0, Math.min(state.selected - rows + 1, Math.max(0, state.items.length - rows)));
    g.setColor(0x000000);
    for (let i = first; i < Math.min(state.items.length, first + rows); i += 1) {
      const top = 18 + (i - first) * rowHeight;
      const highlighted = type === 2 ? (state.flags[i] ?? false) : i === state.selected;
      if (highlighted) {
        g.setColor(0x3366cc);
        g.fillRect(0, top - 1, this.width, rowHeight);
        g.setColor(0xffffff);
      } else {
        g.setColor(0x000000);
      }
      if (type === 2) {
        g.drawString(state.flags[i] ? "[x]" : "[ ]", 4, top + 3, Graphics.TOP | Graphics.LEFT);
        g.drawString(state.items[i], 22, top + 3, Graphics.TOP | Graphics.LEFT);
      } else {
        g.drawString(state.items[i], 4, top + 3, Graphics.TOP | Graphics.LEFT);
      }
    }
  }

  private editFormField(
    interpreter: Interpreter,
    state: { items: number[]; focus: number },
    code: number,
  ): void {
    const runtime = interpreter.runtime;
    const handle = state.focus >= 0 ? state.items[state.focus] : 0;
    if (handle === 0) return;
    if (runtime.classNameOf(handle) === CHOICE_GROUP) {
      const stateChoice = runtime.hostAt<{ items: string[]; selected: number; flags: boolean[] }>(handle);
      const type = runtime.getField(handle, "__type");
      if (code === -5 || code === 10 || code === 13) {
        if (type === 2) stateChoice.flags[stateChoice.selected] = !stateChoice.flags[stateChoice.selected];
        else stateChoice.flags = stateChoice.items.map((_, index) => index === stateChoice.selected);
        this.repaintRequested = true;
        this.notifyItemStateChanged(interpreter, handle);
      } else if (code === -1 || code === -2) {
        stateChoice.selected = Math.max(
          0,
          Math.min(stateChoice.selected + (code === -1 ? -1 : 1), stateChoice.items.length - 1),
        );
        this.repaintRequested = true;
      }
      return;
    }
    if (runtime.classNameOf(handle) !== TEXT_FIELD) return;
    if ((runtime.getField(handle, "__constraints") & 0x20000) !== 0) return;
    const text = this.fieldString(interpreter, handle, "__text");
    const max = runtime.getField(handle, "__maxSize");
    let next = text;
    if (code === 8 || code === 127) {
      next = [...text].slice(0, -1).join("");
    } else if (code >= 32 && code <= 0xffff && [...text].length < max) {
      next = text + String.fromCharCode(code);
    } else {
      return;
    }
    runtime.setField(handle, "__text", runtime.allocateString(next));
    this.repaintRequested = true;
    this.notifyItemStateChanged(interpreter, handle);
  }

  /** 通知 Form 的 ItemStateListener：只有交互式编辑真正改变值时调用。 */
  private notifyItemStateChanged(interpreter: Interpreter, item: number): void {
    if (this.current === 0) return;
    const listener = interpreter.runtime.getField(this.current, "__itemListener");
    if (listener === 0) return;
    const descriptor = "(Ljavax/microedition/lcdui/Item;)V";
    if (!interpreter.hasVirtual(listener, "itemStateChanged", descriptor)) return;
    interpreter.invokeNested(listener, "itemStateChanged", descriptor, [item]);
  }

  private editTextBox(interpreter: Interpreter, code: number): void {
    const runtime = interpreter.runtime;
    const handle = this.current;
    const text = this.fieldString(interpreter, handle, "__text");
    const max = runtime.getField(handle, "__maxSize");
    let next = text;
    if (code === 8 || code === 127) {
      next = [...text].slice(0, -1).join("");
    } else if (code >= 32 && code <= 0xffff) {
      if ([...text].length < max) next = text + String.fromCharCode(code);
    } else {
      return;
    }
    runtime.setField(handle, "__text", runtime.allocateString(next));
    this.repaintRequested = true;
  }

  private navigateList(interpreter: Interpreter, code: number): void {
    const state = interpreter.runtime.hostAt<ListState>(this.current);
    const type = interpreter.runtime.getField(this.current, "__type");
    if (code === -1) state.selected = Math.max(0, state.selected - 1);
    else if (code === -2) state.selected = Math.min(state.items.length - 1, state.selected + 1);
    else if (code === -5 && type === 2) {
      // MULTIPLE 列表的确认键切换当前项选中状态。
      state.flags[state.selected] = !state.flags[state.selected];
    } else if (code === -5 && (type === 1 || type === 3)) {
      let command = interpreter.runtime.getField(this.current, "__selectCommand");
      if (command === 0) {
        command = interpreter.runtime.getStatic(
          interpreter.runtime.staticKey(LIST, "SELECT_COMMAND", `L${COMMAND};`),
        );
      }
      if (command !== 0) this.invokeCommand(interpreter, command);
      return;
    } else if (code === -5 || code === -6 || code === -7) {
      const commands = this.commands.get(this.current) ?? [];
      const command = code === -6 ? commands[0] : commands[commands.length - 1];
      if (command !== undefined) this.invokeCommand(interpreter, command);
      return;
    } else return;
    this.repaintRequested = true;
  }

  /**
   * 按 MIDP Command 优先级排序：priority 数值越小越靠前；相同优先级保持加入顺序。
   * 菜单、首尾软键与 `List` 的选择都依赖这个顺序，不能只按 addCommand 调用顺序。
   */
  addCommand(displayable: number, command: number, priority = 0): void {
    const list = this.commands.get(displayable) ?? [];
    if (list.includes(command)) return;
    this.commandPriorities.set(command, priority);
    let index = list.length;
    while (index > 0) {
      const previous = this.commandPriorities.get(list[index - 1]!) ?? 0;
      if (previous <= priority) break;
      index -= 1;
    }
    list.splice(index, 0, command);
    this.commands.set(displayable, list);
  }

  removeCommand(displayable: number, command: number): void {
    const list = this.commands.get(displayable);
    if (!list) return;
    const index = list.indexOf(command);
    if (index >= 0) list.splice(index, 1);
  }

  setCommandListener(displayable: number, listener: number): void {
    this.listeners.set(displayable, listener);
  }
}

const CLDC_REQUIRED_CLASSES = [
  "java/lang/Object",
  "java/lang/String",
  "java/lang/Throwable",
  "java/io/InputStream",
] as const;

/** 依赖链约束：MIDP 是 CLDC 之上的 profile，安装前必须先装好 CLDC 类库。 */
function assertCldcInstalled(runtime: Runtime): void {
  const missing = CLDC_REQUIRED_CLASSES.filter((name) => runtime.getClass(name) === undefined);
  if (missing.length > 0) {
    throw new Error(
      `无法安装 MIDP：CLDC 类库尚未安装（缺少 ${missing.join("、")}）。` +
        "请先通过 @gausszhou/j2me-cldc 的 createRuntime() 创建 Runtime，再调用 installLcdui()。",
    );
  }
}

/** 把 LCDUI 类与原生方法装进 `runtime`；同一个 runtime 重复调用是幂等的。 */
export function installLcdui(runtime: Runtime, host: DisplayHost): void {
  assertCldcInstalled(runtime);
  defineIfMissing(
    runtime,
    classDef(MIDLET, "java/lang/Object", [
      nativeMethod("<init>", "()V"),
      abstractMethod("startApp", "()V"),
      abstractMethod("pauseApp", "()V"),
      abstractMethod("destroyApp", "(Z)V"),
      nativeMethod("notifyDestroyed", "()V"),
      nativeMethod("getAppProperty", "(Ljava/lang/String;)Ljava/lang/String;"),
      nativeMethod("notifyPaused", "()V"),
      nativeMethod("resumeRequest", "()V"),
      nativeMethod("platformRequest", "(Ljava/lang/String;)Z"),
      nativeMethod("checkPermission", "(Ljava/lang/String;)I"),
    ]),
  );

  defineIfMissing(
    runtime,
    classDef(ITEM_STATE_LISTENER, "java/lang/Object", [
      abstractMethod("itemStateChanged", `(L${ITEM};)V`),
    ], PUBLIC | 0x0200 | 0x0400),
  );

  defineIfMissing(
    runtime,
    classDef(ITEM_COMMAND_LISTENER, "java/lang/Object", [
      abstractMethod("commandAction", `(L${COMMAND};L${ITEM};)V`),
    ], PUBLIC | 0x0200 | 0x0400),
  );

  // CustomItem 是抽象类：子类实现 getMinContentWidth/Height、paint、keyPressed 等。
  defineIfMissing(
    runtime,
    classDef(CUSTOM_ITEM, ITEM, [
      nativeMethod("<init>", "(Ljava/lang/String;)V"),
      abstractMethod("getMinContentWidth", "()I"),
      abstractMethod("getMinContentHeight", "()I"),
      abstractMethod("getPrefContentWidth", "(I)I"),
      abstractMethod("getPrefContentHeight", "(I)I"),
      abstractMethod("paint", `(L${GRAPHICS};II)V`),
      nativeMethod("sizeChanged", "(II)V", false, PROTECTED),
      nativeMethod("repaint", "()V", false, PROTECTED),
      nativeMethod("invalidate", "()V", false, PROTECTED),
    ], PUBLIC | 0x0400, [
      constantField("TRAVERSE_HORIZONTAL", "I", PROTECTED | STATIC | 0x0010),
      constantField("TRAVERSE_VERTICAL", "I", PROTECTED | STATIC | 0x0010),
      constantField("KEY_PRESS", "I", PROTECTED | STATIC | 0x0010),
      constantField("KEY_RELEASE", "I", PROTECTED | STATIC | 0x0010),
      constantField("KEY_REPEAT", "I", PROTECTED | STATIC | 0x0010),
      constantField("POINTER_PRESS", "I", PROTECTED | STATIC | 0x0010),
      constantField("POINTER_RELEASE", "I", PROTECTED | STATIC | 0x0010),
      constantField("POINTER_DRAG", "I", PROTECTED | STATIC | 0x0010),
      constantField("NONE", "I", PROTECTED | STATIC | 0x0010),
    ]),
  );

  defineIfMissing(
    runtime,
    classDef(MIDLET_STATE_CHANGE, "java/lang/Exception", [
      nativeMethod("<init>", "()V"),
      nativeMethod("<init>", "(Ljava/lang/String;)V"),
    ]),
  );

  defineIfMissing(
    runtime,
    classDef(DISPLAYABLE, "java/lang/Object", [
      nativeMethod("<init>", "()V"),
      nativeMethod("<init>", "(Ljava/lang/String;)V", false, PROTECTED),
      nativeMethod("getWidth", "()I"),
      nativeMethod("getHeight", "()I"),
      nativeMethod("setTitle", "(Ljava/lang/String;)V"),
      nativeMethod("setTicker", `(L${TICKER};)V`),
      nativeMethod("getTicker", `()L${TICKER};`),
      nativeMethod("showNotify", "()V", false, PROTECTED),
      nativeMethod("hideNotify", "()V", false, PROTECTED),
      nativeMethod("getTitle", "()Ljava/lang/String;"),
      nativeMethod("isShown", "()Z"),
      nativeMethod("addCommand", `(L${COMMAND};)V`),
      nativeMethod("removeCommand", `(L${COMMAND};)V`),
      nativeMethod("setCommandListener", `(L${COMMAND_LISTENER};)V`),
      nativeMethod("sizeChanged", "(II)V", false, PROTECTED),
    ]),
  );

  defineIfMissing(
    runtime,
    classDef(SCREEN, DISPLAYABLE, [
      nativeMethod("<init>", "(Ljava/lang/String;)V", false, PROTECTED),
    ], PUBLIC | ABSTRACT),
  );

  const canvasClass = classDef(CANVAS, DISPLAYABLE, [
    nativeMethod("<init>", "()V"),
    abstractMethod("paint", `(L${GRAPHICS};)V`),
    nativeMethod("repaint", "()V"),
    nativeMethod("repaint", "(IIII)V"),
    nativeMethod("serviceRepaints", "()V"),
    nativeMethod("keyPressed", "(I)V", false, PROTECTED),
    nativeMethod("keyReleased", "(I)V", false, PROTECTED),
    nativeMethod("keyRepeated", "(I)V", false, PROTECTED),
    nativeMethod("pointerPressed", "(II)V", false, PROTECTED),
    nativeMethod("pointerReleased", "(II)V", false, PROTECTED),
    nativeMethod("pointerDragged", "(II)V", false, PROTECTED),
    nativeMethod("hasPointerEvents", "()Z", false, PROTECTED),
    nativeMethod("hasPointerMotionEvents", "()Z", false, PROTECTED),
    nativeMethod("isDoubleBuffered", "()Z", false, PROTECTED),
    nativeMethod("getWidth", "()I"),
    nativeMethod("getHeight", "()I"),
    // MIDP 2.0 把这三个键映射方法声明为 static；旧实现按实例方法注册，
    // 按规范编译的 invokestatic 调用会被解释器拒绝。
    nativeMethod("getGameAction", "(I)I", true),
    nativeMethod("getKeyCode", "(I)I", true),
    nativeMethod("getKeyName", "(I)Ljava/lang/String;", true),
    nativeMethod("setFullScreenMode", "(Z)V"),
    nativeMethod("hasRepeatEvents", "()Z"),
  ], PUBLIC, CANVAS_CONSTANTS.map(([name]) => constantField(name)));
  defineIfMissing(runtime, canvasClass);
  installGame(runtime, canvasClass, host.pressedBits, host);
  installVendor(runtime, host.audio, host.device);
  installIo(
    runtime,
    host.fileStorage,
    host.fileStorageName,
    host.services?.messaging,
    host.services?.network,
  );
  installPim(runtime);
  if (host.pimStorage) attachPimStorage(runtime, host.pimStorage, host.pimStorageName);
  installBluetooth(runtime, host.services?.bluetooth);
  installSensor(runtime, host.services?.sensor);
  installLegacyVendor(runtime, host.audio, host.device);
  installM3g(runtime, host.m3gBackend);
  installM3d(runtime, host.m3dBackend);

  for (const [name, value] of CANVAS_CONSTANTS) {
    runtime.setStatic(runtime.staticKey(CANVAS, name, "I"), value);
  }
  for (const [name, value] of [
    ["FOREVER", -2],
    ["TYPE_INFO", 1],
    ["TYPE_WARNING", 2],
    ["TYPE_ERROR", 3],
    ["TYPE_ALARM", 4],
    ["TYPE_CONFIRMATION", 5],
  ] as const) {
    runtime.setStatic(runtime.staticKey(ALERT, name, "I"), value);
  }
  const setIntConstants = (className: string, values: readonly (readonly [string, number])[]): void => {
    for (const [name, value] of values) {
      runtime.setStatic(runtime.staticKey(className, name, "I"), value);
    }
  };
  const CHOICE_CONSTANTS: readonly (readonly [string, number])[] = [
    ["EXCLUSIVE", 1], ["MULTIPLE", 2], ["IMPLICIT", 3], ["POPUP", 4],
    ["TEXT_WRAP_DEFAULT", 0], ["TEXT_WRAP_ON", 1], ["TEXT_WRAP_OFF", 2],
  ];
  setIntConstants(CHOICE, CHOICE_CONSTANTS);
  setIntConstants(LIST, CHOICE_CONSTANTS);
  setIntConstants(CHOICE_GROUP, CHOICE_CONSTANTS);
  setIntConstants(COMMAND, [
    ["SCREEN", 1], ["BACK", 2], ["CANCEL", 3], ["OK", 4],
    ["HELP", 5], ["STOP", 6], ["EXIT", 7], ["ITEM", 8],
  ]);
  setIntConstants(ITEM, [
    ["LAYOUT_DEFAULT", 0], ["LAYOUT_LEFT", 1], ["LAYOUT_RIGHT", 2], ["LAYOUT_CENTER", 3],
    ["LAYOUT_TOP", 16], ["LAYOUT_BOTTOM", 32], ["LAYOUT_VCENTER", 48],
    ["LAYOUT_NEWLINE_BEFORE", 256], ["LAYOUT_NEWLINE_AFTER", 512],
    ["LAYOUT_SHRINK", 1024], ["LAYOUT_EXPAND", 2048],
    ["LAYOUT_VSHRINK", 4096], ["LAYOUT_VEXPAND", 8192], ["LAYOUT_2", 16384],
    ["PLAIN", 0], ["HYPERLINK", 1], ["BUTTON", 2],
  ]);
  setIntConstants(IMAGE_ITEM, [
    ["LAYOUT_DEFAULT", 0], ["LAYOUT_LEFT", 1], ["LAYOUT_RIGHT", 2], ["LAYOUT_CENTER", 3],
    ["LAYOUT_NEWLINE_BEFORE", 256], ["LAYOUT_NEWLINE_AFTER", 512],
  ]);
  setIntConstants(STRING_ITEM, [["PLAIN", 0], ["HYPERLINK", 1], ["BUTTON", 2]]);
  setIntConstants(DATE_FIELD, [["DATE", 1], ["TIME", 2], ["DATE_TIME", 3]]);
  setIntConstants(GAUGE, [
    ["INDEFINITE", -1], ["CONTINUOUS_IDLE", 0], ["INCREMENTAL_IDLE", 1],
    ["CONTINUOUS_RUNNING", 2], ["INCREMENTAL_UPDATING", 3],
  ]);
  setIntConstants(CUSTOM_ITEM, [
    ["TRAVERSE_HORIZONTAL", 1], ["TRAVERSE_VERTICAL", 2],
    ["KEY_PRESS", 4], ["KEY_RELEASE", 8], ["KEY_REPEAT", 16],
    ["POINTER_PRESS", 32], ["POINTER_RELEASE", 64], ["POINTER_DRAG", 128], ["NONE", 0],
  ]);
  setIntConstants(DISPLAY, [
    ["LIST_ELEMENT", 1], ["CHOICE_GROUP_ELEMENT", 2], ["ALERT", 3],
    ["COLOR_BACKGROUND", 0], ["COLOR_FOREGROUND", 1],
    ["COLOR_HIGHLIGHTED_BACKGROUND", 2], ["COLOR_HIGHLIGHTED_FOREGROUND", 3],
    ["COLOR_BORDER", 4], ["COLOR_HIGHLIGHTED_BORDER", 5],
  ]);
  setIntConstants(GRAPHICS, [
    ["HCENTER", 1], ["VCENTER", 2], ["LEFT", 4], ["RIGHT", 8],
    ["TOP", 16], ["BOTTOM", 32], ["BASELINE", 64], ["SOLID", 0], ["DOTTED", 1],
  ]);
  setIntConstants(FONT, [
    ["FACE_SYSTEM", 0], ["FACE_MONOSPACE", 32], ["FACE_PROPORTIONAL", 64],
    ["STYLE_PLAIN", 0], ["STYLE_BOLD", 1], ["STYLE_ITALIC", 2], ["STYLE_UNDERLINED", 4],
    ["SIZE_SMALL", 8], ["SIZE_MEDIUM", 0], ["SIZE_LARGE", 16],
    ["FONT_STATIC_TEXT", 0], ["FONT_INPUT_TEXT", 1],
  ]);
  setIntConstants(TEXT_FIELD, [
    ["ANY", 0], ["EMAILADDR", 1], ["NUMERIC", 2], ["PHONENUMBER", 3],
    ["URL", 4], ["DECIMAL", 5], ["PASSWORD", 0x10000], ["UNEDITABLE", 0x20000],
    ["SENSITIVE", 0x40000], ["NON_PREDICTIVE", 0x80000],
    ["INITIAL_CAPS_WORD", 0x100000], ["INITIAL_CAPS_SENTENCE", 0x200000],
    ["CONSTRAINT_MASK", 0xffff],
  ]);

  defineIfMissing(
    runtime,
    classDef(CHOICE, "java/lang/Object", [
      abstractMethod("size", "()I"),
      abstractMethod("getString", "(I)Ljava/lang/String;"),
      abstractMethod("getImage", "(I)Ljavax/microedition/lcdui/Image;"),
      abstractMethod("append", "(Ljava/lang/String;Ljavax/microedition/lcdui/Image;)I"),
      abstractMethod("insert", "(ILjava/lang/String;Ljavax/microedition/lcdui/Image;)V"),
      abstractMethod("delete", "(I)V"),
      abstractMethod("deleteAll", "()V"),
      abstractMethod("set", "(ILjava/lang/String;Ljavax/microedition/lcdui/Image;)V"),
      abstractMethod("isSelected", "(I)Z"),
      abstractMethod("getSelectedIndex", "()I"),
      abstractMethod("getSelectedFlags", "([Z)I"),
      abstractMethod("setSelectedIndex", "(IZ)V"),
      abstractMethod("setSelectedFlags", "([Z)V"),
      abstractMethod("setFitPolicy", "(I)V"),
      abstractMethod("getFitPolicy", "()I"),
      abstractMethod("setFont", "(ILjavax/microedition/lcdui/Font;)V"),
      abstractMethod("getFont", "(I)Ljavax/microedition/lcdui/Font;"),
    ], PUBLIC | 0x0200 | 0x0400, [
      constantField("EXCLUSIVE"), constantField("MULTIPLE"), constantField("IMPLICIT"), constantField("POPUP"),
      constantField("TEXT_WRAP_DEFAULT"), constantField("TEXT_WRAP_ON"), constantField("TEXT_WRAP_OFF"),
    ]),
  );

  defineIfMissing(
    runtime,
    classDef(TICKER, "java/lang/Object", [
      nativeMethod("<init>", "(Ljava/lang/String;)V"),
      nativeMethod("getString", "()Ljava/lang/String;"),
      nativeMethod("setString", "(Ljava/lang/String;)V"),
    ]),
  );

  defineIfMissing(
    runtime,
    classDef(TEXTBOX, SCREEN, [
      nativeMethod("<init>", "(Ljava/lang/String;Ljava/lang/String;II)V"),
      nativeMethod("getString", "()Ljava/lang/String;"),
      nativeMethod("setString", "(Ljava/lang/String;)V"),
      nativeMethod("getCaretPosition", "()I"),
      nativeMethod("setConstraints", "(I)V"),
      nativeMethod("getConstraints", "()I"),
      nativeMethod("setMaxSize", "(I)I"),
      nativeMethod("getMaxSize", "()I"),
      nativeMethod("size", "()I"),
      nativeMethod("setChars", "(Ljava/lang/String;II)V"),
      nativeMethod("setChars", "([CII)V"),
      nativeMethod("getChars", "([C)I"),
      nativeMethod("getChars", "([CII)I"),
      nativeMethod("insert", "(Ljava/lang/String;I)V"),
      nativeMethod("insert", "([CIII)V"),
      nativeMethod("delete", "(II)V"),
      nativeMethod("setInitialInputMode", "(Ljava/lang/String;)V"),
    ]),
  );

  defineIfMissing(
    runtime,
    classDef(
      ALERT_TYPE,
      "java/lang/Object",
      [
        nativeMethod("getType", "()I"),
        nativeMethod("playSound", `(L${DISPLAY};)Z`),
      ],
      PUBLIC,
      ["INFO", "WARNING", "ERROR", "ALARM", "CONFIRMATION"].map((name) => ({
        access: PUBLIC | 0x0008 | 0x0010, // PUBLIC | STATIC | FINAL
        name,
        descriptor: `L${ALERT_TYPE};`,
        attributes: [],
      })),
    ),
  );

  defineIfMissing(
    runtime,
    classDef(ALERT, SCREEN, [
      nativeMethod("<init>", "(Ljava/lang/String;)V"),
      nativeMethod("<init>", "(Ljava/lang/String;Ljava/lang/String;Ljavax/microedition/lcdui/Image;I)V"),
      nativeMethod(
        "<init>",
        `(Ljava/lang/String;Ljava/lang/String;L${IMAGE};L${ALERT_TYPE};)V`,
      ),
      nativeMethod("getString", "()Ljava/lang/String;"),
      nativeMethod("setString", "(Ljava/lang/String;)V"),
      nativeMethod("getTimeout", "()I"),
      nativeMethod("setTimeout", "(I)V"),
      nativeMethod("getType", `()L${ALERT_TYPE};`),
      nativeMethod("setType", `(L${ALERT_TYPE};)V`),
      nativeMethod("getImage", "()Ljavax/microedition/lcdui/Image;"),
      nativeMethod("setImage", "(Ljavax/microedition/lcdui/Image;)V"),
      nativeMethod("getIndicator", "()Ljavax/microedition/lcdui/Gauge;"),
      nativeMethod("setIndicator", "(Ljavax/microedition/lcdui/Gauge;)V"),
      nativeMethod("getDefaultTimeout", "()I", true),
      nativeMethod("setCurrent", "(Ljavax/microedition/lcdui/Alert;Ljavax/microedition/lcdui/Alert;)V", true),
      nativeMethod("playSound", "(Ljavax/microedition/lcdui/AlertType;)V"),
    ], PUBLIC, [
      constantField("FOREVER"),
      constantField("TYPE_INFO"),
      constantField("TYPE_WARNING"),
      constantField("TYPE_ERROR"),
      constantField("TYPE_ALARM"),
      constantField("TYPE_CONFIRMATION"),
      {
        access: PUBLIC | 0x0008 | 0x0010,
        name: "DISMISS_COMMAND",
        descriptor: `L${COMMAND};`,
        attributes: [],
      },
    ]),
  );

  defineIfMissing(
    runtime,
    classDef(LIST, SCREEN, [
      nativeMethod("<init>", "(Ljava/lang/String;I)V"),
      nativeMethod("<init>", "(Ljava/lang/String;I[Ljava/lang/String;[Ljavax/microedition/lcdui/Image;)V"),
      nativeMethod("append", "(Ljava/lang/String;Ljavax/microedition/lcdui/Image;)I"),
      nativeMethod("append", "(Ljava/lang/String;)I"),
      nativeMethod("insert", "(ILjava/lang/String;Ljavax/microedition/lcdui/Image;)V"),
      nativeMethod("delete", "(I)V"),
      nativeMethod("deleteAll", "()V"),
      nativeMethod("size", "()I"),
      nativeMethod("getString", "(I)Ljava/lang/String;"),
      nativeMethod("setString", "(ILjava/lang/String;)V"),
      nativeMethod("getSelectedIndex", "()I"),
      nativeMethod("setSelectedIndex", "(I)V"),
      nativeMethod("setSelectedIndex", "(IZ)V"),
      nativeMethod("set", "(ILjava/lang/String;Ljavax/microedition/lcdui/Image;)V"),
      nativeMethod("isSelected", "(I)Z"),
      nativeMethod("getImage", "(I)Ljavax/microedition/lcdui/Image;"),
      nativeMethod("getFitPolicy", "()I"),
      nativeMethod("setFitPolicy", "(I)V"),
      nativeMethod("getFont", "(I)Ljavax/microedition/lcdui/Font;"),
      nativeMethod("setFont", "(ILjavax/microedition/lcdui/Font;)V"),
      nativeMethod("setSelectCommand", "(Ljavax/microedition/lcdui/Command;)V"),
      nativeMethod("getSelectedFlags", "([Z)I"),
      nativeMethod("setSelectedFlags", "([Z)V"),
      nativeMethod("getType", "()I"),
      nativeMethod("removeCommand", "(Ljavax/microedition/lcdui/Command;)V"),
    ], PUBLIC, [
      constantField("EXCLUSIVE"),
      constantField("MULTIPLE"),
      constantField("IMPLICIT"),
      constantField("TEXT_WRAP_DEFAULT"),
      constantField("TEXT_WRAP_ON"),
      constantField("TEXT_WRAP_OFF"),
      constantField("SELECT_COMMAND", "Ljavax/microedition/lcdui/Command;"),
    ], [CHOICE]),
  );

  defineIfMissing(
    runtime,
    classDef(ITEM, "java/lang/Object", [
      nativeMethod("<init>", "()V"),
      nativeMethod("<init>", "(Ljava/lang/String;)V", false, PROTECTED),
      nativeMethod("getLabel", "()Ljava/lang/String;"),
      nativeMethod("setLabel", "(Ljava/lang/String;)V"),
      nativeMethod("getLayout", "()I"),
      nativeMethod("setLayout", "(I)V"),
      nativeMethod("setItemCommandListener", `(L${ITEM_COMMAND_LISTENER};)V`),
      nativeMethod("addCommand", `(L${COMMAND};)V`),
      nativeMethod("removeCommand", `(L${COMMAND};)V`),
      nativeMethod("notifyStateChanged", "()V", false, PROTECTED),
      nativeMethod("setPreferredSize", "(II)V"),
      nativeMethod("getPreferredWidth", "()I"),
      nativeMethod("getPreferredHeight", "()I"),
      nativeMethod("getMinimumWidth", "()I"),
      nativeMethod("getMinimumHeight", "()I"),
      nativeMethod("setDefaultCommand", `(L${COMMAND};)V`),
    ], PUBLIC | 0x0400, [
      constantField("LAYOUT_DEFAULT"), constantField("LAYOUT_LEFT"), constantField("LAYOUT_RIGHT"),
      constantField("LAYOUT_CENTER"), constantField("LAYOUT_TOP"), constantField("LAYOUT_BOTTOM"),
      constantField("LAYOUT_VCENTER"), constantField("LAYOUT_NEWLINE_BEFORE"),
      constantField("LAYOUT_NEWLINE_AFTER"), constantField("LAYOUT_SHRINK"),
      constantField("LAYOUT_EXPAND"), constantField("LAYOUT_VSHRINK"),
      constantField("LAYOUT_VEXPAND"), constantField("LAYOUT_2"),
      constantField("PLAIN"), constantField("HYPERLINK"), constantField("BUTTON"),
    ]),
  );

  defineIfMissing(
    runtime,
    classDef(STRING_ITEM, ITEM, [
      nativeMethod("<init>", "(Ljava/lang/String;Ljava/lang/String;)V"),
      nativeMethod("<init>", "(Ljava/lang/String;Ljava/lang/String;I)V"),
      nativeMethod("getText", "()Ljava/lang/String;"),
      nativeMethod("setText", "(Ljava/lang/String;)V"),
      nativeMethod("getAppearanceMode", "()I"),
      nativeMethod("setFont", `(L${FONT};)V`),
      nativeMethod("getFont", `()L${FONT};`),
    ], PUBLIC, [
      constantField("PLAIN"),
      constantField("HYPERLINK"),
      constantField("BUTTON"),
    ]),
  );

  defineIfMissing(
    runtime,
    classDef(IMAGE_ITEM, ITEM, [
      nativeMethod("<init>", "(Ljava/lang/String;Ljavax/microedition/lcdui/Image;ILjava/lang/String;)V"),
      nativeMethod("<init>", "(Ljava/lang/String;Ljavax/microedition/lcdui/Image;ILjava/lang/String;I)V"),
      nativeMethod("getImage", "()Ljavax/microedition/lcdui/Image;"),
      nativeMethod("setImage", "(Ljavax/microedition/lcdui/Image;)V"),
      nativeMethod("getAltText", "()Ljava/lang/String;"),
      nativeMethod("setAltText", "(Ljava/lang/String;)V"),
      nativeMethod("getAppearanceMode", "()I"),
      nativeMethod("getLayout", "()I"),
      nativeMethod("setLayout", "(I)V"),
    ], PUBLIC, [
      constantField("LAYOUT_DEFAULT"), constantField("LAYOUT_LEFT"), constantField("LAYOUT_RIGHT"),
      constantField("LAYOUT_CENTER"), constantField("LAYOUT_NEWLINE_BEFORE"), constantField("LAYOUT_NEWLINE_AFTER"),
    ]),
  );

  defineIfMissing(
    runtime,
    classDef(TEXT_FIELD, ITEM, [
      nativeMethod("<init>", "(Ljava/lang/String;Ljava/lang/String;II)V"),
      nativeMethod("getString", "()Ljava/lang/String;"),
      nativeMethod("setString", "(Ljava/lang/String;)V"),
      nativeMethod("size", "()I"),
      nativeMethod("getMaxSize", "()I"),
      nativeMethod("setMaxSize", "(I)I"),
      nativeMethod("getConstraints", "()I"),
      nativeMethod("setConstraints", "(I)V"),
      nativeMethod("getChars", "([C)I"),
      nativeMethod("setChars", "([CII)V"),
      nativeMethod("insert", "(Ljava/lang/String;I)V"),
      nativeMethod("insert", "([CIII)V"),
      nativeMethod("delete", "(II)V"),
      nativeMethod("getCaretPosition", "()I"),
      nativeMethod("setInitialInputMode", "(Ljava/lang/String;)V"),
    ], PUBLIC, [
      constantField("ANY"),
      constantField("EMAILADDR"),
      constantField("NUMERIC"),
      constantField("PHONENUMBER"),
      constantField("URL"),
      constantField("DECIMAL"),
      constantField("PASSWORD"),
      constantField("UNEDITABLE"),
      constantField("SENSITIVE"),
      constantField("NON_PREDICTIVE"),
      constantField("INITIAL_CAPS_WORD"),
      constantField("INITIAL_CAPS_SENTENCE"),
      constantField("CONSTRAINT_MASK"),
    ]),
  );

  defineIfMissing(
    runtime,
    classDef(CHOICE_GROUP, ITEM, [
      nativeMethod("<init>", "(Ljava/lang/String;I)V"),
      nativeMethod("<init>", "(Ljava/lang/String;I[Ljava/lang/String;[Ljavax/microedition/lcdui/Image;)V"),
      nativeMethod("append", "(Ljava/lang/String;Ljavax/microedition/lcdui/Image;)I"),
      nativeMethod("insert", "(ILjava/lang/String;Ljavax/microedition/lcdui/Image;)V"),
      nativeMethod("delete", "(I)V"),
      nativeMethod("deleteAll", "()V"),
      nativeMethod("size", "()I"),
      nativeMethod("getString", "(I)Ljava/lang/String;"),
      nativeMethod("setString", "(ILjava/lang/String;)V"),
      nativeMethod("getSelectedIndex", "()I"),
      nativeMethod("setSelectedIndex", "(I)V"),
      nativeMethod("setSelectedIndex", "(IZ)V"),
      nativeMethod("set", "(ILjava/lang/String;Ljavax/microedition/lcdui/Image;)V"),
      nativeMethod("isSelected", "(I)Z"),
      nativeMethod("getImage", "(I)Ljavax/microedition/lcdui/Image;"),
      nativeMethod("getFitPolicy", "()I"),
      nativeMethod("setFitPolicy", "(I)V"),
      nativeMethod("getFont", "(I)Ljavax/microedition/lcdui/Font;"),
      nativeMethod("setFont", "(ILjavax/microedition/lcdui/Font;)V"),
      nativeMethod("setSelectCommand", "(Ljavax/microedition/lcdui/Command;)V"),
      nativeMethod("isSelected", "(I)Z"),
      nativeMethod("setSelectedFlags", "([Z)V"),
      nativeMethod("getSelectedFlags", "([Z)I"),
      nativeMethod("getType", "()I"),
    ], PUBLIC, [
      constantField("EXCLUSIVE"),
      constantField("MULTIPLE"),
      constantField("IMPLICIT"),
      constantField("POPUP"),
      constantField("TEXT_WRAP_DEFAULT"),
      constantField("TEXT_WRAP_ON"),
      constantField("TEXT_WRAP_OFF"),
    ], [CHOICE]),
  );

  defineIfMissing(
    runtime,
    classDef(DATE_FIELD, ITEM, [
      nativeMethod("<init>", "(Ljava/lang/String;I)V"),
      nativeMethod("<init>", "(Ljava/lang/String;ILjava/util/TimeZone;)V"),
      nativeMethod("getDate", "()Ljava/util/Date;"),
      nativeMethod("setDate", "(Ljava/util/Date;)V"),
      nativeMethod("getInputMode", "()I"),
      nativeMethod("setInputMode", "(I)V"),
    ], PUBLIC, [
      constantField("DATE"),
      constantField("TIME"),
      constantField("DATE_TIME"),
    ]),
  );

  defineIfMissing(
    runtime,
    classDef(GAUGE, ITEM, [
      nativeMethod("<init>", "(Ljava/lang/String;ZII)V"),
      nativeMethod("getValue", "()I"),
      nativeMethod("setValue", "(I)V"),
      nativeMethod("getMaxValue", "()I"),
      nativeMethod("setMaxValue", "(I)V"),
      nativeMethod("isInteractive", "()Z"),
    ], PUBLIC, [
      constantField("INDEFINITE"),
      constantField("CONTINUOUS_IDLE"),
      constantField("INCREMENTAL_IDLE"),
      constantField("CONTINUOUS_RUNNING"),
      constantField("INCREMENTAL_UPDATING"),
    ]),
  );

  defineIfMissing(
    runtime,
    classDef(SPACER, ITEM, [
      nativeMethod("<init>", "(II)V"),
      nativeMethod("setMinimumSize", "(II)V"),
      nativeMethod("getMinimumWidth", "()I"),
      nativeMethod("getMinimumHeight", "()I"),
      nativeMethod("setLabel", "(Ljava/lang/String;)V"),
      nativeMethod("addCommand", `(L${COMMAND};)V`),
    ]),
  );

  defineIfMissing(
    runtime,
    classDef(FORM, SCREEN, [
      nativeMethod("<init>", "(Ljava/lang/String;)V"),
      nativeMethod("<init>", "(Ljava/lang/String;[Ljavax/microedition/lcdui/Item;)V"),
      nativeMethod("append", `(L${ITEM};)I`),
      nativeMethod("append", "(Ljava/lang/String;)I"),
      nativeMethod("append", "(Ljavax/microedition/lcdui/Image;)I"),
      nativeMethod("insert", `(I L${ITEM};)V`.replace(" ", "")),
      nativeMethod("delete", "(I)V"),
      nativeMethod("deleteAll", "()V"),
      nativeMethod("size", "()I"),
      nativeMethod("get", `(I)L${ITEM};`),
      nativeMethod("set", `(I L${ITEM};)V`.replace(" ", "")),
      nativeMethod("getLayout", "()I"),
      nativeMethod("setLayout", "(I)V"),
      nativeMethod("getPreferredWidth", "()I"),
      nativeMethod("getPreferredHeight", "()I"),
      nativeMethod("setItemStateListener", `(L${ITEM_STATE_LISTENER};)V`),
    ]),
  );

  defineIfMissing(
    runtime,
    classDef(DISPLAY, "java/lang/Object", [
      nativeMethod("getDisplay", `(L${MIDLET};)L${DISPLAY};`, true),
      nativeMethod("setCurrent", `(L${DISPLAYABLE};)V`),
      nativeMethod("setCurrent", `(L${ALERT};L${DISPLAYABLE};)V`),
      nativeMethod("getCurrent", `()L${DISPLAYABLE};`),
      nativeMethod("getWidth", "()I"),
      nativeMethod("getHeight", "()I"),
      nativeMethod("callSerially", "(Ljava/lang/Runnable;)V"),
      nativeMethod("numColors", "()I"),
      nativeMethod("numAlphaLevels", "()I"),
      nativeMethod("isColor", "()Z"),
      nativeMethod("getColor", "(I)I"),
      nativeMethod("getBorderStyle", "(Z)I"),
      nativeMethod("getBestImageWidth", "(I)I"),
      nativeMethod("getBestImageHeight", "(I)I"),
      nativeMethod("vibrate", "(I)Z"),
      nativeMethod("flashBacklight", "(I)Z"),
      nativeMethod("setCurrentItem", "(Ljavax/microedition/lcdui/Item;)V"),
    ], PUBLIC, [
      constantField("LIST_ELEMENT"), constantField("CHOICE_GROUP_ELEMENT"), constantField("ALERT"),
      constantField("COLOR_BACKGROUND"), constantField("COLOR_FOREGROUND"),
      constantField("COLOR_HIGHLIGHTED_BACKGROUND"), constantField("COLOR_HIGHLIGHTED_FOREGROUND"),
      constantField("COLOR_BORDER"), constantField("COLOR_HIGHLIGHTED_BORDER"),
    ]),
  );

  defineIfMissing(
    runtime,
    classDef(GRAPHICS, "java/lang/Object", [
      nativeMethod("setColor", "(I)V"),
      nativeMethod("setColor", "(III)V"),
      nativeMethod("getColor", "()I"),
      nativeMethod("fillRect", "(IIII)V"),
      nativeMethod("drawRect", "(IIII)V"),
      nativeMethod("drawLine", "(IIII)V"),
      nativeMethod("fillTriangle", "(IIIIII)V"),
      nativeMethod("drawString", `(Ljava/lang/String;III)V`),
      nativeMethod("drawSubstring", `(Ljava/lang/String;IIIII)V`),
      nativeMethod("drawChar", "(CIII)V"),
      nativeMethod("fillArc", "(IIIIII)V"),
      nativeMethod("drawArc", "(IIIIII)V"),
      nativeMethod("fillRoundRect", "(IIIIII)V"),
      nativeMethod("drawRoundRect", "(IIIIII)V"),
      nativeMethod("setStrokeStyle", "(I)V"),
      nativeMethod("getStrokeStyle", "()I"),
      nativeMethod("setAlpha", "(I)V"),
      nativeMethod("getAlpha", "()I"),
      nativeMethod("getRedComponent", "()I"),
      nativeMethod("getGreenComponent", "()I"),
      nativeMethod("getBlueComponent", "()I"),
      nativeMethod("drawImage", `(L${IMAGE};II)V`),
      nativeMethod("drawImage", `(L${IMAGE};III)V`),
      nativeMethod("drawRegion", `(L${IMAGE};IIIIIIII)V`),
      nativeMethod("drawChars", "([CIIIII)V"),
      nativeMethod("copyArea", "(IIIIIII)V"),
      nativeMethod("getDisplayColor", "(I)I"),
      nativeMethod("getGrayScale", "()I"),
      nativeMethod("setGrayScale", "(I)V"),
      nativeMethod("drawRGB", "([IIIIIIIZ)V"),
      nativeMethod("setClip", "(IIII)V"),
      nativeMethod("clipRect", "(IIII)V"),
      nativeMethod("translate", "(II)V"),
      nativeMethod("getClipX", "()I"),
      nativeMethod("getClipY", "()I"),
      nativeMethod("getClipWidth", "()I"),
      nativeMethod("getClipHeight", "()I"),
      nativeMethod("getTranslateX", "()I"),
      nativeMethod("getTranslateY", "()I"),
      nativeMethod("setFont", `(L${FONT};)V`),
      nativeMethod("getFont", `()L${FONT};`),
    ], PUBLIC, [
      constantField("HCENTER"), constantField("VCENTER"), constantField("LEFT"), constantField("RIGHT"),
      constantField("TOP"), constantField("BOTTOM"), constantField("BASELINE"),
      constantField("SOLID"), constantField("DOTTED"),
    ]),
  );

  defineIfMissing(
    runtime,
    classDef(IMAGE, "java/lang/Object", [
      nativeMethod("createImage", `(II)L${IMAGE};`, true),
      nativeMethod("createImage", `([BII)L${IMAGE};`, true),
      nativeMethod("createImage", `(Ljava/lang/String;)L${IMAGE};`, true),
      nativeMethod("createImage", `(Ljava/io/InputStream;)L${IMAGE};`, true),
      nativeMethod("createImage", `(L${IMAGE};)L${IMAGE};`, true),
      nativeMethod("createImage", `(L${IMAGE};IIIII)L${IMAGE};`, true),
      nativeMethod(
        "createRGBImage",
        `([IIIZ)L${IMAGE};`,
        true,
      ),
      nativeMethod("getRGB", "([IIIIIII)V"),
      nativeMethod("getWidth", "()I"),
      nativeMethod("getHeight", "()I"),
      nativeMethod("isMutable", "()Z"),
      nativeMethod("getGraphics", `()L${GRAPHICS};`),
    ]),
  );

  defineIfMissing(
    runtime,
    classDef(FONT, "java/lang/Object", [
      nativeMethod("getDefaultFont", `()L${FONT};`, true),
      nativeMethod("getFont", `(III)L${FONT};`, true),
      nativeMethod("getFont", `(I)L${FONT};`, true),
      nativeMethod("getHeight", "()I"),
      nativeMethod("getBaselinePosition", "()I"),
      nativeMethod("stringWidth", `(Ljava/lang/String;)I`),
      nativeMethod("charWidth", "(C)I"),
      nativeMethod("charsWidth", "([CII)I"),
      nativeMethod("substringWidth", `(Ljava/lang/String;II)I`),
      nativeMethod("getFace", "()I"),
      nativeMethod("getStyle", "()I"),
      nativeMethod("getSize", "()I"),
      nativeMethod("isPlain", "()Z"),
      nativeMethod("isBold", "()Z"),
      nativeMethod("isItalic", "()Z"),
      nativeMethod("isUnderlined", "()Z"),
    ], PUBLIC, [
      constantField("FACE_SYSTEM"), constantField("FACE_MONOSPACE"), constantField("FACE_PROPORTIONAL"),
      constantField("STYLE_PLAIN"), constantField("STYLE_BOLD"), constantField("STYLE_ITALIC"),
      constantField("STYLE_UNDERLINED"), constantField("SIZE_SMALL"), constantField("SIZE_MEDIUM"),
      constantField("SIZE_LARGE"), constantField("FONT_STATIC_TEXT"), constantField("FONT_INPUT_TEXT"),
    ]),
  );

  defineIfMissing(
    runtime,
    classDef(COMMAND_LISTENER, "java/lang/Object", [
      abstractMethod("commandAction", `(L${COMMAND};L${DISPLAYABLE};)V`),
    ], PUBLIC | 0x0200 | 0x0400),
  );

  defineIfMissing(
    runtime,
    classDef(COMMAND, "java/lang/Object", [
      nativeMethod("<init>", "(Ljava/lang/String;II)V"),
      nativeMethod("<init>", "(Ljava/lang/String;Ljava/lang/String;II)V"),
      nativeMethod("getLabel", "()Ljava/lang/String;"),
      nativeMethod("getType", "()I"),
      nativeMethod("getPriority", "()I"),
      nativeMethod("getCommandType", "()I"),
      nativeMethod("getLongLabel", "()Ljava/lang/String;"),
    ], PUBLIC, [
      constantField("SCREEN"), constantField("BACK"), constantField("CANCEL"), constantField("OK"),
      constantField("HELP"), constantField("STOP"), constantField("EXIT"), constantField("ITEM"),
    ]),
  );

  installRms(runtime, host.storage);
  installMedia(runtime, host.audio, host.services?.media, () => {
    host.repaintRequested = true;
  });

  if (host.displayHandle === 0) {
    host.displayHandle = runtime.allocateNative(DISPLAY, host);
    host.fontHandle = runtime.allocateNative(FONT, Font.getDefaultFont());
  }

  registerNatives(runtime, host);
}

function defineIfMissing(runtime: Runtime, classFile: ClassFile): void {
  if (runtime.getClass(classFile.name) === undefined) {
    runtime.defineCoreClass(classFile);
  }
}

function registerNatives(runtime: Runtime, host: DisplayHost): void {
  const graphicsOf = (handle: number): Graphics => runtime.hostAt<Graphics>(handle);
  const imageOf = (handle: number): Image => runtime.hostAt<Image>(handle);

  /**
   * 原生层的输入错误必须抛成 Java 异常，才能被 MIDlet 自己的 try/catch 接住。
   * 直接抛 JS Error 会绕过 Java 异常表，把整个模拟器带崩。
   */
  const throwJava = (className: string, message: string): never => {
    const handle = runtime.allocateObject(className);
    runtime.setField(handle, "__message", runtime.internString(message));
    throw new JavaException(handle);
  };

  /** 解码失败按 MIDP 规范抛 IllegalArgumentException。 */
  const decodeImage = (bytes: Uint8Array): Image => {
    try {
      return Image.createImage(bytes);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      diagnostics.warn("image", "图片解码失败", {
        length: bytes.length,
        head: [...bytes.slice(0, 8)].map((v) => v.toString(16).padStart(2, "0")).join(" "),
        reason: message,
      });
      return throwJava("java/lang/IllegalArgumentException", message);
    }
  };
  const fontOf = (handle: number): Font => runtime.hostAt<Font>(handle);
  const defaultFontHandle = (): number => host.fontHandle;

  /** MIDP Command 类型只允许 SCREEN(1)..ITEM(8) 这八个预定义值。 */
  const validCommandType = (type: number): boolean => Number.isInteger(type) && type >= 1 && type <= 8;
  const requireCommand = (label: number, type: number, what: string): void => {
    if (label === 0) throwJava("java/lang/NullPointerException", `${what} 的 label 为 null`);
    if (!validCommandType(type)) {
      throwJava("java/lang/IllegalArgumentException", `${what} 的 commandType 非法：${type}`);
    }
  };

  const TEXT_CONSTRAINT_MASK = 0xffff;
  const TEXT_PASSWORD = 0x10000;
  const TEXT_UNEDITABLE = 0x20000;
  const TEXT_SENSITIVE = 0x40000;
  const TEXT_NON_PREDICTIVE = 0x80000;
  const TEXT_INITIAL_CAPS_WORD = 0x100000;
  const TEXT_INITIAL_CAPS_SENTENCE = 0x200000;
  const TEXT_MODIFIERS = TEXT_PASSWORD | TEXT_UNEDITABLE | TEXT_SENSITIVE |
    TEXT_NON_PREDICTIVE | TEXT_INITIAL_CAPS_WORD | TEXT_INITIAL_CAPS_SENTENCE;

  /** 校验 TextBox/TextField 的输入约束位组合。 */
  const validateTextConstraints = (constraints: number): void => {
    if (!Number.isInteger(constraints) || constraints < 0) {
      throwJava("java/lang/IllegalArgumentException", `文本约束非法：${constraints}`);
    }
    const base = constraints & TEXT_CONSTRAINT_MASK;
    const modifiers = constraints & ~TEXT_CONSTRAINT_MASK;
    if (base < 0 || base > 5) {
      throwJava("java/lang/IllegalArgumentException", `文本约束类型非法：${base}`);
    }
    if ((modifiers & ~TEXT_MODIFIERS) !== 0) {
      throwJava("java/lang/IllegalArgumentException", `文本约束修饰位非法：${constraints}`);
    }
    if ((modifiers & TEXT_UNEDITABLE) !== 0 &&
      (modifiers & (TEXT_PASSWORD | TEXT_SENSITIVE | TEXT_NON_PREDICTIVE |
        TEXT_INITIAL_CAPS_WORD | TEXT_INITIAL_CAPS_SENTENCE)) !== 0) {
      throwJava("java/lang/IllegalArgumentException", "UNEDITABLE 不能与其它输入修饰符组合");
    }
    if ((modifiers & TEXT_NON_PREDICTIVE) !== 0 &&
      (modifiers & (TEXT_INITIAL_CAPS_WORD | TEXT_INITIAL_CAPS_SENTENCE)) !== 0) {
      throwJava("java/lang/IllegalArgumentException", "NON_PREDICTIVE 与大小写提示冲突");
    }
    if ((modifiers & TEXT_INITIAL_CAPS_WORD) !== 0 &&
      (modifiers & TEXT_INITIAL_CAPS_SENTENCE) !== 0) {
      throwJava("java/lang/IllegalArgumentException", "INITIAL_CAPS_WORD 与 INITIAL_CAPS_SENTENCE 冲突");
    }
  };

  /** 检查文本是否符合约束类型（空串始终合法）。 */
  const textMatchesConstraints = (text: string, constraints: number): boolean => {
    if (text.length === 0) return true;
    const base = constraints & TEXT_CONSTRAINT_MASK;
    switch (base) {
      case 2: // NUMERIC
        return /^[0-9]+$/.test(text);
      case 5: // DECIMAL
        return /^-?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)$/.test(text);
      case 3: // PHONENUMBER
        return /^[0-9+*#()\- ]+$/.test(text);
      case 1: // EMAILADDR
        return !/\s/.test(text) && (text.match(/@/g)?.length ?? 0) <= 1;
      case 4: // URL
        return !/\s/.test(text);
      default:
        return true;
    }
  };

  const requireTextInput = (
    text: string,
    maxSize: number,
    constraints: number,
    what: string,
  ): void => {
    if (text.length > maxSize) {
      throwJava("java/lang/IllegalArgumentException", `${what}：文本长度 ${text.length} 超过上限 ${maxSize}`);
    }
    if (!textMatchesConstraints(text, constraints)) {
      throwJava("java/lang/IllegalArgumentException", `${what}：文本不符合约束 ${constraints}`);
    }
  };

  const readFieldString = (runtime_: Runtime, handle: number, field: string): string => {
    const value = runtime_.getField(handle, field);
    return value === 0 ? "" : runtime_.stringAt(value);
  };
  const writeFieldString = (runtime_: Runtime, handle: number, field: string, value: string): void => {
    runtime_.setField(handle, field, runtime_.allocateString(value));
  };
  const textBoxTextOf = (runtime_: Runtime, handle: number): string =>
    readFieldString(runtime_, handle, "__text");

  // ---- MIDlet -------------------------------------------------------------
  runtime.registerNative(MIDLET, "<init>", "()V", () => undefined);
  runtime.registerNative(MIDLET, "notifyDestroyed", "()V", () => {
    diagnostics.info("midlet", "notifyDestroyed：MIDlet 主动退出");
    host.markSelfDestroyed();
    return undefined;
  });
  runtime.registerNative(
    MIDLET,
    "getAppProperty",
    "(Ljava/lang/String;)Ljava/lang/String;",
    (runtime_, args) => {
      const value = host.properties.get(runtime_.stringAt(args[1]));
      return value === undefined ? 0 : runtime_.internString(value);
    },
  );
  runtime.registerNative(MIDLET, "notifyPaused", "()V", () => {
    // 规范：已销毁或尚未启动时无效果；我们只记录「已暂停」供宿主/测试观察。
    if (host.destroyed) return undefined;
    host.midletPaused = true;
    diagnostics.info("midlet", "MIDlet.notifyPaused");
    return undefined;
  });
  runtime.registerNative(MIDLET, "resumeRequest", "()V", () => {
    if (host.destroyed) return undefined;
    host.resumeRequested = true;
    diagnostics.info("midlet", "MIDlet.resumeRequest");
    host.onResumeRequest?.();
    return undefined;
  });
  runtime.registerNative(
    MIDLET,
    "platformRequest",
    "(Ljava/lang/String;)Z",
    (runtime_, args) => {
      // MIDP 2.0：URL 为 null 抛 NullPointerException；空串取消挂起请求并返回 false。
      const url = runtime_.stringAt(args[1]);
      if (url === "") return 0;
      const handled = host.onPlatformRequest?.(url);
      diagnostics.info("midlet", "MIDlet.platformRequest", { url, handled: handled ?? false });
      return handled === true ? 1 : 0;
    },
  );
  runtime.registerNative(
    MIDLET,
    "checkPermission",
    "(Ljava/lang/String;)I",
    (runtime_, args) => {
      // MIDP 2.0：未定义/未知权限按「拒绝」报告（0），不声称已授权。
      runtime_.stringAt(args[1]);
      return 0;
    },
  );
  runtime.registerNative(MIDLET_STATE_CHANGE, "<init>", "()V", () => undefined);
  runtime.registerNative(MIDLET_STATE_CHANGE, "<init>", "(Ljava/lang/String;)V", (runtime_, args) => {
    runtime_.setField(args[0], "__message", args[1]);
    return undefined;
  });

  // ---- Displayable / Canvas ----------------------------------------------
  runtime.registerNative(DISPLAYABLE, "<init>", "()V", () => undefined);
  runtime.registerNative(DISPLAYABLE, "<init>", "(Ljava/lang/String;)V", (runtime_, args) => {
    runtime_.setField(args[0], "__title", args[1]);
    return undefined;
  });
  runtime.registerNative(SCREEN, "<init>", "(Ljava/lang/String;)V", (runtime_, args) => {
    runtime_.setField(args[0], "__title", args[1]);
    return undefined;
  });
  runtime.registerNative(DISPLAYABLE, "getWidth", "()I", () => host.width);
  runtime.registerNative(DISPLAYABLE, "getHeight", "()I", () => host.height);
  runtime.registerNative(DISPLAYABLE, "showNotify", "()V", () => undefined);
  runtime.registerNative(DISPLAYABLE, "hideNotify", "()V", () => undefined);
  runtime.registerNative(DISPLAYABLE, "setTitle", "(Ljava/lang/String;)V", (runtime_, args) => {
    runtime_.setField(args[0], "__title", args[1]);
    return undefined;
  });
  runtime.registerNative(DISPLAYABLE, "getTitle", "()Ljava/lang/String;", (runtime_, args) =>
    runtime_.getField(args[0], "__title"),
  );
  runtime.registerNative(DISPLAYABLE, "setTicker", `(L${TICKER};)V`, (runtime_, args) => {
    runtime_.setField(args[0], "__ticker", args[1]);
    return undefined;
  });
  runtime.registerNative(DISPLAYABLE, "getTicker", `()L${TICKER};`, (runtime_, args) =>
    runtime_.getField(args[0], "__ticker"),
  );

  runtime.registerNative(TICKER, "<init>", "(Ljava/lang/String;)V", (runtime_, args) => {
    runtime_.setField(args[0], "__text", args[1]);
    return undefined;
  });
  runtime.registerNative(TICKER, "getString", "()Ljava/lang/String;", (runtime_, args) =>
    runtime_.getField(args[0], "__text"),
  );
  runtime.registerNative(TICKER, "setString", "(Ljava/lang/String;)V", (runtime_, args) => {
    runtime_.setField(args[0], "__text", args[1]);
    return undefined;
  });
  runtime.registerNative(DISPLAYABLE, "isShown", "()Z", (_runtime, args) =>
    host.current === args[0] ? 1 : 0,
  );
  runtime.registerNative(DISPLAYABLE, "addCommand", `(L${COMMAND};)V`, (_runtime, args) => {
    if (args[1] === 0) throwJava("java/lang/NullPointerException", "addCommand 的 cmd 为 null");
    host.addCommand(args[0], args[1], _runtime.getField(args[1], "__priority"));
    return undefined;
  });
  runtime.registerNative(DISPLAYABLE, "removeCommand", `(L${COMMAND};)V`, (_runtime, args) => {
    if (args[1] === 0) return undefined;
    host.removeCommand(args[0], args[1]);
    return undefined;
  });
  runtime.registerNative(
    DISPLAYABLE,
    "setCommandListener",
    `(L${COMMAND_LISTENER};)V`,
    (_runtime, args) => {
      host.setCommandListener(args[0], args[1]);
      return undefined;
    },
  );

  // ---- Item 事件 ----------------------------------------------------------
  // 监听器句柄存在 Displayable 的字段槽里，供表单交互时回调。
  runtime.registerNative(FORM, "setItemStateListener", `(L${ITEM_STATE_LISTENER};)V`, (runtime_, args) => {
    runtime_.setField(args[0], "__itemListener", args[1]);
    return undefined;
  });
  runtime.registerNative(ITEM, "setItemCommandListener", `(L${ITEM_COMMAND_LISTENER};)V`, (runtime_, args) => {
    runtime_.setField(args[0], "__itemCommandListener", args[1]);
    return undefined;
  });
  runtime.registerNative(ITEM, "addCommand", `(L${COMMAND};)V`, () => undefined);
  runtime.registerNative(ITEM, "removeCommand", `(L${COMMAND};)V`, () => undefined);
  runtime.registerNative(ITEM, "notifyStateChanged", "()V", (runtime_, args) => {
    const item = args[0];
    const form = runtime_.getField(item, "__form");
    if (form === 0) return undefined;
    const listener = runtime_.getField(form, "__itemListener");
    if (listener === 0) return undefined;
    runtime_.callVirtual(listener, "itemStateChanged", "(Ljavax/microedition/lcdui/Item;)V", [item]);
    return undefined;
  });

  // ---- CustomItem ---------------------------------------------------------
  runtime.registerNative(CUSTOM_ITEM, "<init>", "(Ljava/lang/String;)V", (runtime_, args) => {
    runtime_.setField(args[0], "__label", args[1]);
    return undefined;
  });
  runtime.registerNative(CUSTOM_ITEM, "sizeChanged", "(II)V", () => undefined);
  runtime.registerNative(CUSTOM_ITEM, "repaint", "()V", () => {
    host.repaintRequested = true;
    return undefined;
  });
  runtime.registerNative(CUSTOM_ITEM, "invalidate", "()V", () => {
    host.repaintRequested = true;
    return undefined;
  });

  // ---- Canvas 的 MIDP 2.0 增量方法 ----------------------------------------
  // 模拟器面向按键设备：没有指针硬件，hasPointerEvents 返回 false；
  // 回调依然存在，避免子类调用 super 时报「找不到虚方法」。
  runtime.registerNative(CANVAS, "keyRepeated", "(I)V", () => undefined);
  runtime.registerNative(CANVAS, "pointerPressed", "(II)V", () => undefined);
  runtime.registerNative(CANVAS, "pointerReleased", "(II)V", () => undefined);
  runtime.registerNative(CANVAS, "pointerDragged", "(II)V", () => undefined);
  runtime.registerNative(CANVAS, "hasPointerEvents", "()Z", () => 0);
  runtime.registerNative(CANVAS, "hasPointerMotionEvents", "()Z", () => 0);
  runtime.registerNative(CANVAS, "isDoubleBuffered", "()Z", () => 1);
  runtime.registerNative(CANVAS, "getWidth", "()I", () => host.width);
  runtime.registerNative(CANVAS, "getHeight", "()I", () => host.height);
  runtime.registerNative(DISPLAYABLE, "sizeChanged", "(II)V", () => undefined);

  // ---- Command ------------------------------------------------------------
  runtime.registerNative(COMMAND, "<init>", "(Ljava/lang/String;II)V", (runtime_, args) => {
    requireCommand(args[1], args[2], "Command");
    runtime_.setField(args[0], "__label", args[1]);
    runtime_.setField(args[0], "__longLabel", 0);
    runtime_.setField(args[0], "__type", args[2]);
    runtime_.setField(args[0], "__priority", args[3]);
    return undefined;
  });
  runtime.registerNative(COMMAND, "<init>", "(Ljava/lang/String;Ljava/lang/String;II)V", (runtime_, args) => {
    requireCommand(args[1], args[3], "Command");
    runtime_.setField(args[0], "__label", args[1]);
    runtime_.setField(args[0], "__longLabel", args[2]);
    runtime_.setField(args[0], "__type", args[3]);
    runtime_.setField(args[0], "__priority", args[4]);
    return undefined;
  });
  runtime.registerNative(COMMAND, "getLabel", "()Ljava/lang/String;", (runtime_, args) =>
    runtime_.getField(args[0], "__label"),
  );
  runtime.registerNative(COMMAND, "getType", "()I", (runtime_, args) =>
    runtime_.getField(args[0], "__type"),
  );
  runtime.registerNative(COMMAND, "getCommandType", "()I", (runtime_, args) =>
    runtime_.getField(args[0], "__type"),
  );
  runtime.registerNative(COMMAND, "getLongLabel", "()Ljava/lang/String;", (runtime_, args) => {
    const label = runtime_.getField(args[0], "__label");
    const long = runtime_.getField(args[0], "__longLabel");
    return long || label;
  });
  runtime.registerNative(COMMAND, "getPriority", "()I", (runtime_, args) =>
    runtime_.getField(args[0], "__priority"),
  );

  runtime.registerNative(CANVAS, "<init>", "()V", () => undefined);
  runtime.registerNative(CANVAS, "repaint", "()V", () => {
    host.repaintRequested = true;
    host.onRepaint?.();
    return undefined;
  });
  // ---- Canvas 的 MIDP 2.0 增量方法 ---------------------------------------
  // 模拟器面向按键设备：没有指针硬件，所以 hasPointerEvents 返回 false；
  // 回调仍然存在且可被宿主触发，避免子类调用 super 时报「找不到虚方法」。
  runtime.registerNative(CANVAS, "keyRepeated", "(I)V", () => undefined);
  runtime.registerNative(CANVAS, "pointerPressed", "(II)V", () => undefined);
  runtime.registerNative(CANVAS, "pointerReleased", "(II)V", () => undefined);
  runtime.registerNative(CANVAS, "pointerDragged", "(II)V", () => undefined);
  runtime.registerNative(CANVAS, "hasPointerEvents", "()Z", () => 0);
  runtime.registerNative(CANVAS, "hasPointerMotionEvents", "()Z", () => 0);
  runtime.registerNative(CANVAS, "isDoubleBuffered", "()Z", () => 1);
  runtime.registerNative(CANVAS, "getWidth", "()I", () => host.width);
  runtime.registerNative(CANVAS, "getHeight", "()I", () => host.height);

  runtime.registerNative(CANVAS, "repaint", "(IIII)V", (_runtime, args) => {
    // 规范：不可见、宽高 <= 0 或矩形不在可见区域内时调用无效。
    if (args[0] !== host.current) return undefined;
    const width = args[3];
    const height = args[4];
    if (width <= 0 || height <= 0) return undefined;
    const x = args[1];
    const y = args[2];
    if (x + width <= 0 || y + height <= 0 || x >= host.width || y >= host.height) return undefined;
    host.repaintRequested = true;
    host.onRepaint?.();
    return undefined;
  });
  runtime.registerNative(CANVAS, "serviceRepaints", "()V", () => {
    // serviceRepaints 是合法让出点：刷帧 + 派发事件，并重置死循环预算。
    host.interpreter?.noteYield();
    if (host.onServiceRepaints) {
      host.onServiceRepaints();
    } else if (host.current !== 0 && host.repaintRequested && host.interpreter) {
      // 无宿主回调（Node/测试）时按规范同步完成待处理重绘后再返回。
      host.render(host.interpreter);
    }
    return undefined;
  });
  // 宿主只派发按下/抬起，没有自动重复事件
  runtime.registerNative(CANVAS, "hasRepeatEvents", "()Z", () => 0);
  // 这三个方法在 MIDP 2.0 是静态方法；旧版本有的游戏按实例方法调用。
  // 静态调用时 args 只有声明参数，实例调用时会多一个 receiver 在 args[0]。
  const keyArg = (args: readonly number[]): number => (args.length >= 2 ? args[1] : args[0]);
  runtime.registerNative(CANVAS, "getGameAction", "(I)I", (_runtime, args) => {
    const code = keyArg(args);
    switch (code) {
      case -1: case 50: return 1; // UP
      case -2: case 56: return 6; // DOWN
      case -3: case 52: return 2; // LEFT
      case -4: case 54: return 5; // RIGHT
      case -5: case 53: return 8; // FIRE
      case 55: return 9; // GAME_A（7）
      case 57: return 10; // GAME_B（9）
      case 42: return 11; // GAME_C（*）
      case 35: return 12; // GAME_D（#）
      default: return 0;
    }
  });
  runtime.registerNative(CANVAS, "getKeyCode", "(I)I", (_runtime, args) => {
    switch (keyArg(args)) {
      case 1: return -1; // UP
      case 6: return -2; // DOWN
      case 2: return -3; // LEFT
      case 5: return -4; // RIGHT
      case 8: return -5; // FIRE
      case 9: return 55; // GAME_A
      case 10: return 57; // GAME_B
      case 11: return 42; // GAME_C
      case 12: return 35; // GAME_D
      default:
        return throwJava("java/lang/IllegalArgumentException", `不是合法的游戏动作：${keyArg(args)}`);
    }
  });
  runtime.registerNative(CANVAS, "getKeyName", "(I)Ljava/lang/String;", (runtime_, args) => {
    const code = keyArg(args);
    const names: Record<number, string> = {
      [-1]: "UP", [-2]: "DOWN", [-3]: "LEFT", [-4]: "RIGHT", [-5]: "FIRE",
      42: "*", 35: "#",
    };
    // 有些游戏会查询厂商自定义键码；规范允许未定义键名，参考实现与真机
    // 生态通常返回占位符而不是抛异常，避免打断整段帮助界面绘制。
    const name = names[code] ?? (code >= 48 && code <= 57 ? String.fromCharCode(code) : "-");
    return runtime_.internString(name);
  });
  runtime.registerNative(CANVAS, "keyPressed", "(I)V", () => undefined);
  runtime.registerNative(CANVAS, "keyReleased", "(I)V", () => undefined);
  // 全屏切换：只转发意图，具体尺寸由平台层决定（见 DisplayHost.onFullScreenChange）。
  runtime.registerNative(CANVAS, "setFullScreenMode", "(Z)V", (runtime_, args) => {
    const fullscreen = args[1] !== 0;
    diagnostics.info("display", "应用请求全屏模式", { fullscreen });
    host.onFullScreenChange?.(fullscreen);
    void runtime_;
    return undefined;
  });

  // ---- TextBox / Alert / List ---------------------------------------------
  const textLimitOf = (runtime_: Runtime, handle: number): number => {
    const maxSize = runtime_.getField(handle, "__maxSize");
    return maxSize > 0 ? maxSize : Number.MAX_SAFE_INTEGER;
  };
  const textConstraintsOf = (runtime_: Runtime, handle: number): number =>
    runtime_.getField(handle, "__constraints");

  const assignTextContents = (runtime_: Runtime, handle: number, text: string, what: string): void => {
    const constraints = textConstraintsOf(runtime_, handle);
    requireTextInput(text, textLimitOf(runtime_, handle), constraints, what);
    writeFieldString(runtime_, handle, "__text", text);
  };

  const textInsertString = (
    runtime_: Runtime,
    handle: number,
    source: string,
    position: number,
    what: string,
  ): void => {
    const text = textBoxTextOf(runtime_, handle);
    const at = Math.max(0, Math.min(position, text.length));
    const next = text.slice(0, at) + source + text.slice(at);
    assignTextContents(runtime_, handle, next, what);
  };

  const textInsertChars = (
    runtime_: Runtime,
    handle: number,
    dataHandle: number,
    offset: number,
    length: number,
    position: number,
    what: string,
  ): void => {
    if (dataHandle === 0) throwJava("java/lang/NullPointerException", `${what} 的字符数组为 null`);
    const values = runtime_.arrayAt(dataHandle).values;
    if (offset < 0 || length < 0 || offset > values.length - length) {
      throwJava(
        "java/lang/ArrayIndexOutOfBoundsException",
        `${what} 字符区间越界：[${offset}, +${length}) / ${values.length}`,
      );
    }
    let inserted = "";
    for (let i = 0; i < length; i += 1) inserted += String.fromCharCode(values[offset + i] ?? 0);
    textInsertString(runtime_, handle, inserted, position, what);
  };

  const textDelete = (
    runtime_: Runtime,
    handle: number,
    offset: number,
    length: number,
    what: string,
  ): void => {
    const text = textBoxTextOf(runtime_, handle);
    if (offset < 0 || length < 0 || offset > text.length - length) {
      throwJava(
        "java/lang/StringIndexOutOfBoundsException",
        `${what} 区间非法：[${offset}, +${length}) / ${text.length}`,
      );
    }
    const next = text.slice(0, offset) + text.slice(offset + length);
    const constraints = textConstraintsOf(runtime_, handle);
    if (!textMatchesConstraints(next, constraints)) {
      throwJava("java/lang/IllegalArgumentException", `${what}：结果不符合约束 ${constraints}`);
    }
    writeFieldString(runtime_, handle, "__text", next);
  };

  const textGetChars = (runtime_: Runtime, handle: number, dataHandle: number, what: string): number => {
    if (dataHandle === 0) throwJava("java/lang/NullPointerException", `${what} 的目标数组为 null`);
    const text = textBoxTextOf(runtime_, handle);
    const target = runtime_.arrayAt(dataHandle);
    if (target.values.length < text.length) {
      throwJava(
        "java/lang/ArrayIndexOutOfBoundsException",
        `${what} 目标数组过短：${target.values.length} < ${text.length}`,
      );
    }
    for (let i = 0; i < text.length; i += 1) target.values[i] = text.charCodeAt(i);
    return text.length;
  };

  const setTextConstraints = (
    runtime_: Runtime,
    handle: number,
    constraints: number,
  ): void => {
    validateTextConstraints(constraints);
    runtime_.setField(handle, "__constraints", constraints);
    const text = textBoxTextOf(runtime_, handle);
    if (!textMatchesConstraints(text, constraints)) writeFieldString(runtime_, handle, "__text", "");
  };

  const setTextMaxSize = (runtime_: Runtime, handle: number, maxSize: number, what: string): number => {
    if (maxSize <= 0) {
      throwJava("java/lang/IllegalArgumentException", `${what}：maxSize 必须大于 0（${maxSize}）`);
    }
    const text = textBoxTextOf(runtime_, handle);
    const next = text.length > maxSize ? text.slice(0, maxSize) : text;
    const constraints = textConstraintsOf(runtime_, handle);
    if (!textMatchesConstraints(next, constraints)) {
      throwJava("java/lang/IllegalArgumentException", `${what}：截断后的文本不符合约束`);
    }
    runtime_.setField(handle, "__maxSize", maxSize);
    writeFieldString(runtime_, handle, "__text", next);
    return maxSize;
  };

  runtime.registerNative(TEXTBOX, "<init>", "(Ljava/lang/String;Ljava/lang/String;II)V", (runtime_, args) => {
    const constraints = args[4];
    validateTextConstraints(constraints);
    if (args[3] <= 0) {
      throwJava("java/lang/IllegalArgumentException", `TextBox：maxSize 必须大于 0（${args[3]}）`);
    }
    const text = args[2] === 0 ? "" : runtime_.stringAt(args[2]);
    requireTextInput(text, args[3], constraints, "TextBox");
    runtime_.setField(args[0], "__title", args[1]);
    runtime_.setField(args[0], "__text", runtime_.allocateString(text));
    runtime_.setField(args[0], "__maxSize", args[3]);
    runtime_.setField(args[0], "__constraints", constraints);
    return undefined;
  });
  runtime.registerNative(TEXTBOX, "getString", "()Ljava/lang/String;", (runtime_, args) =>
    runtime_.getField(args[0], "__text"),
  );
  runtime.registerNative(TEXTBOX, "setString", "(Ljava/lang/String;)V", (runtime_, args) => {
    const text = args[1] === 0 ? "" : runtime_.stringAt(args[1]);
    assignTextContents(runtime_, args[0], text, "TextBox.setString");
    return undefined;
  });
  // 文本编辑：setChars / getChars / insert / delete 都作用在 __text 上
  runtime.registerNative(TEXTBOX, "setChars", "([CII)V", (runtime_, args) => {
    if (args[1] === 0) {
      assignTextContents(runtime_, args[0], "", "TextBox.setChars");
      return undefined;
    }
    const values = runtime_.arrayAt(args[1]).values;
    const offset = args[2];
    const length = args[3];
    if (offset < 0 || length < 0 || offset > values.length - length) {
      throwJava("java/lang/ArrayIndexOutOfBoundsException", "TextBox.setChars 区间越界");
    }
    let text = "";
    for (let i = 0; i < length; i += 1) text += String.fromCharCode(values[offset + i] ?? 0);
    assignTextContents(runtime_, args[0], text, "TextBox.setChars");
    return undefined;
  });
  runtime.registerNative(TEXTBOX, "setChars", "(Ljava/lang/String;II)V", (runtime_, args) => {
    const source = args[1] === 0 ? "" : runtime_.stringAt(args[1]);
    const offset = args[2];
    const length = args[3];
    if (offset < 0 || length < 0 || offset > source.length - length) {
      throwJava("java/lang/StringIndexOutOfBoundsException", "TextBox.setChars 区间越界");
    }
    assignTextContents(runtime_, args[0], source.slice(offset, offset + length), "TextBox.setChars");
    return undefined;
  });
  runtime.registerNative(TEXTBOX, "getChars", "([C)I", (runtime_, args) =>
    textGetChars(runtime_, args[0], args[1], "TextBox.getChars"),
  );
  runtime.registerNative(TEXTBOX, "getChars", "([CII)I", (runtime_, args) => {
    const text = textBoxTextOf(runtime_, args[0]);
    if (args[1] === 0) throwJava("java/lang/NullPointerException", "TextBox.getChars 目标数组为 null");
    const target = runtime_.arrayAt(args[1]);
    const offset = args[2];
    const length = args[3];
    if (offset < 0 || length < 0 || offset > target.values.length - length) {
      throwJava("java/lang/ArrayIndexOutOfBoundsException", "TextBox.getChars 目标区间越界");
    }
    const count = Math.min(length, text.length);
    for (let i = 0; i < count; i += 1) target.values[offset + i] = text.charCodeAt(i);
    return count;
  });
  runtime.registerNative(TEXTBOX, "insert", "([CIII)V", (runtime_, args) => {
    textInsertChars(runtime_, args[0], args[1], args[2], args[3], args[4], "TextBox.insert");
    return undefined;
  });
  runtime.registerNative(TEXTBOX, "insert", "(Ljava/lang/String;I)V", (runtime_, args) => {
    if (args[1] === 0) throwJava("java/lang/NullPointerException", "TextBox.insert 的 src 为 null");
    textInsertString(runtime_, args[0], runtime_.stringAt(args[1]), args[2], "TextBox.insert");
    return undefined;
  });
  runtime.registerNative(TEXTBOX, "delete", "(II)V", (runtime_, args) => {
    textDelete(runtime_, args[0], args[1], args[2], "TextBox.delete");
    return undefined;
  });
  runtime.registerNative(TEXTBOX, "setInitialInputMode", "(Ljava/lang/String;)V", () => undefined);
  runtime.registerNative(TEXTBOX, "getCaretPosition", "()I", (runtime_, args) =>
    textBoxTextOf(runtime_, args[0]).length,
  );
  runtime.registerNative(TEXTBOX, "setConstraints", "(I)V", (runtime_, args) => {
    setTextConstraints(runtime_, args[0], args[1]);
    return undefined;
  });
  runtime.registerNative(TEXTBOX, "getConstraints", "()I", (runtime_, args) =>
    runtime_.getField(args[0], "__constraints"),
  );
  runtime.registerNative(TEXTBOX, "setMaxSize", "(I)I", (runtime_, args) =>
    setTextMaxSize(runtime_, args[0], args[1], "TextBox.setMaxSize"),
  );
  runtime.registerNative(TEXTBOX, "getMaxSize", "()I", (runtime_, args) =>
    runtime_.getField(args[0], "__maxSize"),
  );
  runtime.registerNative(TEXTBOX, "size", "()I", (runtime_, args) =>
    textBoxTextOf(runtime_, args[0]).length,
  );

  runtime.registerNative(
    ALERT,
    "<init>",
    "(Ljava/lang/String;Ljava/lang/String;Ljavax/microedition/lcdui/Image;I)V",
    (runtime_, args) => {
      runtime_.setField(args[0], "__title", args[1]);
      runtime_.setField(args[0], "__text", args[2]);
      runtime_.setField(args[0], "__timeout", 2000);
      runtime_.setField(args[0], "__type", args[4]);
      return undefined;
    },
  );
  // AlertType 的五个预定义单例，字段名与 MIDP 一致。
  const alertTypeHandles = new Map<number, number>();
  for (const [name, type] of [
    ["INFO", 1],
    ["WARNING", 2],
    ["ERROR", 3],
    ["ALARM", 4],
    ["CONFIRMATION", 5],
  ] as const) {
    const instance = runtime.allocateNative(ALERT_TYPE, { type });
    alertTypeHandles.set(type, instance);
    runtime.setStatic(runtime.staticKey(ALERT_TYPE, name, `L${ALERT_TYPE};`), instance);
  }
  runtime.registerNative(ALERT_TYPE, "getType", "()I", (runtime_, args) =>
    runtime_.hostAt<{ type: number }>(args[0]).type,
  );
  runtime.registerNative(ALERT_TYPE, "playSound", `(L${DISPLAY};)Z`, () => 0);

  runtime.registerNative(ALERT, "<init>", "(Ljava/lang/String;)V", (runtime_, args) => {
    runtime_.setField(args[0], "__title", args[1]);
    runtime_.setField(args[0], "__text", 0);
    runtime_.setField(args[0], "__image", 0);
    runtime_.setField(args[0], "__indicator", 0);
    runtime_.setField(args[0], "__timeout", 2000);
    runtime_.setField(args[0], "__type", 0);
    return undefined;
  });
  runtime.registerNative(
    ALERT,
    "<init>",
    "(Ljava/lang/String;Ljava/lang/String;Ljavax/microedition/lcdui/Image;I)V",
    (runtime_, args) => {
      runtime_.setField(args[0], "__title", args[1]);
      runtime_.setField(args[0], "__text", args[2]);
      runtime_.setField(args[0], "__image", args[3]);
      runtime_.setField(args[0], "__indicator", 0);
      runtime_.setField(args[0], "__timeout", 2000);
      runtime_.setField(args[0], "__type", args[4]);
      return undefined;
    },
  );
  // Alert(..., AlertType)：null 表示没有具体类型（__type = 0）。
  runtime.registerNative(
    ALERT,
    "<init>",
    `(Ljava/lang/String;Ljava/lang/String;L${IMAGE};L${ALERT_TYPE};)V`,
    (runtime_, args) => {
      runtime_.setField(args[0], "__title", args[1]);
      runtime_.setField(args[0], "__text", args[2]);
      runtime_.setField(args[0], "__image", args[3]);
      runtime_.setField(args[0], "__indicator", 0);
      runtime_.setField(args[0], "__timeout", 2000);
      const typeHandle = args[4] ?? 0;
      const type = typeHandle === 0 ? 0 : (runtime_.hostAt<{ type: number }>(typeHandle).type ?? 0);
      runtime_.setField(args[0], "__type", type);
      return undefined;
    },
  );
  runtime.registerNative(ALERT, "getString", "()Ljava/lang/String;", (runtime_, args) =>
    runtime_.getField(args[0], "__text"),
  );
  runtime.registerNative(ALERT, "setString", "(Ljava/lang/String;)V", (runtime_, args) => {
    runtime_.setField(args[0], "__text", args[1]);
    return undefined;
  });
  runtime.registerNative(ALERT, "getTimeout", "()I", (runtime_, args) =>
    runtime_.getField(args[0], "__timeout"),
  );
  runtime.registerNative(ALERT, "setTimeout", "(I)V", (runtime_, args) => {
    const timeout = args[1];
    // 规范：只允许正整数毫秒或 FOREVER(-2)，其余一律 IllegalArgumentException。
    if (timeout <= 0 && timeout !== -2) {
      throwJava("java/lang/IllegalArgumentException", "Alert.setTimeout 的超时值非法");
    }
    runtime_.setField(args[0], "__timeout", timeout);
    return undefined;
  });
  runtime.registerNative(ALERT, "getType", `()L${ALERT_TYPE};`, (runtime_, args) => {
    const type = runtime_.getField(args[0], "__type");
    return alertTypeHandles.get(type) ?? 0;
  });

  runtime.registerNative(ALERT, "setType", `(L${ALERT_TYPE};)V`, (runtime_, args) => {
    const typeHandle = args[1] ?? 0;
    const type = typeHandle === 0 ? 0 : (runtime_.hostAt<{ type: number }>(typeHandle).type ?? 0);
    runtime_.setField(args[0], "__type", type);
    return undefined;
  });
  runtime.registerNative(ALERT, "getImage", "()Ljavax/microedition/lcdui/Image;", (runtime_, args) =>
    runtime_.getField(args[0], "__image"),
  );
  runtime.registerNative(ALERT, "setImage", "(Ljavax/microedition/lcdui/Image;)V", (runtime_, args) => {
    runtime_.setField(args[0], "__image", args[1]);
    return undefined;
  });
  runtime.registerNative(ALERT, "getIndicator", "()Ljavax/microedition/lcdui/Gauge;", (runtime_, args) =>
    runtime_.getField(args[0], "__indicator"),
  );
  runtime.registerNative(ALERT, "setIndicator", "(Ljavax/microedition/lcdui/Gauge;)V", (runtime_, args) => {
    const gauge = args[1];
    if (gauge !== 0) {
      if (runtime_.getField(gauge, "__interactive") !== 0 ||
        runtime_.getField(gauge, "__form") !== 0 ||
        runtime_.getField(gauge, "__label") !== 0 ||
        runtime_.getField(gauge, "__layout") !== 0 ||
        runtime_.getField(gauge, "__itemCommandListener") !== 0) {
        throwJava("java/lang/IllegalArgumentException", "Gauge 不满足作为 Alert 指示器的限制");
      }
    }
    runtime_.setField(args[0], "__indicator", gauge);
    return undefined;
  });
  runtime.registerNative(ALERT, "getDefaultTimeout", "()I", () => 2000);
  runtime.registerNative(
    ALERT,
    "setCurrent",
    "(Ljavax/microedition/lcdui/Alert;Ljavax/microedition/lcdui/Alert;)V",
    (runtime_, args) => {
      showCurrent(runtime_, args[1]);
      return undefined;
    },
  );
  runtime.registerNative(ALERT, "playSound", "(Ljavax/microedition/lcdui/AlertType;)V", () => undefined);

  // Alert.DISMISS_COMMAND：默认监听器与自定义监听器收到的是同一个 Command 实例。
  const dismissCommand = runtime.allocateObject(COMMAND);
  runtime.setField(dismissCommand, "__label", runtime.internString(""));
  runtime.setField(dismissCommand, "__type", 0);
  runtime.setField(dismissCommand, "__priority", 0);
  runtime.setField(dismissCommand, "__longLabel", 0);
  runtime.setStatic(runtime.staticKey(ALERT, "DISMISS_COMMAND", `L${COMMAND};`), dismissCommand);
  host.alertDismissCommand = dismissCommand;

  // List.SELECT_COMMAND：IMPLICIT List 的默认选择命令。
  const selectCommand = runtime.allocateObject(COMMAND);
  runtime.setField(selectCommand, "__label", runtime.internString("Select"));
  runtime.setField(selectCommand, "__type", 1);
  runtime.setField(selectCommand, "__priority", 0);
  runtime.setField(selectCommand, "__longLabel", 0);
  runtime.setStatic(runtime.staticKey(LIST, "SELECT_COMMAND", `L${COMMAND};`), selectCommand);

  const listOf = (runtime_: Runtime, handle: number): ListState => {
    const state = runtime_.hostAt<ListState>(handle);
    // 兼容测试/旧宿主直接 setHost 的最小状态对象。
    if (!Array.isArray(state.flags)) state.flags = state.items.map(() => false);
    if (!Array.isArray(state.images)) state.images = state.items.map(() => 0);
    if (!Array.isArray(state.fonts)) state.fonts = state.items.map(() => undefined);
    return state;
  };
  const requireListIndex = (
    _runtime: Runtime,
    state: ListState,
    index: number,
    allowEnd: boolean,
    what: string,
  ): void => {
    if (!Number.isInteger(index) || index < 0 || index > state.items.length - (allowEnd ? 0 : 1)) {
      throwJava(
        "java/lang/IndexOutOfBoundsException",
        `${what} 下标越界：${index} / ${state.items.length}`,
      );
    }
  };
  const requireListString = (runtime_: Runtime, handle: number, what: string): string => {
    if (handle === 0) throwJava("java/lang/NullPointerException", `${what} 的字符串为 null`);
    return runtime_.stringAt(handle);
  };
  const initList = (
    runtime_: Runtime,
    handle: number,
    title: number,
    type: number,
    items: string[],
    images: number[],
  ): void => {
    runtime_.setField(handle, "__title", title);
    runtime_.setField(handle, "__type", type);
    runtime_.setField(handle, "__fitPolicy", 0);
    runtime_.setHost(handle, {
      items,
      selected: 0,
      flags: items.map(() => false),
      images,
      fonts: items.map(() => undefined),
    } satisfies ListState);
  };
  runtime.registerNative(LIST, "<init>", "(Ljava/lang/String;I)V", (runtime_, args) => {
    const type = args[2];
    if (type !== 1 && type !== 2 && type !== 3) {
      throwJava("java/lang/IllegalArgumentException", `List 类型非法：${type}`);
    }
    initList(runtime_, args[0], args[1], type, [], []);
    return undefined;
  });
  runtime.registerNative(
    LIST,
    "<init>",
    "(Ljava/lang/String;I[Ljava/lang/String;[Ljavax/microedition/lcdui/Image;)V",
    (runtime_, args) => {
      const type = args[2];
      if (type !== 1 && type !== 2 && type !== 3) {
        throwJava("java/lang/IllegalArgumentException", `List 类型非法：${type}`);
      }
      if (args[3] === 0) throwJava("java/lang/NullPointerException", "List 的 stringElements 为 null");
      const stringHandles = runtime_.arrayAt(args[3]).values;
      const imageHandles = args[4] === 0 ? undefined : runtime_.arrayAt(args[4]).values;
      if (imageHandles && imageHandles.length !== stringHandles.length) {
        throwJava("java/lang/IllegalArgumentException", "List 的字符串与图片数组长度不一致");
      }
      const items = stringHandles.map((item, index) => {
        if (item === 0) throwJava("java/lang/NullPointerException", `List 第 ${index} 项字符串为 null`);
        return runtime_.stringAt(item);
      });
      initList(runtime_, args[0], args[1], type, items, items.map((_, index) => imageHandles?.[index] ?? 0));
      return undefined;
    },
  );
  runtime.registerNative(
    LIST,
    "append",
    "(Ljava/lang/String;Ljavax/microedition/lcdui/Image;)I",
    (runtime_, args) => {
      const state = listOf(runtime_, args[0]);
      state.items.push(requireListString(runtime_, args[1], "List.append"));
      state.flags.push(false);
      state.images.push(args[2] ?? 0);
      state.fonts!.push(undefined);
      return state.items.length - 1;
    },
  );
  runtime.registerNative(LIST, "append", "(Ljava/lang/String;)I", (runtime_, args) => {
    const state = listOf(runtime_, args[0]);
    state.items.push(requireListString(runtime_, args[1], "List.append"));
    state.flags.push(false);
    state.images.push(0);
    state.fonts!.push(undefined);
    return state.items.length - 1;
  });
  runtime.registerNative(
    LIST,
    "insert",
    "(ILjava/lang/String;Ljavax/microedition/lcdui/Image;)V",
    (runtime_, args) => {
      const state = listOf(runtime_, args[0]);
      requireListIndex(runtime_, state, args[1], true, "List.insert");
      state.items.splice(args[1], 0, requireListString(runtime_, args[2], "List.insert"));
      state.flags.splice(args[1], 0, false);
      state.images.splice(args[1], 0, args[3] ?? 0);
      state.fonts!.splice(args[1], 0, undefined);
      if (args[1] <= state.selected) state.selected += 1;
      return undefined;
    },
  );
  runtime.registerNative(LIST, "delete", "(I)V", (runtime_, args) => {
    const state = listOf(runtime_, args[0]);
    requireListIndex(runtime_, state, args[1], false, "List.delete");
    state.items.splice(args[1], 1);
    state.flags.splice(args[1], 1);
    state.images.splice(args[1], 1);
    state.fonts!.splice(args[1], 1);
    state.selected = Math.max(0, Math.min(state.selected, Math.max(0, state.items.length - 1)));
    return undefined;
  });
  runtime.registerNative(LIST, "deleteAll", "()V", (runtime_, args) => {
    const state = listOf(runtime_, args[0]);
    state.items.length = 0;
    state.flags.length = 0;
    state.images.length = 0;
    state.fonts!.length = 0;
    state.selected = 0;
    return undefined;
  });
  runtime.registerNative(LIST, "size", "()I", (runtime_, args) => listOf(runtime_, args[0]).items.length);
  runtime.registerNative(LIST, "getString", "(I)Ljava/lang/String;", (runtime_, args) => {
    const state = listOf(runtime_, args[0]);
    requireListIndex(runtime_, state, args[1], false, "List.getString");
    return runtime_.allocateString(state.items[args[1]] ?? "");
  });
  runtime.registerNative(LIST, "setString", "(ILjava/lang/String;)V", (runtime_, args) => {
    const state = listOf(runtime_, args[0]);
    requireListIndex(runtime_, state, args[1], false, "List.setString");
    state.items[args[1]] = requireListString(runtime_, args[2], "List.setString");
    return undefined;
  });
  runtime.registerNative(LIST, "getSelectedIndex", "()I", (runtime_, args) => {
    const state = listOf(runtime_, args[0]);
    if (state.items.length === 0) return -1;
    if (runtime_.getField(args[0], "__type") === 2) {
      return state.flags.findIndex(Boolean);
    }
    return Math.max(0, Math.min(state.selected, state.items.length - 1));
  });
  runtime.registerNative(LIST, "setSelectedIndex", "(I)V", (runtime_, args) => {
    const state = listOf(runtime_, args[0]);
    requireListIndex(runtime_, state, args[1], false, "List.setSelectedIndex");
    state.selected = args[1];
    // 旧式单参数 API 语义上就是「只选中这一项」，MULTIPLE 列表也按同样方式处理。
    state.flags = state.flags.map((_, index) => index === state.selected);
    return undefined;
  });
  runtime.registerNative(LIST, "setSelectedIndex", "(IZ)V", (runtime_, args) => {
    const state = listOf(runtime_, args[0]);
    requireListIndex(runtime_, state, args[1], false, "List.setSelectedIndex");
    const selected = args[2] !== 0;
    if (runtime_.getField(args[0], "__type") === 2) {
      state.flags[args[1]] = selected;
      if (selected) state.selected = args[1];
    } else if (selected) {
      state.selected = args[1];
      state.flags = state.flags.map((_, index) => index === state.selected);
    }
    return undefined;
  });
  runtime.registerNative(LIST, "set", "(ILjava/lang/String;Ljavax/microedition/lcdui/Image;)V", (runtime_, args) => {
    const state = listOf(runtime_, args[0]);
    requireListIndex(runtime_, state, args[1], false, "List.set");
    state.items[args[1]] = requireListString(runtime_, args[2], "List.set");
    state.images[args[1]] = args[3] ?? 0;
    return undefined;
  });
  runtime.registerNative(LIST, "isSelected", "(I)Z", (runtime_, args) => {
    const state = listOf(runtime_, args[0]);
    requireListIndex(runtime_, state, args[1], false, "List.isSelected");
    if (runtime_.getField(args[0], "__type") === 2) return state.flags[args[1]] ? 1 : 0;
    return state.selected === args[1] ? 1 : 0;
  });
  runtime.registerNative(LIST, "getImage", "(I)Ljavax/microedition/lcdui/Image;", (runtime_, args) => {
    const state = listOf(runtime_, args[0]);
    requireListIndex(runtime_, state, args[1], false, "List.getImage");
    return state.images[args[1]] ?? 0;
  });
  runtime.registerNative(LIST, "getFitPolicy", "()I", (runtime_, args) =>
    runtime_.getField(args[0], "__fitPolicy"),
  );
  runtime.registerNative(LIST, "setFitPolicy", "(I)V", (runtime_, args) => {
    if (args[1] !== 0 && args[1] !== 1 && args[1] !== 2) {
      throwJava("java/lang/IllegalArgumentException", `List.setFitPolicy 策略非法：${args[1]}`);
    }
    runtime_.setField(args[0], "__fitPolicy", args[1]);
    return undefined;
  });
  runtime.registerNative(LIST, "getFont", "(I)Ljavax/microedition/lcdui/Font;", (runtime_, args) => {
    const state = listOf(runtime_, args[0]);
    requireListIndex(runtime_, state, args[1], false, "List.getFont");
    return state.fonts![args[1]] ?? defaultFontHandle();
  });
  runtime.registerNative(LIST, "setFont", "(ILjavax/microedition/lcdui/Font;)V", (runtime_, args) => {
    const state = listOf(runtime_, args[0]);
    requireListIndex(runtime_, state, args[1], false, "List.setFont");
    state.fonts![args[1]] = args[2] === 0 ? undefined : args[2];
    return undefined;
  });
  runtime.registerNative(LIST, "setSelectCommand", "(Ljavax/microedition/lcdui/Command;)V", (runtime_, args) => {
    runtime_.setField(args[0], "__selectCommand", args[1]);
    if (args[1] !== 0 && args[1] !== selectCommand) {
      host.addCommand(args[0], args[1], runtime_.getField(args[1], "__priority"));
    }
    return undefined;
  });
  runtime.registerNative(LIST, "removeCommand", `(L${COMMAND};)V`, (runtime_, args) => {
    if (args[1] === 0) return undefined;
    host.removeCommand(args[0], args[1]);
    if (runtime_.getField(args[0], "__selectCommand") === args[1]) {
      runtime_.setField(args[0], "__selectCommand", 0);
    }
    return undefined;
  });
  runtime.registerNative(LIST, "getSelectedFlags", "([Z)I", (runtime_, args) => {
    const state = listOf(runtime_, args[0]);
    if (args[1] === 0) throwJava("java/lang/NullPointerException", "List.getSelectedFlags 数组为 null");
    const array = runtime_.arrayAt(args[1]);
    if (array.values.length < state.items.length) {
      throwJava("java/lang/IllegalArgumentException", "List.getSelectedFlags 数组长度不足");
    }
    let count = 0;
    const multiple = runtime_.getField(args[0], "__type") === 2;
    for (let i = 0; i < array.values.length; i += 1) {
      const chosen = i < state.items.length && (multiple ? state.flags[i] : i === state.selected);
      array.values[i] = chosen ? 1 : 0;
      if (chosen) count += 1;
    }
    return count;
  });
  runtime.registerNative(LIST, "setSelectedFlags", "([Z)V", (runtime_, args) => {
    const state = listOf(runtime_, args[0]);
    if (args[1] === 0) throwJava("java/lang/NullPointerException", "List.setSelectedFlags 数组为 null");
    const array = runtime_.arrayAt(args[1]);
    if (array.values.length < state.items.length) {
      throwJava("java/lang/IllegalArgumentException", "List.setSelectedFlags 数组长度不足");
    }
    const multiple = runtime_.getField(args[0], "__type") === 2;
    const next = state.items.map((_, index) => (array.values[index] ?? 0) !== 0);
    if (multiple) {
      state.flags = next;
      const first = next.findIndex(Boolean);
      if (first >= 0) state.selected = first;
    } else {
      const first = next.findIndex(Boolean);
      state.selected = first >= 0 ? first : 0;
      state.flags = state.items.map((_, index) => index === state.selected);
    }
    return undefined;
  });
  runtime.registerNative(LIST, "getType", "()I", (runtime_, args) =>
    runtime_.getField(args[0], "__type"),
  );

  // ---- Item / Form --------------------------------------------------------
  const LAYOUT_VALID_MASK = 0x7f33;
  const validateLayout = (layout: number): void => {
    if (!Number.isInteger(layout) || (layout & ~LAYOUT_VALID_MASK) !== 0) {
      throwJava("java/lang/IllegalArgumentException", `非法的 Item 布局指令：${layout}`);
    }
  };
  const validateAppearance = (appearance: number): void => {
    if (appearance !== 0 && appearance !== 1 && appearance !== 2) {
      throwJava("java/lang/IllegalArgumentException", `非法的外观模式：${appearance}`);
    }
  };
  runtime.registerNative(ITEM, "<init>", "()V", (runtime_, args) => {
    runtime_.setField(args[0], "__label", 0);
    runtime_.setField(args[0], "__layout", 0);
    runtime_.setField(args[0], "__prefWidth", -1);
    runtime_.setField(args[0], "__prefHeight", -1);
    runtime_.setField(args[0], "__minWidth", 0);
    runtime_.setField(args[0], "__minHeight", 0);
    return undefined;
  });
  runtime.registerNative(ITEM, "<init>", "(Ljava/lang/String;)V", (runtime_, args) => {
    runtime_.setField(args[0], "__label", args[1]);
    runtime_.setField(args[0], "__layout", 0);
    runtime_.setField(args[0], "__prefWidth", -1);
    runtime_.setField(args[0], "__prefHeight", -1);
    runtime_.setField(args[0], "__minWidth", 0);
    runtime_.setField(args[0], "__minHeight", 0);
    return undefined;
  });
  runtime.registerNative(ITEM, "getLabel", "()Ljava/lang/String;", (runtime_, args) =>
    runtime_.getField(args[0], "__label"),
  );
  runtime.registerNative(ITEM, "setLabel", "(Ljava/lang/String;)V", (runtime_, args) => {
    runtime_.setField(args[0], "__label", args[1]);
    return undefined;
  });
  runtime.registerNative(ITEM, "getLayout", "()I", (runtime_, args) =>
    runtime_.getField(args[0], "__layout"),
  );
  runtime.registerNative(ITEM, "setLayout", "(I)V", (runtime_, args) => {
    validateLayout(args[1]);
    runtime_.setField(args[0], "__layout", args[1]);
    return undefined;
  });
  runtime.registerNative(ITEM, "setPreferredSize", "(II)V", (runtime_, args) => {
    if (args[1] < -1 || args[2] < -1) {
      throwJava("java/lang/IllegalArgumentException", "Item.setPreferredSize 尺寸不能小于 -1");
    }
    runtime_.setField(args[0], "__prefWidth", args[1]);
    runtime_.setField(args[0], "__prefHeight", args[2]);
    return undefined;
  });
  runtime.registerNative(ITEM, "getPreferredWidth", "()I", (runtime_, args) => {
    const pref = runtime_.getField(args[0], "__prefWidth");
    if (pref >= 0) return pref;
    return runtime_.getField(args[0], "__minWidth");
  });
  runtime.registerNative(ITEM, "getPreferredHeight", "()I", (runtime_, args) => {
    const pref = runtime_.getField(args[0], "__prefHeight");
    if (pref >= 0) return pref;
    return runtime_.getField(args[0], "__minHeight");
  });
  runtime.registerNative(ITEM, "getMinimumWidth", "()I", (runtime_, args) =>
    runtime_.getField(args[0], "__minWidth"),
  );
  runtime.registerNative(ITEM, "getMinimumHeight", "()I", (runtime_, args) =>
    runtime_.getField(args[0], "__minHeight"),
  );
  runtime.registerNative(ITEM, "setDefaultCommand", `(L${COMMAND};)V`, (runtime_, args) => {
    runtime_.setField(args[0], "__defaultCommand", args[1]);
    return undefined;
  });

  const initStringItem = (runtime_: Runtime, handle: number, label: number, text: number, appearance: number): void => {
    validateAppearance(appearance);
    runtime_.setField(handle, "__label", label);
    runtime_.setField(handle, "__text", text);
    runtime_.setField(handle, "__appearance", appearance);
    runtime_.setField(handle, "__layout", 0);
    runtime_.setField(handle, "__prefWidth", -1);
    runtime_.setField(handle, "__prefHeight", -1);
    runtime_.setField(handle, "__minWidth", 0);
    runtime_.setField(handle, "__minHeight", 0);
  };
  runtime.registerNative(STRING_ITEM, "<init>", "(Ljava/lang/String;Ljava/lang/String;)V", (runtime_, args) => {
    initStringItem(runtime_, args[0], args[1], args[2], 0);
    return undefined;
  });
  runtime.registerNative(
    STRING_ITEM,
    "<init>",
    "(Ljava/lang/String;Ljava/lang/String;I)V",
    (runtime_, args) => {
      initStringItem(runtime_, args[0], args[1], args[2], args[3]);
      return undefined;
    },
  );
  runtime.registerNative(STRING_ITEM, "getText", "()Ljava/lang/String;", (runtime_, args) =>
    runtime_.getField(args[0], "__text"),
  );
  runtime.registerNative(STRING_ITEM, "setText", "(Ljava/lang/String;)V", (runtime_, args) => {
    runtime_.setField(args[0], "__text", args[1]);
    return undefined;
  });
  runtime.registerNative(STRING_ITEM, "getAppearanceMode", "()I", (runtime_, args) =>
    runtime_.getField(args[0], "__appearance"),
  );
  runtime.registerNative(STRING_ITEM, "setFont", `(L${FONT};)V`, (runtime_, args) => {
    runtime_.setField(args[0], "__font", args[1]);
    return undefined;
  });
  runtime.registerNative(STRING_ITEM, "getFont", `()L${FONT};`, (runtime_, args) =>
    runtime_.getField(args[0], "__font") || defaultFontHandle(),
  );

  const initImageItem = (
    runtime_: Runtime,
    handle: number,
    label: number,
    image: number,
    layout: number,
    alt: number,
    appearance: number,
  ): void => {
    validateLayout(layout);
    validateAppearance(appearance);
    runtime_.setField(handle, "__label", label);
    runtime_.setField(handle, "__image", image);
    runtime_.setField(handle, "__layout", layout);
    runtime_.setField(handle, "__alt", alt);
    runtime_.setField(handle, "__appearance", appearance);
    runtime_.setField(handle, "__prefWidth", -1);
    runtime_.setField(handle, "__prefHeight", -1);
    runtime_.setField(handle, "__minWidth", 0);
    runtime_.setField(handle, "__minHeight", 0);
  };
  runtime.registerNative(
    IMAGE_ITEM,
    "<init>",
    "(Ljava/lang/String;Ljavax/microedition/lcdui/Image;ILjava/lang/String;)V",
    (runtime_, args) => {
      initImageItem(runtime_, args[0], args[1], args[2], args[3], args[4], 0);
      return undefined;
    },
  );
  runtime.registerNative(
    IMAGE_ITEM,
    "<init>",
    "(Ljava/lang/String;Ljavax/microedition/lcdui/Image;ILjava/lang/String;I)V",
    (runtime_, args) => {
      initImageItem(runtime_, args[0], args[1], args[2], args[3], args[4], args[5]);
      return undefined;
    },
  );
  runtime.registerNative(IMAGE_ITEM, "getImage", "()Ljavax/microedition/lcdui/Image;", (runtime_, args) =>
    runtime_.getField(args[0], "__image"),
  );
  runtime.registerNative(IMAGE_ITEM, "setImage", "(Ljavax/microedition/lcdui/Image;)V", (runtime_, args) => {
    runtime_.setField(args[0], "__image", args[1]);
    return undefined;
  });
  runtime.registerNative(IMAGE_ITEM, "getAltText", "()Ljava/lang/String;", (runtime_, args) =>
    runtime_.getField(args[0], "__alt"),
  );
  runtime.registerNative(IMAGE_ITEM, "setAltText", "(Ljava/lang/String;)V", (runtime_, args) => {
    runtime_.setField(args[0], "__alt", args[1]);
    return undefined;
  });
  runtime.registerNative(IMAGE_ITEM, "getAppearanceMode", "()I", (runtime_, args) =>
    runtime_.getField(args[0], "__appearance"),
  );
  runtime.registerNative(IMAGE_ITEM, "getLayout", "()I", (runtime_, args) =>
    runtime_.getField(args[0], "__layout"),
  );
  runtime.registerNative(IMAGE_ITEM, "setLayout", "(I)V", (runtime_, args) => {
    validateLayout(args[1]);
    runtime_.setField(args[0], "__layout", args[1]);
    return undefined;
  });

  runtime.registerNative(
    TEXT_FIELD,
    "<init>",
    "(Ljava/lang/String;Ljava/lang/String;II)V",
    (runtime_, args) => {
      const constraints = args[4];
      validateTextConstraints(constraints);
      if (args[3] <= 0) {
        throwJava("java/lang/IllegalArgumentException", `TextField：maxSize 必须大于 0（${args[3]}）`);
      }
      const text = args[2] === 0 ? "" : runtime_.stringAt(args[2]);
      requireTextInput(text, args[3], constraints, "TextField");
      runtime_.setField(args[0], "__label", args[1]);
      runtime_.setField(args[0], "__text", runtime_.allocateString(text));
      runtime_.setField(args[0], "__maxSize", args[3]);
      runtime_.setField(args[0], "__constraints", constraints);
      return undefined;
    },
  );
  runtime.registerNative(TEXT_FIELD, "getString", "()Ljava/lang/String;", (runtime_, args) =>
    runtime_.getField(args[0], "__text"),
  );
  runtime.registerNative(TEXT_FIELD, "setString", "(Ljava/lang/String;)V", (runtime_, args) => {
    const text = args[1] === 0 ? "" : runtime_.stringAt(args[1]);
    assignTextContents(runtime_, args[0], text, "TextField.setString");
    return undefined;
  });
  runtime.registerNative(TEXT_FIELD, "size", "()I", (runtime_, args) =>
    textBoxTextOf(runtime_, args[0]).length,
  );
  runtime.registerNative(TEXT_FIELD, "getMaxSize", "()I", (runtime_, args) =>
    runtime_.getField(args[0], "__maxSize"),
  );
  runtime.registerNative(TEXT_FIELD, "setMaxSize", "(I)I", (runtime_, args) =>
    setTextMaxSize(runtime_, args[0], args[1], "TextField.setMaxSize"),
  );
  runtime.registerNative(TEXT_FIELD, "getConstraints", "()I", (runtime_, args) =>
    runtime_.getField(args[0], "__constraints"),
  );
  runtime.registerNative(TEXT_FIELD, "setConstraints", "(I)V", (runtime_, args) => {
    setTextConstraints(runtime_, args[0], args[1]);
    return undefined;
  });
  runtime.registerNative(TEXT_FIELD, "getChars", "([C)I", (runtime_, args) =>
    textGetChars(runtime_, args[0], args[1], "TextField.getChars"),
  );
  runtime.registerNative(TEXT_FIELD, "setChars", "([CII)V", (runtime_, args) => {
    if (args[1] === 0) {
      assignTextContents(runtime_, args[0], "", "TextField.setChars");
      return undefined;
    }
    const values = runtime_.arrayAt(args[1]).values;
    const offset = args[2];
    const length = args[3];
    if (offset < 0 || length < 0 || offset > values.length - length) {
      throwJava("java/lang/ArrayIndexOutOfBoundsException", "TextField.setChars 区间越界");
    }
    let text = "";
    for (let i = 0; i < length; i += 1) text += String.fromCharCode(values[offset + i] ?? 0);
    assignTextContents(runtime_, args[0], text, "TextField.setChars");
    return undefined;
  });
  runtime.registerNative(TEXT_FIELD, "insert", "(Ljava/lang/String;I)V", (runtime_, args) => {
    if (args[1] === 0) throwJava("java/lang/NullPointerException", "TextField.insert 的 src 为 null");
    textInsertString(runtime_, args[0], runtime_.stringAt(args[1]), args[2], "TextField.insert");
    return undefined;
  });
  runtime.registerNative(TEXT_FIELD, "insert", "([CIII)V", (runtime_, args) => {
    textInsertChars(runtime_, args[0], args[1], args[2], args[3], args[4], "TextField.insert");
    return undefined;
  });
  runtime.registerNative(TEXT_FIELD, "delete", "(II)V", (runtime_, args) => {
    textDelete(runtime_, args[0], args[1], args[2], "TextField.delete");
    return undefined;
  });
  runtime.registerNative(TEXT_FIELD, "getCaretPosition", "()I", (runtime_, args) =>
    textBoxTextOf(runtime_, args[0]).length,
  );
  runtime.registerNative(TEXT_FIELD, "setInitialInputMode", "(Ljava/lang/String;)V", () => undefined);

  interface ChoiceState {
    items: string[];
    selected: number;
    flags: boolean[];
    images: number[];
    fonts: Array<number | undefined>;
    fitPolicy: number;
    selectCommand: number;
  }
  const choiceOf = (runtime_: Runtime, handle: number): ChoiceState =>
    runtime_.hostAt<ChoiceState>(handle);
  const requireChoiceIndex = (
    _runtime: Runtime,
    state: ChoiceState,
    index: number,
    allowEnd: boolean,
    what: string,
  ): void => {
    if (!Number.isInteger(index) || index < 0 || index > state.items.length - (allowEnd ? 0 : 1)) {
      throwJava(
        "java/lang/IndexOutOfBoundsException",
        `${what} 下标越界：${index} / ${state.items.length}`,
      );
    }
  };
  /** 维护选中游标与 flags 的一致性（EXCLUSIVE/POPUP 只有一个选中项）。 */
  const normalizeChoice = (runtime_: Runtime, handle: number, state: ChoiceState): void => {
    if (state.items.length === 0) {
      state.selected = 0;
      state.flags = [];
      return;
    }
    state.selected = Math.max(0, Math.min(state.selected, state.items.length - 1));
    if (runtime_.getField(handle, "__type") !== 2) {
      state.flags = state.items.map((_, index) => index === state.selected);
    }
  };
  runtime.registerNative(CHOICE_GROUP, "<init>", "(Ljava/lang/String;I)V", (runtime_, args) => {
    const type = args[2];
    if (type !== 1 && type !== 2 && type !== 4) {
      throwJava("java/lang/IllegalArgumentException", `ChoiceGroup 类型非法：${type}`);
    }
    runtime_.setField(args[0], "__label", args[1]);
    runtime_.setField(args[0], "__type", type);
    runtime_.setHost(args[0], {
      items: [],
      selected: 0,
      flags: [],
      images: [],
      fonts: [],
      fitPolicy: 0,
      selectCommand: 0,
    } satisfies ChoiceState);
    return undefined;
  });
  runtime.registerNative(
    CHOICE_GROUP,
    "<init>",
    "(Ljava/lang/String;I[Ljava/lang/String;[Ljavax/microedition/lcdui/Image;)V",
    (runtime_, args) => {
      const type = args[2];
      if (type !== 1 && type !== 2 && type !== 4) {
        throwJava("java/lang/IllegalArgumentException", `ChoiceGroup 类型非法：${type}`);
      }
      if (args[3] === 0) throwJava("java/lang/NullPointerException", "ChoiceGroup 的 stringElements 为 null");
      const stringArray = runtime_.arrayAt(args[3]).values;
      const imageArray = args[4] === 0 ? undefined : runtime_.arrayAt(args[4]).values;
      if (imageArray && imageArray.length !== stringArray.length) {
        throwJava("java/lang/IllegalArgumentException", "ChoiceGroup 的字符串与图片数组长度不一致");
      }
      const items = stringArray.map((handle, index) => {
        if (handle === 0) throwJava("java/lang/NullPointerException", `ChoiceGroup 第 ${index} 项字符串为 null`);
        return runtime_.stringAt(handle);
      });
      runtime_.setField(args[0], "__label", args[1]);
      runtime_.setField(args[0], "__type", type);
      runtime_.setHost(args[0], {
        items,
        selected: 0,
        flags: items.map(() => false),
        images: items.map((_, index) => imageArray?.[index] ?? 0),
        fonts: items.map(() => undefined),
        fitPolicy: 0,
        selectCommand: 0,
      } satisfies ChoiceState);
      normalizeChoice(runtime_, args[0], choiceOf(runtime_, args[0]));
      return undefined;
    },
  );
  runtime.registerNative(
    CHOICE_GROUP,
    "append",
    "(Ljava/lang/String;Ljavax/microedition/lcdui/Image;)I",
    (runtime_, args) => {
      const state = choiceOf(runtime_, args[0]);
      if (args[1] === 0) throwJava("java/lang/NullPointerException", "ChoiceGroup.append 的字符串为 null");
      state.items.push(runtime_.stringAt(args[1]));
      state.flags.push(false);
      state.images.push(args[2]);
      state.fonts.push(undefined);
      normalizeChoice(runtime_, args[0], state);
      return state.items.length - 1;
    },
  );
  runtime.registerNative(
    CHOICE_GROUP,
    "insert",
    "(ILjava/lang/String;Ljavax/microedition/lcdui/Image;)V",
    (runtime_, args) => {
      const state = choiceOf(runtime_, args[0]);
      requireChoiceIndex(runtime_, state, args[1], true, "ChoiceGroup.insert");
      if (args[2] === 0) throwJava("java/lang/NullPointerException", "ChoiceGroup.insert 的字符串为 null");
      const previousLength = state.items.length;
      state.items.splice(args[1], 0, runtime_.stringAt(args[2]));
      state.flags.splice(args[1], 0, false);
      state.images.splice(args[1], 0, args[3]);
      state.fonts.splice(args[1], 0, undefined);
      if (previousLength > 0 && args[1] <= state.selected) state.selected += 1;
      normalizeChoice(runtime_, args[0], state);
      return undefined;
    },
  );
  runtime.registerNative(CHOICE_GROUP, "delete", "(I)V", (runtime_, args) => {
    const state = choiceOf(runtime_, args[0]);
    requireChoiceIndex(runtime_, state, args[1], false, "ChoiceGroup.delete");
    state.items.splice(args[1], 1);
    state.flags.splice(args[1], 1);
    state.images.splice(args[1], 1);
    state.fonts.splice(args[1], 1);
    if (args[1] < state.selected) state.selected -= 1;
    normalizeChoice(runtime_, args[0], state);
    return undefined;
  });
  runtime.registerNative(CHOICE_GROUP, "deleteAll", "()V", (runtime_, args) => {
    const state = choiceOf(runtime_, args[0]);
    state.items.length = 0;
    state.flags.length = 0;
    state.images.length = 0;
    state.fonts.length = 0;
    state.selected = 0;
    return undefined;
  });
  runtime.registerNative(CHOICE_GROUP, "size", "()I", (runtime_, args) =>
    choiceOf(runtime_, args[0]).items.length,
  );
  runtime.registerNative(CHOICE_GROUP, "getString", "(I)Ljava/lang/String;", (runtime_, args) => {
    const state = choiceOf(runtime_, args[0]);
    requireChoiceIndex(runtime_, state, args[1], false, "ChoiceGroup.getString");
    return runtime_.allocateString(state.items[args[1]] ?? "");
  });
  runtime.registerNative(CHOICE_GROUP, "setString", "(ILjava/lang/String;)V", (runtime_, args) => {
    const state = choiceOf(runtime_, args[0]);
    requireChoiceIndex(runtime_, state, args[1], false, "ChoiceGroup.setString");
    if (args[2] === 0) throwJava("java/lang/NullPointerException", "ChoiceGroup.setString 的字符串为 null");
    state.items[args[1]] = runtime_.stringAt(args[2]);
    return undefined;
  });
  runtime.registerNative(CHOICE_GROUP, "getSelectedIndex", "()I", (runtime_, args) => {
    const state = choiceOf(runtime_, args[0]);
    if (runtime_.getField(args[0], "__type") === 2) {
      return state.flags.findIndex(Boolean);
    }
    return state.items.length === 0 ? -1 : state.selected;
  });
  runtime.registerNative(CHOICE_GROUP, "setSelectedIndex", "(I)V", (runtime_, args) => {
    const state = choiceOf(runtime_, args[0]);
    requireChoiceIndex(runtime_, state, args[1], false, "ChoiceGroup.setSelectedIndex");
    state.selected = args[1];
    state.flags = state.items.map((_, index) => index === state.selected);
    return undefined;
  });
  runtime.registerNative(CHOICE_GROUP, "setSelectedIndex", "(IZ)V", (runtime_, args) => {
    const state = choiceOf(runtime_, args[0]);
    requireChoiceIndex(runtime_, state, args[1], false, "ChoiceGroup.setSelectedIndex");
    const selected = args[2] !== 0;
    const type = runtime_.getField(args[0], "__type");
    if (type === 2) {
      state.flags[args[1]] = selected;
      if (selected) state.selected = args[1];
    } else if (selected) {
      state.selected = args[1];
      state.flags = state.items.map((_, index) => index === state.selected);
    }
    return undefined;
  });
  runtime.registerNative(
    CHOICE_GROUP,
    "isSelected",
    "(I)Z",
    (runtime_, args) => {
      const state = choiceOf(runtime_, args[0]);
      requireChoiceIndex(runtime_, state, args[1], false, "ChoiceGroup.isSelected");
      const type = runtime_.getField(args[0], "__type");
      if (type === 2) return state.flags[args[1]] ? 1 : 0;
      return state.selected === args[1] ? 1 : 0;
    },
  );
  runtime.registerNative(CHOICE_GROUP, "setSelectedFlags", "([Z)V", (runtime_, args) => {
    const state = choiceOf(runtime_, args[0]);
    if (args[1] === 0) throwJava("java/lang/NullPointerException", "ChoiceGroup.setSelectedFlags 数组为 null");
    const array = runtime_.arrayAt(args[1]);
    if (array.values.length < state.items.length) {
      throwJava("java/lang/IllegalArgumentException", "ChoiceGroup.setSelectedFlags 数组长度不足");
    }
    const type = runtime_.getField(args[0], "__type");
    const next = state.items.map((_, index) => (array.values[index] ?? 0) !== 0);
    if (type === 2) {
      state.flags = next;
      const first = next.findIndex(Boolean);
      state.selected = first >= 0 ? first : 0;
    } else {
      const first = next.findIndex(Boolean);
      state.selected = first >= 0 ? first : 0;
      state.flags = state.items.map((_, index) => index === state.selected);
    }
    return undefined;
  });
  runtime.registerNative(CHOICE_GROUP, "getSelectedFlags", "([Z)I", (runtime_, args) => {
    const state = choiceOf(runtime_, args[0]);
    if (args[1] === 0) throwJava("java/lang/NullPointerException", "ChoiceGroup.getSelectedFlags 数组为 null");
    const array = runtime_.arrayAt(args[1]);
    if (array.values.length < state.items.length) {
      throwJava("java/lang/IllegalArgumentException", "ChoiceGroup.getSelectedFlags 数组长度不足");
    }
    const type = runtime_.getField(args[0], "__type");
    let count = 0;
    for (let i = 0; i < array.values.length; i += 1) {
      const chosen = i < state.items.length && (type === 2 ? Boolean(state.flags[i]) : i === state.selected);
      array.values[i] = chosen ? 1 : 0;
      if (chosen) count += 1;
    }
    return count;
  });
  runtime.registerNative(CHOICE_GROUP, "getType", "()I", (runtime_, args) =>
    runtime_.getField(args[0], "__type"),
  );
  runtime.registerNative(CHOICE_GROUP, "set", "(ILjava/lang/String;Ljavax/microedition/lcdui/Image;)V", (runtime_, args) => {
    const state = choiceOf(runtime_, args[0]);
    requireChoiceIndex(runtime_, state, args[1], false, "ChoiceGroup.set");
    if (args[2] === 0) throwJava("java/lang/NullPointerException", "ChoiceGroup.set 的字符串为 null");
    state.items[args[1]] = runtime_.stringAt(args[2]);
    state.images[args[1]] = args[3];
    return undefined;
  });
  runtime.registerNative(CHOICE_GROUP, "getImage", "(I)Ljavax/microedition/lcdui/Image;", (runtime_, args) => {
    const state = choiceOf(runtime_, args[0]);
    requireChoiceIndex(runtime_, state, args[1], false, "ChoiceGroup.getImage");
    return state.images[args[1]] ?? 0;
  });
  runtime.registerNative(CHOICE_GROUP, "getFitPolicy", "()I", (runtime_, args) =>
    choiceOf(runtime_, args[0]).fitPolicy,
  );
  runtime.registerNative(CHOICE_GROUP, "setFitPolicy", "(I)V", (runtime_, args) => {
    if (args[1] !== 0 && args[1] !== 1 && args[1] !== 2) {
      throwJava("java/lang/IllegalArgumentException", `ChoiceGroup.setFitPolicy 策略非法：${args[1]}`);
    }
    choiceOf(runtime_, args[0]).fitPolicy = args[1];
    return undefined;
  });
  runtime.registerNative(CHOICE_GROUP, "getFont", "(I)Ljavax/microedition/lcdui/Font;", (runtime_, args) => {
    const state = choiceOf(runtime_, args[0]);
    requireChoiceIndex(runtime_, state, args[1], false, "ChoiceGroup.getFont");
    return state.fonts[args[1]] ?? defaultFontHandle();
  });
  runtime.registerNative(CHOICE_GROUP, "setFont", "(ILjavax/microedition/lcdui/Font;)V", (runtime_, args) => {
    const state = choiceOf(runtime_, args[0]);
    requireChoiceIndex(runtime_, state, args[1], false, "ChoiceGroup.setFont");
    state.fonts[args[1]] = args[2] === 0 ? undefined : args[2];
    return undefined;
  });
  runtime.registerNative(CHOICE_GROUP, "setSelectCommand", "(Ljavax/microedition/lcdui/Command;)V", (runtime_, args) => {
    const state = choiceOf(runtime_, args[0]);
    state.selectCommand = args[1];
    runtime_.setField(args[0], "__selectCommand", args[1]);
    return undefined;
  });

  const validateDateMode = (mode: number): void => {
    if (mode !== 1 && mode !== 2 && mode !== 3) {
      throwJava("java/lang/IllegalArgumentException", `DateField 模式非法：${mode}`);
    }
  };
  const initDateField = (runtime_: Runtime, handle: number, label: number, mode: number, zone: number): void => {
    validateDateMode(mode);
    runtime_.setField(handle, "__label", label);
    runtime_.setField(handle, "__mode", mode);
    runtime_.setField(handle, "__date", 0);
    runtime_.setField(handle, "__timezone", zone);
    runtime_.setField(handle, "__layout", 0);
    runtime_.setField(handle, "__prefWidth", -1);
    runtime_.setField(handle, "__prefHeight", -1);
    runtime_.setField(handle, "__minWidth", 0);
    runtime_.setField(handle, "__minHeight", 0);
  };
  runtime.registerNative(DATE_FIELD, "<init>", "(Ljava/lang/String;I)V", (runtime_, args) => {
    initDateField(runtime_, args[0], args[1], args[2], 0);
    return undefined;
  });
  runtime.registerNative(DATE_FIELD, "<init>", "(Ljava/lang/String;ILjava/util/TimeZone;)V", (runtime_, args) => {
    initDateField(runtime_, args[0], args[1], args[2], args[3]);
    return undefined;
  });
  runtime.registerNative(DATE_FIELD, "getDate", "()Ljava/util/Date;", (runtime_, args) =>
    runtime_.getField(args[0], "__date"),
  );
  runtime.registerNative(DATE_FIELD, "setDate", "(Ljava/util/Date;)V", (runtime_, args) => {
    runtime_.setField(args[0], "__date", args[1]);
    return undefined;
  });
  runtime.registerNative(DATE_FIELD, "getInputMode", "()I", (runtime_, args) =>
    runtime_.getField(args[0], "__mode"),
  );
  runtime.registerNative(DATE_FIELD, "setInputMode", "(I)V", (runtime_, args) => {
    validateDateMode(args[1]);
    runtime_.setField(args[0], "__mode", args[1]);
    return undefined;
  });

  const validateGaugeMax = (interactive: boolean, maxValue: number): void => {
    if (interactive) {
      if (maxValue <= 0) throwJava("java/lang/IllegalArgumentException", `交互式 Gauge 的 maxValue 必须为正：${maxValue}`);
    } else if (maxValue <= 0 && maxValue !== -1) {
      throwJava("java/lang/IllegalArgumentException", `非交互式 Gauge 的 maxValue 非法：${maxValue}`);
    }
  };
  const isIndefiniteState = (value: number): boolean =>
    value === 0 || value === 1 || value === 2 || value === 3;
  runtime.registerNative(GAUGE, "<init>", "(Ljava/lang/String;ZII)V", (runtime_, args) => {
    const interactive = args[2] !== 0;
    const maxValue = args[3];
    let initialValue = args[4];
    validateGaugeMax(interactive, maxValue);
    if (maxValue === -1) {
      if (isIndefiniteState(initialValue) === false) {
        throwJava("java/lang/IllegalArgumentException", `无限 Gauge 的初始状态非法：${initialValue}`);
      }
    } else {
      initialValue = Math.max(0, Math.min(initialValue, maxValue));
    }
    runtime_.setField(args[0], "__label", args[1]);
    runtime_.setField(args[0], "__interactive", interactive ? 1 : 0);
    runtime_.setField(args[0], "__maxValue", maxValue);
    runtime_.setField(args[0], "__value", initialValue);
    runtime_.setField(args[0], "__layout", 0);
    runtime_.setField(args[0], "__prefWidth", -1);
    runtime_.setField(args[0], "__prefHeight", -1);
    runtime_.setField(args[0], "__minWidth", 0);
    runtime_.setField(args[0], "__minHeight", 0);
    return undefined;
  });
  runtime.registerNative(GAUGE, "getValue", "()I", (runtime_, args) =>
    runtime_.getField(args[0], "__value"),
  );
  runtime.registerNative(GAUGE, "setValue", "(I)V", (runtime_, args) => {
    const max = runtime_.getField(args[0], "__maxValue");
    if (max === -1) {
      if (!isIndefiniteState(args[1])) {
        throwJava("java/lang/IllegalArgumentException", `无限 Gauge 的取值非法：${args[1]}`);
      }
      runtime_.setField(args[0], "__value", args[1]);
    } else {
      runtime_.setField(args[0], "__value", Math.max(0, Math.min(args[1], max)));
    }
    return undefined;
  });
  runtime.registerNative(GAUGE, "getMaxValue", "()I", (runtime_, args) =>
    runtime_.getField(args[0], "__maxValue"),
  );
  runtime.registerNative(GAUGE, "setMaxValue", "(I)V", (runtime_, args) => {
    const interactive = runtime_.getField(args[0], "__interactive") !== 0;
    const newMax = args[1];
    validateGaugeMax(interactive, newMax);
    const oldMax = runtime_.getField(args[0], "__maxValue");
    let value = runtime_.getField(args[0], "__value");
    if (newMax > 0) {
      if (oldMax === -1) value = 0;
      else value = Math.min(value, newMax);
    } else if (newMax === -1) {
      if (oldMax !== -1) value = 0;
    }
    runtime_.setField(args[0], "__maxValue", newMax);
    runtime_.setField(args[0], "__value", value);
    return undefined;
  });
  runtime.registerNative(GAUGE, "isInteractive", "()Z", (runtime_, args) =>
    runtime_.getField(args[0], "__interactive"),
  );

  const validateSpacerSize = (width: number, height: number): void => {
    if (width < 0 || height < 0) {
      throwJava("java/lang/IllegalArgumentException", `Spacer 尺寸不能为负：${width}×${height}`);
    }
  };
  runtime.registerNative(SPACER, "<init>", "(II)V", (runtime_, args) => {
    validateSpacerSize(args[1], args[2]);
    runtime_.setField(args[0], "__label", 0);
    runtime_.setField(args[0], "__layout", 0);
    runtime_.setField(args[0], "__minWidth", args[1]);
    runtime_.setField(args[0], "__minHeight", args[2]);
    runtime_.setField(args[0], "__prefWidth", -1);
    runtime_.setField(args[0], "__prefHeight", -1);
    return undefined;
  });
  runtime.registerNative(SPACER, "setMinimumSize", "(II)V", (runtime_, args) => {
    validateSpacerSize(args[1], args[2]);
    runtime_.setField(args[0], "__minWidth", args[1]);
    runtime_.setField(args[0], "__minHeight", args[2]);
    return undefined;
  });
  runtime.registerNative(SPACER, "getMinimumWidth", "()I", (runtime_, args) =>
    runtime_.getField(args[0], "__minWidth"),
  );
  runtime.registerNative(SPACER, "getMinimumHeight", "()I", (runtime_, args) =>
    runtime_.getField(args[0], "__minHeight"),
  );
  runtime.registerNative(SPACER, "setLabel", "(Ljava/lang/String;)V", () => {
    throwJava("java/lang/IllegalStateException", "Spacer 的 label 只能为 null");
    return undefined;
  });
  runtime.registerNative(SPACER, "addCommand", `(L${COMMAND};)V`, () => {
    throwJava("java/lang/IllegalStateException", "Spacer 不支持 Command");
    return undefined;
  });

  interface FormState {
    items: number[];
    scroll: number;
    focus: number;
  }
  const formOf = (runtime_: Runtime, handle: number): FormState =>
    runtime_.hostAt<FormState>(handle);
  const requireFormIndex = (
    _runtime: Runtime,
    state: FormState,
    index: number,
    allowEnd: boolean,
    what: string,
  ): void => {
    if (!Number.isInteger(index) || index < 0 || index > state.items.length - (allowEnd ? 0 : 1)) {
      throwJava(
        "java/lang/IndexOutOfBoundsException",
        `${what} 下标越界：${index} / ${state.items.length}`,
      );
    }
  };
  const requireAttachableItem = (
    runtime_: Runtime,
    item: number,
    form: number,
    allowSame = false,
  ): void => {
    if (item === 0) throwJava("java/lang/NullPointerException", "Form 的 Item 为 null");
    const owner = runtime_.getField(item, "__form");
    if (owner !== 0 && !(allowSame && owner === form)) {
      throwJava("java/lang/IllegalStateException", "Item 已经属于另一个 Form");
    }
  };
  runtime.registerNative(FORM, "<init>", "(Ljava/lang/String;)V", (runtime_, args) => {
    runtime_.setField(args[0], "__title", args[1]);
    runtime_.setField(args[0], "__layout", 0);
    runtime_.setHost(args[0], { items: [] as number[], scroll: 0, focus: 0 } satisfies FormState);
    return undefined;
  });
  runtime.registerNative(FORM, "<init>", "(Ljava/lang/String;[Ljavax/microedition/lcdui/Item;)V", (runtime_, args) => {
    runtime_.setField(args[0], "__title", args[1]);
    runtime_.setField(args[0], "__layout", 0);
    const state: FormState = { items: [], scroll: 0, focus: 0 };
    runtime_.setHost(args[0], state);
    if (args[2] !== 0) {
      const values = runtime_.arrayAt(args[2]).values;
      for (const item of values) {
        requireAttachableItem(runtime_, item, args[0]);
        state.items.push(item);
        runtime_.setField(item, "__form", args[0]);
      }
    }
    return undefined;
  });
  runtime.registerNative(FORM, "append", `(L${ITEM};)I`, (runtime_, args) => {
    const state = formOf(runtime_, args[0]);
    requireAttachableItem(runtime_, args[1], args[0]);
    state.items.push(args[1]);
    runtime_.setField(args[1], "__form", args[0]);
    return state.items.length - 1;
  });
  runtime.registerNative(FORM, "append", "(Ljava/lang/String;)I", (runtime_, args) => {
    const state = formOf(runtime_, args[0]);
    const item = runtime_.allocateObject(STRING_ITEM);
    initStringItem(runtime_, item, 0, args[1], 0);
    runtime_.setField(item, "__form", args[0]);
    state.items.push(item);
    return state.items.length - 1;
  });
  runtime.registerNative(FORM, "append", "(Ljavax/microedition/lcdui/Image;)I", (runtime_, args) => {
    if (args[1] === 0) throwJava("java/lang/NullPointerException", "Form.append(Image) 的图片为 null");
    const state = formOf(runtime_, args[0]);
    const item = runtime_.allocateObject(IMAGE_ITEM);
    runtime_.setField(item, "__label", 0);
    runtime_.setField(item, "__image", args[1]);
    runtime_.setField(item, "__layout", 0);
    runtime_.setField(item, "__alt", 0);
    runtime_.setField(item, "__form", args[0]);
    state.items.push(item);
    return state.items.length - 1;
  });
  runtime.registerNative(FORM, "insert", `(IL${ITEM};)V`, (runtime_, args) => {
    const state = formOf(runtime_, args[0]);
    requireFormIndex(runtime_, state, args[1], true, "Form.insert");
    requireAttachableItem(runtime_, args[2], args[0]);
    state.items.splice(args[1], 0, args[2]);
    runtime_.setField(args[2], "__form", args[0]);
    if (state.focus >= args[1]) state.focus += 1;
    return undefined;
  });
  runtime.registerNative(FORM, "delete", "(I)V", (runtime_, args) => {
    const state = formOf(runtime_, args[0]);
    requireFormIndex(runtime_, state, args[1], false, "Form.delete");
    const [removed] = state.items.splice(args[1], 1);
    if (removed !== undefined) runtime_.setField(removed, "__form", 0);
    if (state.items.length === 0) state.focus = 0;
    else if (args[1] < state.focus) state.focus -= 1;
    else state.focus = Math.min(state.focus, state.items.length - 1);
    return undefined;
  });
  runtime.registerNative(FORM, "deleteAll", "()V", (runtime_, args) => {
    const state = formOf(runtime_, args[0]);
    for (const item of state.items) runtime_.setField(item, "__form", 0);
    state.items.length = 0;
    state.focus = 0;
    state.scroll = 0;
    return undefined;
  });
  // 布局与首选尺寸只影响排版，我们按默认值存取
  runtime.registerNative(FORM, "getLayout", "()I", (runtime_, args) =>
    runtime_.getField(args[0], "__layout"),
  );
  runtime.registerNative(FORM, "setLayout", "(I)V", (runtime_, args) => {
    runtime_.setField(args[0], "__layout", args[1]);
    return undefined;
  });
  runtime.registerNative(FORM, "getPreferredWidth", "()I", () => host.width);
  runtime.registerNative(FORM, "getPreferredHeight", "()I", () => host.height);
  runtime.registerNative(FORM, "size", "()I", (runtime_, args) =>
    formOf(runtime_, args[0]).items.length,
  );
  runtime.registerNative(FORM, "get", `(I)L${ITEM};`, (runtime_, args) => {
    const state = formOf(runtime_, args[0]);
    requireFormIndex(runtime_, state, args[1], false, "Form.get");
    return state.items[args[1]] ?? 0;
  });
  runtime.registerNative(FORM, "set", `(I L${ITEM};)V`.replace(" ", ""), (runtime_, args) => {
    const state = formOf(runtime_, args[0]);
    requireFormIndex(runtime_, state, args[1], false, "Form.set");
    requireAttachableItem(runtime_, args[2], args[0]);
    const previous = state.items[args[1]];
    if (previous !== undefined && previous !== args[2]) runtime_.setField(previous, "__form", 0);
    state.items[args[1]] = args[2];
    runtime_.setField(args[2], "__form", args[0]);
    return undefined;
  });

  // ---- Display ------------------------------------------------------------
  runtime.registerNative(DISPLAY, "getDisplay", `(L${MIDLET};)L${DISPLAY};`, (_runtime, args) => {
    if (args[0] === 0) throwJava("java/lang/NullPointerException", "Display.getDisplay 的 MIDlet 为 null");
    host.midlet = args[0];
    return host.displayHandle;
  });
  /** 切换当前界面。`Display.setCurrent` 与 `Alert.setCurrent` 共用同一套记录逻辑。 */
  const showCurrent = (runtime_: Runtime, target: number): void => {
    if (runtime_.classNameOf(target) === ALERT && host.current !== target) {
      host.returnDisplay = host.current;
    }
    if (target !== 0 && runtime_.isAssignable(runtime_.classNameOf(target), ALERT)) {
      host.alertShownAt = runtime_.now();
      host.alertTimeoutFiredFor = 0;
    } else {
      host.alertShownAt = undefined;
      host.alertTimeoutFiredFor = 0;
    }
    if (host.current !== target) {
      diagnostics.info("display", "切换界面", {
        from: host.current === 0 ? "(none)" : runtime_.classNameOf(host.current),
        to: target === 0 ? "(none)" : runtime_.classNameOf(target),
      });
    }
    host.current = target;
    // Nokia FullCanvas 固定在整屏显示：切换为它时自动请求全屏，切回普通界面时恢复。
    let fullCanvas = false;
    if (target !== 0) {
      let current: string | null = runtime_.classNameOf(target);
      const visited = new Set<string>();
      while (current && !fullCanvas && !visited.has(current)) {
        if (current === "com/nokia/mid/ui/FullCanvas") fullCanvas = true;
        visited.add(current);
        current = runtime_.getClass(current)?.superName ?? null;
      }
    }
    if (fullCanvas !== host.autoFullScreen) {
      host.autoFullScreen = fullCanvas;
      host.onFullScreenChange?.(fullCanvas);
    }
    host.repaintRequested = true;
    host.onRepaint?.();
  };
  runtime.registerNative(DISPLAY, "setCurrent", `(L${DISPLAYABLE};)V`, (runtime_, args) => {
    // 规范：传 null 不把 current 置空，而是保持当前界面不变（请求切到后台）。
    if (args[1] === 0) return undefined;
    if (host.current !== 0 && runtime_.isAssignable(runtime_.classNameOf(host.current), ALERT) &&
      runtime_.isAssignable(runtime_.classNameOf(args[1]), ALERT)) {
      throwJava("java/lang/IllegalArgumentException", "当前界面已经是 Alert 时不能再直接 setCurrent(Alert)");
    }
    showCurrent(runtime_, args[1]);
    return undefined;
  });
  runtime.registerNative(
    DISPLAY,
    "setCurrent",
    `(L${ALERT};L${DISPLAYABLE};)V`,
    (runtime_, args) => {
      if (args[1] === 0) throwJava("java/lang/NullPointerException", "Display.setCurrent 的 alert 为 null");
      if (args[2] === 0) {
        throwJava("java/lang/NullPointerException", "Display.setCurrent 的 nextDisplayable 为 null");
      }
      // 规范：nextDisplayable 不能是 Alert（含子类）。
      if (runtime_.isAssignable(runtime_.classNameOf(args[2]), ALERT)) {
        throwJava("java/lang/IllegalArgumentException", "Display.setCurrent 的 nextDisplayable 不能是 Alert");
      }
      // 规范：先显示 Alert，用户确认后切到 nextDisplayable。
      // 注意 showCurrent 对普通 Alert 会记录旧 current，这里必须用显式 next 覆盖。
      showCurrent(runtime_, args[1]);
      host.returnDisplay = args[2];
      return undefined;
    },
  );
  runtime.registerNative(DISPLAY, "getCurrent", `()L${DISPLAYABLE};`, () => host.current);
  runtime.registerNative(DISPLAY, "getWidth", "()I", () => host.width);
  runtime.registerNative(DISPLAY, "getHeight", "()I", () => host.height);
  runtime.registerNative(DISPLAY, "callSerially", "(Ljava/lang/Runnable;)V", (_runtime, args) => {
    host.callSerially(args[1] ?? args[0]);
    return undefined;
  });
  // 我们是真彩色屏：65536 色、8 位 alpha 之外按 256 级报给游戏
  runtime.registerNative(DISPLAY, "setCurrentItem", "(Ljavax/microedition/lcdui/Item;)V", (runtime_, args) => {
    const item = args[1];
    if (item === 0) throwJava("java/lang/NullPointerException", "Display.setCurrentItem 的 item 为 null");
    const form = runtime_.getField(item, "__form");
    if (form === 0) throwJava("java/lang/IllegalStateException", "Item 不属于任何容器");
    if (runtime_.isAssignable(runtime_.classNameOf(form), ALERT)) {
      throwJava("java/lang/IllegalStateException", "Item 属于 Alert，不能 setCurrentItem");
    }
    const state = runtime_.hostAt<{ items: number[]; focus: number }>(form);
    const index = state.items.indexOf(item);
    if (index >= 0) state.focus = index;
    showCurrent(runtime_, form);
    return undefined;
  });
  runtime.registerNative(DISPLAY, "numColors", "()I", () => 65536);
  runtime.registerNative(DISPLAY, "numAlphaLevels", "()I", () => 256);
  runtime.registerNative(DISPLAY, "isColor", "()Z", () => 1);
  runtime.registerNative(DISPLAY, "getColor", "(I)I", (_runtime, args) => {
    switch (args[1]) {
      case 0: return 0xffffff; // COLOR_BACKGROUND
      case 1: return 0x000000; // COLOR_FOREGROUND
      case 2: return 0x3366cc; // COLOR_HIGHLIGHTED_BACKGROUND
      case 3: return 0xffffff; // COLOR_HIGHLIGHTED_FOREGROUND
      case 4: return 0x222222; // COLOR_BORDER
      case 5: return 0xffffff; // COLOR_HIGHLIGHTED_BORDER
      default:
        return throwJava("java/lang/IllegalArgumentException", `Display.getColor 的颜色标识非法：${args[1]}`);
    }
  });
  runtime.registerNative(DISPLAY, "getBorderStyle", "(Z)I", () => 0);
  const requireImageType = (imageType: number): void => {
    if (imageType !== 1 && imageType !== 2 && imageType !== 3) {
      throwJava("java/lang/IllegalArgumentException", `Display 图片类型非法：${imageType}`);
    }
  };
  runtime.registerNative(DISPLAY, "getBestImageWidth", "(I)I", (_runtime, args) => {
    requireImageType(args[1]);
    return host.width;
  });
  runtime.registerNative(DISPLAY, "getBestImageHeight", "(I)I", (_runtime, args) => {
    requireImageType(args[1]);
    return host.height;
  });
  // 浏览器里没有振动马达与背光控制；规范允许返回 false 表示不支持，但负时长非法。
  runtime.registerNative(DISPLAY, "vibrate", "(I)Z", (_runtime, args) => {
    if (args[1] < 0) throwJava("java/lang/IllegalArgumentException", `Display.vibrate 时长为负：${args[1]}`);
    return 0;
  });
  runtime.registerNative(DISPLAY, "flashBacklight", "(I)Z", (_runtime, args) => {
    if (args[1] < 0) throwJava("java/lang/IllegalArgumentException", `Display.flashBacklight 时长为负：${args[1]}`);
    return 0;
  });

  // ---- Graphics -----------------------------------------------------------
  runtime.registerNative(GRAPHICS, "setColor", "(III)V", (_runtime, args) =>
    javaGuarded(() => graphicsOf(args[0]).setColorWithAlpha(args[1], args[2], args[3])),
  );
  runtime.registerNative(GRAPHICS, "drawSubstring", `(Ljava/lang/String;IIIII)V`, (_runtime, args) => {
    if (args[1] === 0) throwJava("java/lang/NullPointerException", "drawSubstring 的 str 为 null");
    // 规范：偏移与长度非法抛 StringIndexOutOfBoundsException（由 Graphics 校验）
    return javaGuarded(() =>
      graphicsOf(args[0]).drawSubstring(
        _runtime.stringAt(args[1]),
        args[2],
        args[3],
        args[4],
        args[5],
        Graphics.TOP | Graphics.LEFT,
      ),
    );
  });
  runtime.registerNative(GRAPHICS, "fillArc", "(IIIIII)V", (_runtime, args) => {
    graphicsOf(args[0]).fillArc(args[1], args[2], args[3], args[4], args[5], args[6]);
    return undefined;
  });
  runtime.registerNative(GRAPHICS, "drawArc", "(IIIIII)V", (_runtime, args) => {
    graphicsOf(args[0]).drawArc(args[1], args[2], args[3], args[4], args[5], args[6]);
    return undefined;
  });
  runtime.registerNative(GRAPHICS, "fillRoundRect", "(IIIIII)V", (_runtime, args) => {
    graphicsOf(args[0]).fillRoundRect(args[1], args[2], args[3], args[4], args[5], args[6]);
    return undefined;
  });
  runtime.registerNative(GRAPHICS, "drawRoundRect", "(IIIIII)V", (_runtime, args) => {
    graphicsOf(args[0]).drawRoundRect(args[1], args[2], args[3], args[4], args[5], args[6]);
    return undefined;
  });
  runtime.registerNative(GRAPHICS, "setStrokeStyle", "(I)V", (_runtime, args) =>
    javaGuarded(() => graphicsOf(args[0]).setStrokeStyle(args[1])),
  );
  runtime.registerNative(GRAPHICS, "getStrokeStyle", "()I", (_runtime, args) =>
    graphicsOf(args[0]).getStrokeStyle(),
  );
  runtime.registerNative(GRAPHICS, "setAlpha", "(I)V", (_runtime, args) =>
    javaGuarded(() => graphicsOf(args[0]).setAlpha(args[1])),
  );
  runtime.registerNative(GRAPHICS, "getAlpha", "()I", (_runtime, args) => graphicsOf(args[0]).getAlpha());
  runtime.registerNative(GRAPHICS, "getRedComponent", "()I", (_runtime, args) =>
    graphicsOf(args[0]).getRedComponent(),
  );
  runtime.registerNative(GRAPHICS, "getGreenComponent", "()I", (_runtime, args) =>
    graphicsOf(args[0]).getGreenComponent(),
  );
  runtime.registerNative(GRAPHICS, "getBlueComponent", "()I", (_runtime, args) =>
    graphicsOf(args[0]).getBlueComponent(),
  );
  runtime.registerNative(GRAPHICS, "setColor", "(I)V", (_runtime, args) => {
    graphicsOf(args[0]).setColor(args[1]);
    return undefined;
  });
  runtime.registerNative(GRAPHICS, "getColor", "()I", (_runtime, args) =>
    graphicsOf(args[0]).getColor(),
  );
  runtime.registerNative(GRAPHICS, "fillRect", "(IIII)V", (_runtime, args) => {
    graphicsOf(args[0]).fillRect(args[1], args[2], args[3], args[4]);
    return undefined;
  });
  runtime.registerNative(GRAPHICS, "drawRect", "(IIII)V", (_runtime, args) => {
    graphicsOf(args[0]).drawRect(args[1], args[2], args[3], args[4]);
    return undefined;
  });
  runtime.registerNative(GRAPHICS, "drawLine", "(IIII)V", (_runtime, args) => {
    graphicsOf(args[0]).drawLine(args[1], args[2], args[3], args[4]);
    return undefined;
  });
  runtime.registerNative(GRAPHICS, "fillTriangle", "(IIIIII)V", (_runtime, args) => {
    graphicsOf(args[0]).fillTriangle(args[1], args[2], args[3], args[4], args[5], args[6]);
    return undefined;
  });
  /**
   * 把宿主侧的绘图调用包起来：锚点非法时 `Graphics` 抛 `AnchorError`，
   * 这里转成规范的 `java.lang.IllegalArgumentException`。
   */
  /** 把宿主层抛出的 `JavaError` 转成对应的 Java 异常；其余错误照原样抛出。 */
  const javaGuarded = (run: () => void): undefined => {
    try {
      run();
    } catch (error) {
      if (error instanceof JavaError) {
        throwJava(error.javaClass, error.message);
      }
      throw error;
    }
    return undefined;
  };
  /** 与 javaGuarded 相同，但保留返回值。 */
  const javaValue = <T,>(run: () => T): T => {
    try {
      return run();
    } catch (error) {
      if (error instanceof JavaError) {
        throwJava(error.javaClass, error.message);
      }
      throw error;
    }
  };

  runtime.registerNative(GRAPHICS, "drawString", "(Ljava/lang/String;III)V", (runtime_, args) =>
    javaGuarded(() => graphicsOf(args[0]).drawString(runtime_.stringAt(args[1]), args[2], args[3], args[4])),
  );
  runtime.registerNative(GRAPHICS, "drawChar", "(CIII)V", (_runtime, args) =>
    javaGuarded(() => graphicsOf(args[0]).drawChar(String.fromCharCode(args[1]), args[2], args[3], args[4])),
  );
  runtime.registerNative(GRAPHICS, "drawImage", `(L${IMAGE};II)V`, (_runtime, args) => {
    // MIDP: 传入 null 图片抛 NullPointerException。
    if (args[1] === 0) return throwJava("java/lang/NullPointerException", "drawImage 的 img 为 null");
    graphicsOf(args[0]).drawImage(imageOf(args[1]), args[2], args[3]);
    return undefined;
  });
  runtime.registerNative(GRAPHICS, "drawImage", `(L${IMAGE};III)V`, (_runtime, args) => {
    if (args[1] === 0) return throwJava("java/lang/NullPointerException", "drawImage 的 img 为 null");
    return javaGuarded(() => graphicsOf(args[0]).drawImage(imageOf(args[1]), args[2], args[3], args[4]));
  });
  runtime.registerNative(GRAPHICS, "drawRegion", `(L${IMAGE};IIIIIIII)V`, (_runtime, args) => {
    if (args[1] === 0) return throwJava("java/lang/NullPointerException", "drawRegion 的 img 为 null");
    return javaGuarded(() =>
      graphicsOf(args[0]).drawRegion(
        imageOf(args[1]),
        args[2],
        args[3],
        args[4],
        args[5],
        args[6],
        args[7],
        args[8],
        args[9],
      ),
    );
  });
  runtime.registerNative(GRAPHICS, "drawRGB", "([IIIIIIIZ)V", (runtime_, args) => {
    if (args[1] === 0) throwJava("java/lang/NullPointerException", "drawRGB 的 rgbData 为 null");
    const data = runtime_.arrayAt(args[1]).values;
    return javaGuarded(() =>
      graphicsOf(args[0]).drawRGB(
        data,
        args[2],
        args[3],
        args[4],
        args[5],
        args[6],
        args[7],
        args[8] !== 0,
      ),
    );
  });
  runtime.registerNative(GRAPHICS, "drawChars", "([CIIIII)V", (_runtime, args) => {
    if (args[1] === 0) throwJava("java/lang/NullPointerException", "drawChars 的数组为 null");
    const graphics = graphicsOf(args[0]);
    const data = _runtime.arrayAt(args[1]).values;
    const offset = args[2];
    const length = args[3];
    // 传整段文本 + offset/length，让 Graphics.drawChars 按规范校验区间。
    // 如果这里先切好片段再传 offset，会被切两次。
    let text = "";
    for (const value of data) text += String.fromCharCode(value & 0xffff);
    const start = offset;
    const count = length;
    return javaGuarded(() => graphics.drawChars(text, start, count, args[4], args[5], args[6]));
  });
  runtime.registerNative(GRAPHICS, "copyArea", "(IIIIIII)V", (_runtime, args) => {
    graphicsOf(args[0]).copyArea(args[1], args[2], args[3], args[4], args[5], args[6], args[7]);
    return undefined;
  });
  runtime.registerNative(GRAPHICS, "getDisplayColor", "(I)I", (_runtime, args) =>
    // 我们是真彩色显示，任何颜色都能原样显示
    args[1] & 0xffffff,
  );
  runtime.registerNative(GRAPHICS, "getGrayScale", "()I", (_runtime, args) =>
    graphicsOf(args[0]).getGrayScale(),
  );
  runtime.registerNative(GRAPHICS, "setGrayScale", "(I)V", (_runtime, args) =>
    javaGuarded(() => graphicsOf(args[0]).setGrayScale(args[1])),
  );
  runtime.registerNative(GRAPHICS, "setClip", "(IIII)V", (_runtime, args) => {
    graphicsOf(args[0]).setClip(args[1], args[2], args[3], args[4]);
    return undefined;
  });
  runtime.registerNative(GRAPHICS, "clipRect", "(IIII)V", (_runtime, args) => {
    graphicsOf(args[0]).clipRect(args[1], args[2], args[3], args[4]);
    return undefined;
  });
  runtime.registerNative(GRAPHICS, "translate", "(II)V", (_runtime, args) => {
    graphicsOf(args[0]).translate(args[1], args[2]);
    return undefined;
  });
  runtime.registerNative(GRAPHICS, "getClipX", "()I", (_runtime, args) => graphicsOf(args[0]).getClipX());
  runtime.registerNative(GRAPHICS, "getClipY", "()I", (_runtime, args) => graphicsOf(args[0]).getClipY());
  runtime.registerNative(GRAPHICS, "getClipWidth", "()I", (_runtime, args) =>
    graphicsOf(args[0]).getClipWidth(),
  );
  runtime.registerNative(GRAPHICS, "getClipHeight", "()I", (_runtime, args) =>
    graphicsOf(args[0]).getClipHeight(),
  );
  runtime.registerNative(GRAPHICS, "getTranslateX", "()I", (_runtime, args) =>
    graphicsOf(args[0]).getTranslateX(),
  );
  runtime.registerNative(GRAPHICS, "getTranslateY", "()I", (_runtime, args) =>
    graphicsOf(args[0]).getTranslateY(),
  );
  runtime.registerNative(GRAPHICS, "setFont", `(L${FONT};)V`, (_runtime, args) => {
    if (args[1] === 0) throwJava("java/lang/NullPointerException", "Graphics.setFont 的 font 为 null");
    graphicsOf(args[0]).setFont(fontOf(args[1]));
    return undefined;
  });
  runtime.registerNative(GRAPHICS, "getFont", `()L${FONT};`, () => host.fontHandle);

  // ---- Image --------------------------------------------------------------
  runtime.registerNative(IMAGE, "createImage", `(Ljava/io/InputStream;)L${IMAGE};`, (runtime_, args) => {
    const stream = args[0];
    if (stream === 0) {
      throwJava("java/lang/NullPointerException", "Image.createImage 的流为 null");
    }
    const chunks: number[] = [];
    const buffer = runtime_.allocateArray("B", 4096);
    for (;;) {
      const read = runtime_.callVirtualValue(stream, "read", "([B)I", [buffer]);
      if (read <= 0) break;
      const values = runtime_.arrayAt(buffer).values;
      for (let i = 0; i < read; i += 1) chunks.push(values[i] ?? 0);
    }
    return runtime_.allocateNative(IMAGE, decodeImage(Uint8Array.from(chunks)));
  });
  runtime.registerNative(IMAGE, "createImage", `(L${IMAGE};)L${IMAGE};`, (runtime_, args) => {
    // 规范：复制一张不可变图像
    if (args[0] === 0) throwJava("java/lang/NullPointerException", "Image.createImage 的源图为 null");
    const source = imageOf(args[0]);
    // 规范：复制结果是**不可变**图像（createImage(w,h) 造出来的可变图像不行）
    const pixels = new Uint8ClampedArray(source.pixels);
    return runtime_.allocateNative(IMAGE, Image.fromRgba(source.width, source.height, pixels));
  });
  runtime.registerNative(IMAGE, "createImage", `(Ljava/lang/String;)L${IMAGE};`, (runtime_, args) => {
    // 资源名为 null 时按「资源不可用」处理，而不是让 `stringAt(0)` 抛 JS Error。
    // 仙战奇侠会把可选图片名传成 null，并在 IOException 分支里回落；
    // 若这里抛 NPE/JS Error 会直接终止渲染线程，表现为黑屏。
    if (args[0] === 0) {
      diagnostics.warn("resource", "图片资源名为空");
      return throwJava("java/io/IOException", "图片资源名为空");
    }
    const name = runtime_.stringAt(args[0]);
    const bytes =
      runtime_.readResource(name.startsWith("/") ? name.slice(1) : name) ??
      runtime_.readResource(name);
    if (bytes === undefined) {
      // MIDP: 资源不存在时抛 IOException。
      diagnostics.warn("resource", "找不到图片资源", { name });
      return throwJava("java/io/IOException", `找不到图片资源：${name}`);
    }
    return runtime_.allocateNative(IMAGE, decodeImage(bytes));
  });

  runtime.registerNative(
    IMAGE,
    "createImage",
    `(L${IMAGE};IIIII)L${IMAGE};`,
    (runtime_, args) => {
      if (args[0] === 0) throwJava("java/lang/NullPointerException", "Image.createImage 的源图为 null");
      const source = imageOf(args[0]);
      const x = args[1];
      const y = args[2];
      const width = args[3];
      const height = args[4];
      const transform = args[5];
      if (width <= 0 || height <= 0) {
        throwJava("java/lang/IllegalArgumentException", `Image.createImage 的尺寸非法：${width}×${height}`);
      }
      if (!Number.isInteger(transform) || transform < 0 || transform > 7) {
        throwJava("java/lang/IllegalArgumentException", `Image.createImage 的变换非法：${transform}`);
      }
      if (x < 0 || y < 0 || x + width > source.width || y + height > source.height) {
        throwJava(
          "java/lang/IllegalArgumentException",
          `Image.createImage 的源区域越界：(${x},${y},${width},${height}) / ${source.width}×${source.height}`,
        );
      }
      // 旋转类变换会交换输出的宽高（TRANS_ROT90 / ROT270 / MIRROR_ROT90 / MIRROR_ROT270）。
      const rotated = transform === 4 || transform === 5 || transform === 6 || transform === 7;
      const outWidth = rotated ? height : width;
      const outHeight = rotated ? width : height;
      const image = Image.createImage(outWidth, outHeight);
      image
        .getGraphics()
        .drawRegion(source, x, y, width, height, transform, 0, 0, Graphics.TOP | Graphics.LEFT);
      return runtime_.allocateNative(IMAGE, image);
    },
  );
  runtime.registerNative(IMAGE, "createImage", `(II)L${IMAGE};`, (runtime_, args) => {
    const image = javaValue(() => Image.createImage(args[0], args[1]));
    return runtime_.allocateNative(IMAGE, image);
  });
  runtime.registerNative(IMAGE, "createImage", `([BII)L${IMAGE};`, (runtime_, args) => {
    if (args[0] === 0) {
      throwJava("java/lang/NullPointerException", "Image.createImage(byte[]) 的数组为 null");
    }
    const values = runtime_.arrayAt(args[0]).values;
    const offset = args[1];
    const length = args[2];
    if (
      !Number.isInteger(offset) ||
      !Number.isInteger(length) ||
      offset < 0 ||
      length <= 0 ||
      offset >= values.length ||
      offset > values.length - length
    ) {
      throwJava(
        "java/lang/ArrayIndexOutOfBoundsException",
        `Image.createImage(byte[],${offset},${length}) 区间非法 / ${values.length}`,
      );
    }
    const bytes = Uint8Array.from(values.slice(offset, offset + length), (value) => value & 0xff);
    return runtime_.allocateNative(IMAGE, decodeImage(bytes));
  });
  runtime.registerNative(IMAGE, "createRGBImage", `([IIIZ)L${IMAGE};`, (runtime_, args) => {
    // MIDP: createRGBImage(int[] rgb, int width, int height, boolean processAlpha)
    if (args[0] === 0) throwJava("java/lang/NullPointerException", "createRGBImage 的 rgb 数组为 null");
    const rgb = runtime_.arrayAt(args[0]).values;
    const width = args[1];
    const height = args[2];
    const processAlpha = args[3] !== 0;
    // 规范：width/height <= 0 抛 IllegalArgumentException，数组不足抛
    // ArrayIndexOutOfBoundsException（不是 IllegalArgumentException）。
    if (width <= 0 || height <= 0) {
      throwJava("java/lang/IllegalArgumentException", `createRGBImage 尺寸非法：${width}×${height}`);
    }
    if (rgb.length < width * height) {
      throwJava(
        "java/lang/ArrayIndexOutOfBoundsException",
        `createRGBImage 的像素数组不足：${rgb.length} < ${width * height}`,
      );
    }
    const image = javaValue(() => {
      checkImageDimensions(width, height);
      return Image.createImage(width, height);
    });
    const target = image.pixels;
    for (let row = 0; row < height; row += 1) {
      for (let column = 0; column < width; column += 1) {
        const argb = rgb[row * width + column] ?? 0;
        const index = (row * width + column) * 4;
        target[index] = (argb >>> 16) & 0xff;
        target[index + 1] = (argb >>> 8) & 0xff;
        target[index + 2] = argb & 0xff;
        target[index + 3] = processAlpha ? (argb >>> 24) & 0xff : 255;
      }
    }
    markPixelBufferDirty(image);
    return runtime_.allocateNative(IMAGE, image);
  });
  runtime.registerNative(IMAGE, "getRGB", "([IIIIIII)V", (runtime_, args) => {
    // getRGB(int[] rgb, int offset, int scanlength, int x, int y, int width, int height)
    if (args[1] === 0) throwJava("java/lang/NullPointerException", "Image.getRGB 的数组为 null");
    const image = imageOf(args[0]);
    const target = runtime_.arrayAt(args[1]).values;
    const offset = args[2];
    const scanlength = args[3];
    const originX = args[4];
    const originY = args[5];
    const width = args[6];
    const height = args[7];
    if (
      originX < 0 ||
      originY < 0 ||
      originX + width > image.width ||
      originY + height > image.height
    ) {
      throwJava(
        "java/lang/IllegalArgumentException",
        `Image.getRGB 的源区域越界：(${originX},${originY},${width},${height}) / ${image.width}×${image.height}`,
      );
    }
    // width/height <= 0：规范要求不抛异常、不复制像素（只要源区域条件满足）。
    if (width <= 0 || height <= 0) return undefined;
    if (Math.abs(scanlength) < width) {
      throwJava("java/lang/IllegalArgumentException", `Image.getRGB 的 scanlength 过小：${scanlength} < ${width}`);
    }
    // 先校验所有目标下标都在数组范围内，越界时保持数组内容不变。
    let minIndex = offset;
    let maxIndex = offset + width - 1;
    const lastRow = offset + (height - 1) * scanlength;
    minIndex = Math.min(minIndex, lastRow);
    maxIndex = Math.max(maxIndex, lastRow + width - 1);
    if (minIndex < 0 || maxIndex >= target.length) {
      throwJava(
        "java/lang/ArrayIndexOutOfBoundsException",
        `Image.getRGB 的目标数组越界：[${minIndex}, ${maxIndex}] / ${target.length}`,
      );
    }
    for (let row = 0; row < height; row += 1) {
      for (let column = 0; column < width; column += 1) {
        const sx = originX + column;
        const sy = originY + row;
        const index = (sy * image.width + sx) * 4;
        const alpha = image.pixels[index + 3] ?? 255;
        const argb =
          ((alpha << 24) |
            ((image.pixels[index] ?? 0) << 16) |
            ((image.pixels[index + 1] ?? 0) << 8) |
            (image.pixels[index + 2] ?? 0)) >>>
          0;
        target[offset + row * scanlength + column] = argb | 0;
      }
    }
    return undefined;
  });
  runtime.registerNative(IMAGE, "getWidth", "()I", (_runtime, args) => imageOf(args[0]).getWidth());
  runtime.registerNative(IMAGE, "getHeight", "()I", (_runtime, args) => imageOf(args[0]).getHeight());
  runtime.registerNative(IMAGE, "isMutable", "()Z", (_runtime, args) =>
    imageOf(args[0]).isMutable() ? 1 : 0,
  );
  runtime.registerNative(IMAGE, "getGraphics", `()L${GRAPHICS};`, (runtime_, args) => {
    const image = imageOf(args[0]);
    if (image.graphicsHandle === 0) {
      // 不可变图像抛 IllegalStateException：宿主层的 JavaError 在这里转换
      let graphics: Graphics | undefined;
      javaGuarded(() => {
        graphics = image.getGraphics();
      });
      image.graphicsHandle = runtime_.allocateNative(GRAPHICS, graphics!);
    }
    return image.graphicsHandle;
  });

  // ---- Font ---------------------------------------------------------------
  runtime.registerNative(FONT, "getDefaultFont", `()L${FONT};`, () => host.fontHandle);
  // 规范：fontSpecifier 是 FONT_INPUT_TEXT / FONT_STATIC_TEXT，返回高层 UI 用的字体
  runtime.registerNative(FONT, "getFont", `(I)L${FONT};`, (_runtime, args) => {
    if (args[0] !== 0 && args[0] !== 1) {
      throwJava("java/lang/IllegalArgumentException", `Font.getFont 的 fontSpecifier 非法：${args[0]}`);
    }
    return host.fontHandle;
  });
  // Font.getFont(face, style, size)：按参数真正创建字体，同一组合复用句柄。
  const fontHandles = new Map<string, number>();
  fontHandles.set(
    `${Font.FACE_SYSTEM}:${Font.STYLE_PLAIN}:${Font.SIZE_MEDIUM}`,
    host.fontHandle,
  );
  runtime.registerNative(FONT, "getFont", `(III)L${FONT};`, (runtime_, args) => {
    const face = args[0];
    const style = args[1];
    const size = args[2];
    if (face !== 0 && face !== 32 && face !== 64) {
      throwJava("java/lang/IllegalArgumentException", `Font.getFont 的 face 非法：${face}`);
    }
    if (style < 0 || (style & ~(Font.STYLE_BOLD | Font.STYLE_ITALIC | Font.STYLE_UNDERLINED)) !== 0) {
      throwJava("java/lang/IllegalArgumentException", `Font.getFont 的 style 非法：${style}`);
    }
    if (size !== Font.SIZE_SMALL && size !== Font.SIZE_MEDIUM && size !== Font.SIZE_LARGE) {
      throwJava("java/lang/IllegalArgumentException", `Font.getFont 的 size 非法：${size}`);
    }
    const key = `${face}:${style}:${size}`;
    const cached = fontHandles.get(key);
    if (cached !== undefined) return cached;
    const handle = runtime_.allocateNative(FONT, Font.getFont(face, style, size));
    fontHandles.set(key, handle);
    return handle;
  });
  runtime.registerNative(FONT, "getHeight", "()I", (_runtime, args) => fontOf(args[0]).getHeight());
  runtime.registerNative(FONT, "getFace", "()I", (_runtime, args) => fontOf(args[0]).face);
  runtime.registerNative(FONT, "getStyle", "()I", (_runtime, args) => fontOf(args[0]).style);
  runtime.registerNative(FONT, "getSize", "()I", (_runtime, args) => fontOf(args[0]).size);
  runtime.registerNative(FONT, "isPlain", "()Z", (_runtime, args) => (fontOf(args[0]).isPlain() ? 1 : 0));
  runtime.registerNative(FONT, "isBold", "()Z", (_runtime, args) =>
    (fontOf(args[0]).style & Font.STYLE_BOLD) !== 0 ? 1 : 0,
  );
  runtime.registerNative(FONT, "isItalic", "()Z", (_runtime, args) =>
    (fontOf(args[0]).style & Font.STYLE_ITALIC) !== 0 ? 1 : 0,
  );
  runtime.registerNative(FONT, "isUnderlined", "()Z", (_runtime, args) =>
    (fontOf(args[0]).style & Font.STYLE_UNDERLINED) !== 0 ? 1 : 0,
  );
  runtime.registerNative(FONT, "getBaselinePosition", "()I", (_runtime, args) =>
    fontOf(args[0]).getBaselinePosition(),
  );
  runtime.registerNative(FONT, "stringWidth", "(Ljava/lang/String;)I", (runtime_, args) =>
    fontOf(args[0]).stringWidth(runtime_.stringAt(args[1])),
  );
  runtime.registerNative(FONT, "charWidth", "(C)I", (_runtime, args) =>
    fontOf(args[0]).charWidth(args[1]),
  );
  runtime.registerNative(FONT, "charsWidth", "([CII)I", (runtime_, args) => {
    if (args[1] === 0) throwJava("java/lang/NullPointerException", "Font.charsWidth 的数组为 null");
    const array = runtime_.arrayAt(args[1]);
    const offset = args[2];
    const length = args[3];
    if (offset < 0 || length < 0 || offset > array.values.length - length) {
      throwJava("java/lang/ArrayIndexOutOfBoundsException", "Font.charsWidth 区间越界");
    }
    const text = String.fromCharCode(...array.values.slice(offset, offset + length));
    return fontOf(args[0]).stringWidth(text);
  });
  runtime.registerNative(FONT, "substringWidth", "(Ljava/lang/String;II)I", (runtime_, args) => {
    const text = runtime_.stringAt(args[1]);
    const offset = args[2];
    const len = args[3];
    if (offset < 0 || len < 0 || offset > text.length - len) {
      throwJava("java/lang/StringIndexOutOfBoundsException", "Font.substringWidth 区间越界");
    }
    return fontOf(args[0]).stringWidth(text.slice(offset, offset + len));
  });
}
