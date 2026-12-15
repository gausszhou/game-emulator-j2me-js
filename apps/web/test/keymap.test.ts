import { describe, expect, it } from "vitest";
import { keymap, resolveKeyboard } from "../src/keymap.ts";

describe("默认键盘映射", () => {
  it("左软键 L 默认绑定 Q，右软键 R 默认绑定 W", () => {
    expect(keymap.softLeft.keys).toEqual(["q"]);
    expect(keymap.softRight.keys).toEqual(["w"]);
    expect(resolveKeyboard({ key: "q" } as KeyboardEvent)).toBe("softLeft");
    expect(resolveKeyboard({ key: "w" } as KeyboardEvent)).toBe("softRight");
  });

  it("上方向不再占用 W，避免与右软键冲突", () => {
    expect(keymap.up.keys).not.toContain("w");
    expect(resolveKeyboard({ key: "ArrowUp" } as KeyboardEvent)).toBe("up");
  });
});
