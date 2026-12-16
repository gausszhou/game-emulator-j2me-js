import { describe, expect, it } from "vitest";
import { Shell } from "../src/shell.ts";
import { KEY } from "../src/input.ts";
import { SCREEN, SOFTKEY_BAR_HEIGHT, STATUS_BAR_HEIGHT, appArea } from "../src/types.ts";

/**
 * S3：应用视图的合成与按键路由。
 *
 * 这一层不跑真实 MIDlet，用一个假应用把「应用 surface → 应用区」的落点、
 * 全屏时的布局变化、以及按键归属（OS 保留 vs 透传）固定下来。
 */
const FIXED = new Date(2026, 11, 14, 10, 30, 0);

/** 假应用：整块 surface 填成同一个颜色，便于断言「贴到哪儿了」。 */
class FakeApp {
  readonly color: [number, number, number];
  readonly isFullscreen = false;
  readonly status = "running";
  pressed: number[] = [];
  released: number[] = [];
  paused = false;
  destroyed = false;
  readonly surface: { width: number; height: number; pixels: Uint8ClampedArray };

  constructor(height: number, color: [number, number, number], width: number = SCREEN.width) {
    this.color = color;
    this.surface = {
      width,
      height,
      pixels: new Uint8ClampedArray(width * height * 4),
    };
    for (let i = 0; i < this.surface.pixels.length; i += 4) {
      this.surface.pixels[i] = color[0];
      this.surface.pixels[i + 1] = color[1];
      this.surface.pixels[i + 2] = color[2];
      this.surface.pixels[i + 3] = 255;
    }
  }

  step(): boolean {
    return true;
  }

  keyPressed(code: number): boolean {
    this.pressed.push(code);
    return true;
  }

  keyReleased(code: number): void {
    this.released.push(code);
  }

  pause(): void {
    this.paused = true;
  }

  destroy(): void {
    this.destroyed = true;
  }
}

const pixelAt = (shell: Shell, x: number, y: number): [number, number, number] => {
  const pixels = shell.screen.surface.pixels;
  const at = (y * shell.screen.width + x) * 4;
  return [pixels[at]!, pixels[at + 1]!, pixels[at + 2]!];
};

describe("Shell：应用视图合成", () => {
  it("应用帧贴在状态栏下方，应用区内像素与应用一致", () => {
    const shell = new Shell({ clock: () => FIXED });
    const area = appArea(false);
    const app = new FakeApp(area.height, [10, 200, 30]);
    shell.launch(app);
    shell.render();

    expect(shell.currentView).toBe("app");
    // 应用区第一行（状态栏下沿）应是应用颜色。
    expect(pixelAt(shell, 120, area.y)).toEqual([10, 200, 30]);
    // 应用区内部也是应用颜色。
    expect(pixelAt(shell, 120, area.y + 100)).toEqual([10, 200, 30]);
    // 状态栏区域被状态栏覆盖，不是应用颜色。
    expect(pixelAt(shell, 120, 2)).not.toEqual([10, 200, 30]);
  });

  it("176×208 下应用区为 176×160，软键栏贴在新屏幕底部", () => {
    const shell = new Shell({ clock: () => FIXED, screenSize: "176x208" });
    const area = appArea(false, { width: 176, height: 208 });
    const app = new FakeApp(area.height, [10, 200, 30], 176);
    shell.launch(app);
    shell.render();

    expect(shell.screen.width).toBe(176);
    expect(shell.screen.height).toBe(208);
    expect(area).toEqual({ y: STATUS_BAR_HEIGHT, height: 160 });
    expect(pixelAt(shell, 100, area.y)).toEqual([10, 200, 30]);
    expect(pixelAt(shell, 100, area.y + 100)).toEqual([10, 200, 30]);
    expect(pixelAt(shell, 100, 208 - SOFTKEY_BAR_HEIGHT + 4)).not.toEqual([10, 200, 30]);
  });

  it("应用区高度 = 320 - 状态栏 - 软键栏", () => {
    const area = appArea(false);
    expect(area.y).toBe(STATUS_BAR_HEIGHT);
    expect(area.height).toBe(SCREEN.height - STATUS_BAR_HEIGHT - SOFTKEY_BAR_HEIGHT);
  });

  it("软键栏画在底部，覆盖应用最后几行", () => {
    const shell = new Shell({ clock: () => FIXED });
    const area = appArea(false);
    const app = new FakeApp(area.height, [10, 200, 30]);
    shell.launch(app);
    shell.render();

    const bottomY = SCREEN.height - SOFTKEY_BAR_HEIGHT + 4;
    expect(pixelAt(shell, 120, bottomY)).not.toEqual([10, 200, 30]);
  });
});

describe("Shell：按键路由", () => {
  it("应用视图下方向键与确认键透传给应用，OS 不消费", () => {
    const shell = new Shell({ clock: () => FIXED });
    const app = new FakeApp(appArea(false).height, [0, 0, 0]);
    shell.launch(app);

    shell.handleKey(KEY.up);
    shell.handleKey(KEY.select);
    expect(app.pressed).toEqual([KEY.up, KEY.select]);
    // 视图没变，说明没被 OS 当成菜单导航。
    expect(shell.currentView).toBe("app");
  });

  it("右软键作为软键 2（-7）透传给应用，不直接退出", () => {
    const shell = new Shell({ clock: () => FIXED });
    const app = new FakeApp(appArea(false).height, [0, 0, 0]);
    shell.launch(app);

    shell.handleKey(KEY.softRight);
    shell.handleKeyUp(KEY.softRight);
    expect(app.pressed).toEqual([-7]);
    expect(app.released).toEqual([-7]);
    expect(app.destroyed).toBe(false);
    expect(shell.currentView).toBe("app");
    expect(shell.foreground).toBe(app);
  });

  it("挂断键暂停应用并切到后台回菜单，不销毁会话", () => {
    const shell = new Shell({ clock: () => FIXED });
    const app = new FakeApp(appArea(false).height, [0, 0, 0]);
    shell.launch(app);

    shell.hangup();
    expect(app.paused).toBe(true);
    expect(app.destroyed).toBe(false);
    expect(shell.currentView).toBe("menu");
    expect(shell.foreground).toBeUndefined();
  });

  it("左软键作为「选项」交给应用，不当成退出", () => {
    const shell = new Shell({ clock: () => FIXED });
    const app = new FakeApp(appArea(false).height, [0, 0, 0]);
    shell.launch(app);

    shell.handleKey(KEY.softLeft);
    expect(app.pressed).toEqual([-6]);
    expect(app.destroyed).toBe(false);
    expect(shell.currentView).toBe("app");
  });

  it("松键也交给应用，保证 pressed/released 成对", () => {
    const shell = new Shell({ clock: () => FIXED });
    const app = new FakeApp(appArea(false).height, [0, 0, 0]);
    shell.launch(app);

    shell.handleKeyUp(KEY.up);
    expect(app.released).toEqual([KEY.up]);
  });

  it("挂断只回调 onAppBackground（会话保留），closeApp 才回调 onAppExit", () => {
    let exited = 0;
    let backgrounded = 0;
    const shell = new Shell({
      clock: () => FIXED,
      onAppExit: () => (exited += 1),
      onAppBackground: () => (backgrounded += 1),
    });
    const app = new FakeApp(appArea(false).height, [0, 0, 0]);
    shell.launch(app);

    shell.hangup();
    expect(backgrounded).toBe(1);
    expect(exited).toBe(0);

    shell.launch(app);
    shell.closeApp();
    expect(exited).toBe(1);
  });

  it("应用视图下的数字键透传，不触发菜单翻页", () => {
    const shell = new Shell({ clock: () => FIXED });
    const app = new FakeApp(appArea(false).height, [0, 0, 0]);
    shell.launch(app);

    // 数字键就是原始 ASCII 码（0x35 = '5'），不带命名常量。
    shell.handleKey(0x35);
    expect(app.pressed).toEqual([0x35]);
  });
});

describe("Shell：全屏应用", () => {
  it("全屏时应用区占满整屏，且不画两条栏", () => {
    const shell = new Shell({ clock: () => FIXED });
    const app = new FakeApp(SCREEN.height, [7, 8, 9]);
    // 伪造全屏状态：真实场景由 RuntimeSession 在 setFullScreenMode 时置位。
    Object.defineProperty(app, "isFullscreen", { get: () => true });
    shell.launch(app);
    shell.render();

    // 第一行就是应用（没有状态栏）。
    expect(pixelAt(shell, 120, 0)).toEqual([7, 8, 9]);
    // 最后一行也是应用（没有软键栏）。
    expect(pixelAt(shell, 120, SCREEN.height - 1)).toEqual([7, 8, 9]);
  });
});
