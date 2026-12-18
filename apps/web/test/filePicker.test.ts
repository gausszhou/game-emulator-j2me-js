import { describe, expect, it } from "vitest";
import app from "../src/App.vue?raw";
import toolIcon from "../src/components/ToolIcon.vue?raw";

/**
 * JAR 文件选择入口：
 * 工具栏按钮在直接模式（含运行中）与 OS 模式都可见、可点到隐藏 input；
 * 空白屏幕点击仍是直接模式未运行时的快捷入口，不抢游戏触摸。
 */
describe("JAR 文件选择入口", () => {
  it("工具栏显式按钮调用无状态限制的 openFilePicker", () => {
    expect(app).toContain('aria-label="选择 JAR 文件"');
    expect(app).toContain('title="选择 JAR 文件（也可拖入）"');
    expect(app).toContain('@click="openFilePicker"');
    expect(app).toContain('<ToolIcon name="file" />');
    expect(app).toMatch(/function openFilePicker\(\): void \{\s*fileInput\.value\?\.click\(\);\s*\}/);
  });

  it("直接模式运行中不抢屏幕点击，未运行时仍可点屏幕选文件", () => {
    expect(app).toMatch(/function pickFile\(\): void \{\s*if \(!running\.value\) openFilePicker\(\);\s*\}/);
    expect(app).toContain('@click="pickFile"');
  });

  it("隐藏 input 接受 JAR 并在每次选择后清空值", () => {
    expect(app).toContain('accept=".jar,application/java-archive"');
    expect(app).toContain('@change="onFileChange"');
    expect(app).toMatch(/fileInput\.value!\.value = "";/);
  });

  it("ToolIcon 提供 file 图标分支", () => {
    expect(toolIcon).toContain('| "file"');
    expect(toolIcon).toContain("name === 'file'");
  });
});
