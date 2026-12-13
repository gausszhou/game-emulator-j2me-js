import { describe, expect, it } from "vitest";
import { KEY_DOWN, KEY_FIRE, KEY_LEFT, KEY_RIGHT, KEY_UP, mapKey, readPad } from "../src/input.ts";

function fakePad(options: {
  buttons?: Record<number, boolean>;
  axes?: number[];
}): Gamepad {
  const buttons = Array.from({ length: 17 }, (_, index) => ({ pressed: options.buttons?.[index] ?? false }));
  return { buttons, axes: options.axes ?? [0, 0, 0, 0] } as unknown as Gamepad;
}

describe("手柄映射（标准布局）", () => {
  it("方向键与 A/Y 映射到 J2ME 键码", () => {
    const input = readPad(fakePad({ buttons: { 12: true, 13: true, 14: true, 15: true, 0: true, 3: true } }));
    expect([...input.codes].sort()).toEqual([KEY_UP, KEY_DOWN, KEY_LEFT, KEY_RIGHT, KEY_FIRE].sort());
  });

  it("左摇杆越过死区才触发，并带滞回", () => {
    expect([...readPad(fakePad({ axes: [-0.8, 0, 0, 0] })).codes]).toContain(KEY_LEFT);
    expect([...readPad(fakePad({ axes: [-0.8, 0.9, 0, 0] })).codes]).toContain(KEY_DOWN);
    expect(readPad(fakePad({ axes: [-0.45, 0, 0, 0] })).codes.has(KEY_LEFT)).toBe(false);
    expect(readPad(fakePad({ axes: [-0.45, 0, 0, 0] }), new Set([KEY_LEFT])).codes.has(KEY_LEFT)).toBe(true);
  });

  it("X/L1 触发左软键，B/R1 触发右软键，Start 触发开始", () => {
    expect(readPad(fakePad({ buttons: { 2: true } })).softLeft).toBe(true);
    expect(readPad(fakePad({ buttons: { 4: true } })).softLeft).toBe(true);
    expect(readPad(fakePad({ buttons: { 1: true } })).softRight).toBe(true);
    expect(readPad(fakePad({ buttons: { 5: true } })).softRight).toBe(true);
    expect(readPad(fakePad({ buttons: { 9: true } })).start).toBe(true);
  });
});

describe("键盘映射", () => {
  it("方向键/回车/空格与字母数字", () => {
    expect(mapKey({ key: "ArrowUp" } as KeyboardEvent)).toBe(KEY_UP);
    expect(mapKey({ key: "Enter" } as KeyboardEvent)).toBe(KEY_FIRE);
    expect(mapKey({ key: " " } as KeyboardEvent)).toBe(KEY_FIRE);
    expect(mapKey({ key: "a" } as KeyboardEvent)).toBe(65);
    expect(mapKey({ key: "F1" } as KeyboardEvent)).toBeUndefined();
  });
});
