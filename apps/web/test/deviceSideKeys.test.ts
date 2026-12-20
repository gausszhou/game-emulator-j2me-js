import { describe, expect, it } from "vitest";
import app from "../src/App.vue?raw";

/**
 * 息屏与音量不再占用顶部工具栏，改为机身右侧的电源键与音量键。
 */
describe("机身侧键", () => {
  it("顶部工具栏不再有息屏与音量按钮", () => {
    const toolbar = app.slice(
      app.indexOf('<header class="toolbar">'),
      app.indexOf("</header>"),
    );
    expect(toolbar).not.toContain("toggleScreen");
    expect(toolbar).not.toContain("stepVolume");
    expect(toolbar).not.toContain('name="screen-off"');
    expect(toolbar).not.toContain('name="volume-up"');
  });

  it("电源键切换息屏，音量键上下调档", () => {
    expect(app).toContain('class="device__side" role="group" aria-label="机身侧键"');
    expect(app).toContain('class="device__side-key device__side-key--power"');
    expect(app).toContain('@click="toggleScreen"');
    expect(app).toContain('class="device__rocker" role="group" aria-label="音量键"');
    expect(app).toContain('@click="stepVolume(1)"');
    expect(app).toContain('@click="stepVolume(-1)"');
    expect(app).toMatch(/function stepVolume\(direction: 1 \| -1\): void \{/);
  });
});
