import { describe, expect, it } from "vitest";
import app from "../src/App.vue?raw";
import settingsPanel from "../src/components/SettingsPanel.vue?raw";

/**
 * 数字键盘显示开关：默认开启，关闭后只隐藏 3×4 数字键盘，并持久化选择。
 */
describe("数字键盘显示开关", () => {
  it("默认显示数字键盘，只有持久化值为 0 时隐藏", () => {
    expect(app).toContain('const showKeypad = ref(localStorage.getItem("j2me:show-keypad") !== "0");');
    expect(app).toContain('localStorage.setItem("j2me:show-keypad", visible ? "1" : "0");');
    expect(app).toContain('<div v-if="showKeypad" class="device__numpad" aria-label="数字键">');
    expect(app).toContain('v-model:show-keypad="showKeypad"');
  });

  it("设置面板「按键显示」提供开关", () => {
    expect(settingsPanel).toContain("showKeypad: boolean;");
    expect(settingsPanel).toContain('"update:showKeypad": [value: boolean];');
    expect(settingsPanel).toContain('emit("update:showKeypad", !props.showKeypad);');
    expect(settingsPanel).toContain('<span id="show-keypad-label">显示数字键盘</span>');
    expect(settingsPanel).toContain('aria-labelledby="show-keypad-label"');
    expect(settingsPanel).toContain('@click="toggleShowKeypad"');
  });
});
