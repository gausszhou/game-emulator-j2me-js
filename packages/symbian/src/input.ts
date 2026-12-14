import { diagnostics } from "@gausszhou/j2me";

/**
 * S60 设备键 → OS 动作（ADR-0012 §D5）。
 *
 * 键码沿用 Web 宿主现有的约定（`apps/web/src/input.ts`）：
 * 方向 -1..-4、确认 -5、左软键 -6、右软键 -7，数字键用 ASCII。
 */
export const KEY = {
  up: -1,
  down: -2,
  left: -3,
  right: -4,
  select: -5,
  softLeft: -6,
  softRight: -7,
} as const;

/** OS 层动作。与具体键码解耦，便于以后接手柄或触屏。 */
export type OsAction =
  | "up"
  | "down"
  | "left"
  | "right"
  | "select"
  | "soft-left"
  | "soft-right"
  | "digit"
  | "star"
  | "hash";

/** 键码 → 动作；未知键返回 `undefined` 并留下诊断。 */
export function keyToAction(code: number): OsAction | undefined {
  switch (code) {
    case KEY.up:
      return "up";
    case KEY.down:
      return "down";
    case KEY.left:
      return "left";
    case KEY.right:
      return "right";
    case KEY.select:
      return "select";
    case KEY.softLeft:
      return "soft-left";
    case KEY.softRight:
      return "soft-right";
    default:
      break;
  }
  if (code >= 48 && code <= 57) return "digit";
  if (code === 42) return "star";
  if (code === 35) return "hash";
  diagnostics.warn("input", "未映射的按键", { code });
  return undefined;
}

/** 动作 → 键码（S3 把按键透传给 Canvas 时用）。 */
export function actionToKey(action: OsAction): number | undefined {
  switch (action) {
    case "up":
      return KEY.up;
    case "down":
      return KEY.down;
    case "left":
      return KEY.left;
    case "right":
      return KEY.right;
    case "select":
      return KEY.select;
    case "soft-left":
      return KEY.softLeft;
    case "soft-right":
      return KEY.softRight;
    default:
      return undefined;
  }
}
