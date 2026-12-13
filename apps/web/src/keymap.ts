import { reactive, watch } from "vue";

/** 可映射到手机上的动作。 */
export type ActionId =
  | "up"
  | "down"
  | "left"
  | "right"
  | "fire"
  | "softLeft"
  | "softRight"
  | "call"
  | "end"
  | "start"
  | "num0"
  | "num1"
  | "num2"
  | "num3"
  | "num4"
  | "num5"
  | "num6"
  | "num7"
  | "num8"
  | "num9"
  | "star"
  | "hash";

export interface ActionDef {
  id: ActionId;
  label: string;
  group: "方向" | "动作" | "数字";
  code?: number;
  special?: "softLeft" | "softRight" | "start";
}

export const ACTIONS: readonly ActionDef[] = [
  { id: "up", label: "上", group: "方向", code: -1 },
  { id: "down", label: "下", group: "方向", code: -2 },
  { id: "left", label: "左", group: "方向", code: -3 },
  { id: "right", label: "右", group: "方向", code: -4 },
  { id: "fire", label: "确认", group: "方向", code: -5 },
  { id: "softLeft", label: "左软键 L", group: "动作", special: "softLeft" },
  { id: "softRight", label: "右软键 R", group: "动作", special: "softRight" },
  { id: "call", label: "呼叫", group: "动作", code: -6 },
  { id: "end", label: "挂断", group: "动作", code: -7 },
  { id: "start", label: "暂停 / MENU", group: "动作", special: "start" },
  { id: "num0", label: "0", group: "数字", code: 48 },
  { id: "num1", label: "1", group: "数字", code: 49 },
  { id: "num2", label: "2", group: "数字", code: 50 },
  { id: "num3", label: "3", group: "数字", code: 51 },
  { id: "num4", label: "4", group: "数字", code: 52 },
  { id: "num5", label: "5", group: "数字", code: 53 },
  { id: "num6", label: "6", group: "数字", code: 54 },
  { id: "num7", label: "7", group: "数字", code: 55 },
  { id: "num8", label: "8", group: "数字", code: 56 },
  { id: "num9", label: "9", group: "数字", code: 57 },
  { id: "star", label: "*", group: "数字", code: 42 },
  { id: "hash", label: "#", group: "数字", code: 35 },
];

const ACTION_BY_ID = new Map(ACTIONS.map((action) => [action.id, action]));

export interface Binding {
  keys: string[];
  buttons: number[];
}

export type Keymap = Record<ActionId, Binding>;

const STORAGE_KEY = "j2me:keymap";

function emptyBinding(): Binding {
  return { keys: [], buttons: [] };
}

function defaults(): Keymap {
  const map = Object.fromEntries(
    ACTIONS.map((action) => [action.id, emptyBinding()]),
  ) as Keymap;
  map.up.keys = ["ArrowUp", "w"];
  map.down.keys = ["ArrowDown", "s"];
  map.left.keys = ["ArrowLeft", "a"];
  map.right.keys = ["ArrowRight", "d"];
  map.fire.keys = ["Enter", " "];
  map.softLeft.keys = ["F1"];
  map.softRight.keys = ["F2"];
  map.call.keys = ["c"];
  map.end.keys = ["v"];
  map.start.keys = ["p"];
  for (const action of ACTIONS) {
    if (action.group === "数字") map[action.id].keys = [action.label];
  }
  map.up.buttons = [12];
  map.down.buttons = [13];
  map.left.buttons = [14];
  map.right.buttons = [15];
  map.fire.buttons = [0, 3];
  map.softLeft.buttons = [2, 4];
  map.softRight.buttons = [1, 5];
  map.call.buttons = [6];
  map.end.buttons = [7];
  map.start.buttons = [9];
  return map;
}

function load(): Keymap {
  const base = defaults();
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return base;
    const saved = JSON.parse(raw) as Partial<Record<ActionId, Partial<Binding>>>;
    for (const action of ACTIONS) {
      const entry = saved[action.id];
      if (!entry) continue;
      if (Array.isArray(entry.keys)) base[action.id].keys = entry.keys.filter((key) => typeof key === "string");
      if (Array.isArray(entry.buttons)) {
        base[action.id].buttons = entry.buttons.filter((button) => Number.isInteger(button));
      }
    }
  } catch {
    // 忽略损坏的本地配置
  }
  return base;
}

export const keymap = reactive<Keymap>(load());

watch(
  keymap,
  (value) => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(value));
    } catch {
      // 存储不可用时仅保留内存配置
    }
  },
  { deep: true },
);

export function resetKeymap(): void {
  const fresh = defaults();
  for (const action of ACTIONS) {
    keymap[action.id].keys = fresh[action.id].keys;
    keymap[action.id].buttons = fresh[action.id].buttons;
  }
}

export function actionCode(id: ActionId): number | undefined {
  return ACTION_BY_ID.get(id)?.code;
}

export function actionSpecial(id: ActionId): ActionDef["special"] {
  return ACTION_BY_ID.get(id)?.special;
}

/** 键盘事件 → 手机动作。未绑定时，单字符仍回退为字符码。 */
export function resolveKeyboard(event: Pick<KeyboardEvent, "key">): ActionId | undefined {
  for (const action of ACTIONS) {
    if (keymap[action.id].keys.includes(event.key)) return action.id;
  }
  const upper = event.key.length === 1 ? event.key.toUpperCase() : "";
  for (const action of ACTIONS) {
    if (upper && keymap[action.id].keys.includes(upper)) return action.id;
  }
  return undefined;
}

/** 没有动作绑定的单字符键仍可发送字符码。 */
export function fallbackCode(event: Pick<KeyboardEvent, "key">): number | undefined {
  if (event.key.length === 1) return event.key.toUpperCase().charCodeAt(0);
  return undefined;
}

export interface PadActions {
  actions: Set<ActionId>;
  softLeft: boolean;
  softRight: boolean;
  start: boolean;
}

/** 手柄按键/左摇杆 → 手机动作；held 用于摇杆滞回。 */
export function readMappedPad(pad: Gamepad, held: ReadonlySet<ActionId> = new Set()): PadActions {
  const actions = new Set<ActionId>();
  const pressed = (index: number): boolean => pad.buttons[index]?.pressed ?? false;
  for (const action of ACTIONS) {
    if (keymap[action.id].buttons.some(pressed)) actions.add(action.id);
  }

  const horizontal = pad.axes[0] ?? 0;
  const vertical = pad.axes[1] ?? 0;
  const enter = 0.55;
  const exit = 0.35;
  if (horizontal < -enter || (held.has("left") && horizontal < -exit)) actions.add("left");
  if (horizontal > enter || (held.has("right") && horizontal > exit)) actions.add("right");
  if (vertical < -enter || (held.has("up") && vertical < -exit)) actions.add("up");
  if (vertical > enter || (held.has("down") && vertical > exit)) actions.add("down");

  return {
    actions,
    softLeft: actions.has("softLeft"),
    softRight: actions.has("softRight"),
    start: actions.has("start"),
  };
}
