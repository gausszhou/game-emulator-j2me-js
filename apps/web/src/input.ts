/** MIDP 的 game action 键码（Canvas.UP 等为负数）。 */
export const KEY_UP = -1;
export const KEY_DOWN = -2;
export const KEY_LEFT = -3;
export const KEY_RIGHT = -4;
export const KEY_FIRE = -5;

/** 左摇杆死区：进入 0.55、离开 0.35，避免边缘抖动。 */
export const PAD_ENTER = 0.55;
export const PAD_EXIT = 0.35;

const BUTTON_FIRE = [0, 3];
const BUTTON_LEFT_SOFT = [2, 4];
const BUTTON_RIGHT_SOFT = [1, 5];
const BUTTON_START = 9;
const DPAD = { up: 12, down: 13, left: 14, right: 15 } as const;

export interface PadInput {
  codes: Set<number>;
  softLeft: boolean;
  softRight: boolean;
  start: boolean;
}

/** 把标准布局手柄映射成 J2ME 键码；held 用于摇杆滞回。 */
export function readPad(pad: Gamepad, held: ReadonlySet<number> = new Set()): PadInput {
  const codes = new Set<number>();
  const pressed = (index: number): boolean => pad.buttons[index]?.pressed ?? false;
  if (pressed(DPAD.up)) codes.add(KEY_UP);
  if (pressed(DPAD.down)) codes.add(KEY_DOWN);
  if (pressed(DPAD.left)) codes.add(KEY_LEFT);
  if (pressed(DPAD.right)) codes.add(KEY_RIGHT);
  if (BUTTON_FIRE.some(pressed)) codes.add(KEY_FIRE);

  const horizontal = pad.axes[0] ?? 0;
  const vertical = pad.axes[1] ?? 0;
  if (horizontal < -PAD_ENTER || (held.has(KEY_LEFT) && horizontal < -PAD_EXIT)) codes.add(KEY_LEFT);
  if (horizontal > PAD_ENTER || (held.has(KEY_RIGHT) && horizontal > PAD_EXIT)) codes.add(KEY_RIGHT);
  if (vertical < -PAD_ENTER || (held.has(KEY_UP) && vertical < -PAD_EXIT)) codes.add(KEY_UP);
  if (vertical > PAD_ENTER || (held.has(KEY_DOWN) && vertical > PAD_EXIT)) codes.add(KEY_DOWN);

  return {
    codes,
    softLeft: BUTTON_LEFT_SOFT.some(pressed),
    softRight: BUTTON_RIGHT_SOFT.some(pressed),
    start: pressed(BUTTON_START),
  };
}

/** 键盘事件到 J2ME 键码；数字与字母原样返回大写码点。 */
export function mapKey(event: Pick<KeyboardEvent, "key">): number | undefined {
  switch (event.key) {
    case "ArrowUp":
      return KEY_UP;
    case "ArrowDown":
      return KEY_DOWN;
    case "ArrowLeft":
      return KEY_LEFT;
    case "ArrowRight":
      return KEY_RIGHT;
    case "Enter":
    case " ":
      return KEY_FIRE;
    default:
      break;
  }
  if (event.key.length === 1) {
    return event.key.toUpperCase().charCodeAt(0);
  }
  return undefined;
}
