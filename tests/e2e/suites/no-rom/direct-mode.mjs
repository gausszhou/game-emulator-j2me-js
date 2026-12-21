import { mkdir, writeFile } from "node:fs/promises";
import { delay } from "../../lib/util.mjs";

export default {
  id: "direct-mode",
  group: "no-rom",
  title: "直接运行模式分辨率切换验收",
  timeoutMs: 120_000,
  requires: { web: true, chrome: true, roms: [] },
  async run(ctx) {
    const SHOTS = ctx.outDir;
    const baseUrl = new URL((await ctx.ensureWeb()).url);
    baseUrl.searchParams.set("os", "0");
    baseUrl.searchParams.set("jar", "hello-canvas.jar");
    const URL_BASE = baseUrl.toString();
    await mkdir(SHOTS, { recursive: true });
    const { client } = await ctx.launchBrowser({ windowSize: "800,700" });
    const { send, evaluate, waitFor, runtimeErrors } = client;

    const BG = [0x10, 0x20, 0x30, 0xff];
    const SKELETON_BORDER = [0x3d, 0x5a, 0x5a, 0xff];

    function expect(condition, message, detail) {
      if (condition) return;
      const suffix = detail === undefined ? "" : `：${JSON.stringify(detail)}`;
      throw new Error(`${message}${suffix}`);
    }

    function sameColor(actual, expected) {
      return Array.isArray(actual) && actual.every((value, index) => value === expected[index]);
    }

    /** 只截 canvas 元素，避免被视口裁掉。 */
    async function shot(name) {
      const rect = await evaluate(`(() => {
        const el = document.querySelector("canvas");
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { x: r.x, y: r.y, width: r.width, height: r.height };
      })()`);
      const clip = rect ? { ...rect, scale: 1 } : undefined;
      const { data } = await send("Page.captureScreenshot", {
        format: "png",
        ...(clip ? { clip } : {}),
      });
      await writeFile(`${SHOTS}/${name}.png`, Buffer.from(data, "base64"));
      ctx.artifact(`${SHOTS}/${name}.png`);
      console.log(`  截图 ${name}.png`);
    }

  /** 读取当前 canvas 像素、尺寸与调试钩子状态，供各步骤断言。 */
  const readState = () =>
    evaluate(`(() => {
      const el = document.querySelector("canvas");
      const j2me = window.__j2me;
      let canvas = null;
      let pixels = null;
      if (el) {
        const frame = window.__j2meFrame?.snapshot?.();
        const context = frame ? null : el.getContext("2d");
        const imageData = frame ? frame.pixels : context?.getImageData(0, 0, el.width, el.height).data;
        const at = (x, y) => {
          if (!imageData) return null;
          const width = frame ? frame.width : el.width;
          const index = (y * width + x) * 4;
          return [imageData[index], imageData[index + 1], imageData[index + 2], imageData[index + 3]];
        };
        let white = 0;
        let distinct = 0;
        if (imageData) {
          const colors = new Set();
          for (let i = 0; i < imageData.length; i += 4) {
            if (imageData[i] === 255 && imageData[i + 1] === 255 && imageData[i + 2] === 255) white += 1;
            if ((i & 63) === 0) colors.add((imageData[i] << 16) | (imageData[i + 1] << 8) | imageData[i + 2]);
          }
          distinct = colors.size;
        }
        canvas = {
          width: el.width,
          height: el.height,
          cssWidth: el.getBoundingClientRect().width,
          cssHeight: el.getBoundingClientRect().height,
        };
        pixels = {
          topLeft: at(0, 0),
          topRight: at(el.width - 1, 0),
          bottomLeft: at(0, el.height - 1),
          bottomRight: at(el.width - 1, el.height - 1),
          white,
          distinct,
        };
      }
      const diag = window.__j2meDiag;
      return {
        osMode: typeof window.__os !== "undefined",
        j2me: j2me
          ? {
              screenSize: j2me.screenSize ?? null,
              surfaceSize: j2me.surfaceSize ?? null,
              deviceProfile: j2me.deviceProfile ?? null,
              platform: j2me.platform ?? null,
              running: j2me.running ?? false,
              status: j2me.status ?? null,
            }
          : null,
        canvas,
        pixels,
        stored: localStorage.getItem("j2me:screen-size"),
        storedDevice: localStorage.getItem("j2me:device-profile"),
        storedFontSize: localStorage.getItem("j2me:font-size"),
        settingsOpen: Boolean(document.querySelector(".settings")),
        diagErrors: diag
          ? diag.snapshot().filter((entry) => entry.level === "error").length
          : null,
      };
    })()`);

  async function openSettings() {
    const opened = await evaluate(`(() => {
      if (document.querySelector(".settings")) return true;
      const button = document.querySelector('button[aria-label="设置"]');
      if (!button) return false;
      button.click();
      return true;
    })()`);
    expect(opened, "找不到设置按钮");
    await waitFor("Boolean(document.querySelector('.settings'))", "设置面板打开");
  }

  async function closeSettings() {
    await evaluate(`document.querySelector('button[aria-label="关闭设置"]')?.click()`);
    await delay(150);
  }

  async function clickSettingButton(groupLabel, label) {
    return evaluate(`(() => {
      const group = document.querySelector('.settings__group[aria-label=${JSON.stringify(groupLabel)}]');
      const button = group
        ? [...group.querySelectorAll("button")].find((item) => item.textContent?.trim() === ${JSON.stringify(label)})
        : undefined;
      if (!button) return false;
      button.click();
      return true;
    })()`);
  }

  /** 读取直接模式虚拟时钟在真实毫秒内的推进量（需 MIDlet 正在运行）。 */
  const measureVirtualClock = (ms = 300) =>
    evaluate(`(async () => {
      const j2me = window.__j2me;
      const realStart = Date.now();
      const virtualStart = j2me?.virtualNow?.() ?? null;
      await new Promise((resolve) => setTimeout(resolve, ${ms}));
      return {
        realElapsed: Date.now() - realStart,
        virtualElapsed: virtualStart === null ? null : (j2me?.virtualNow?.() ?? 0) - virtualStart,
      };
    })()`);

  async function setDeviceProfile(profileId) {
    await openSettings();
    const picked = await evaluate(`(() => {
      const select = document.querySelector('select[aria-label="设备档案"]');
      if (!select) return false;
      select.value = ${JSON.stringify(profileId)};
      select.dispatchEvent(new Event("change", { bubbles: true }));
      return select.value === ${JSON.stringify(profileId)};
    })()`);
    expect(picked, `设置面板缺少设备档案 ${profileId}`);
    await delay(350);
    await closeSettings();
  }

  async function assertActiveSize(size, sizeId, label) {
    const state = await readState();
    expect(!state.osMode, `${label}：不应挂载 OS 外壳`, state);
    expect(state.j2me?.running === true, `${label}：MIDlet 应在运行`, state);
    expect(state.j2me?.screenSize === sizeId, `${label}：调试钩子分辨率未同步`, state);
    expect(
      state.j2me?.surfaceSize?.width === size.width &&
        state.j2me?.surfaceSize?.height === size.height,
      `${label}：DisplayHost surface 尺寸不对`,
      state.j2me?.surfaceSize,
    );
    expect(
      state.canvas?.width === size.width && state.canvas?.height === size.height,
      `${label}：canvas 内在尺寸不对`,
      state.canvas,
    );
    expect(state.stored === null, `${label}：不应再写入独立分辨率持久化`, state.stored);
    expect(state.pixels?.white > 0, `${label}：画面没有绘制，缺少白色 HI`, state.pixels);
    for (const corner of ["topLeft", "topRight", "bottomLeft", "bottomRight"]) {
      expect(
        sameColor(state.pixels?.[corner], BG),
        `${label}：${corner} 没有按新尺寸填充背景`,
        state.pixels?.[corner],
      );
    }
    expect(state.diagErrors === 0, `${label}：诊断里有错误`, state.diagErrors);
    return state;
  }

  await send("Page.enable");
  await send("Runtime.enable");

  console.log("1. 直接运行模式默认 240×320");
  await send("Page.navigate", { url: URL_BASE });
  await waitFor(
    "Boolean(window.__j2me?.running && window.__j2me?.surfaceSize)",
    "hello-canvas 启动",
  );
  await delay(300);
  const initial = await assertActiveSize(
    { width: 240, height: 320 },
    "240x320",
    "初始画面",
  );
  console.log(
    `   surface=${initial.j2me.surfaceSize.width}×${initial.j2me.surfaceSize.height}，` +
      `canvas=${initial.canvas.width}×${initial.canvas.height}`,
  );
  await shot("01-direct-240x320");

  console.log("1.1 设置面板游戏速度：默认 1×，切 2× 后虚拟时钟约两倍速推进");
  await openSettings();
  const selectionState = await evaluate(`(() => {
    const probe = (selector) => {
      const target = document.querySelector(selector);
      if (!target) return null;
      const event = new Event("selectstart", { bubbles: true, cancelable: true });
      const notCanceled = target.dispatchEvent(event);
      return { notCanceled, defaultPrevented: event.defaultPrevented };
    };
    return { hint: probe(".settings__hint"), device: probe(".device") };
  })()`);
  expect(
    selectionState.hint?.notCanceled === true && selectionState.hint.defaultPrevented === false,
    "设置面板文字应可选中（selectstart 不应被阻止）",
    selectionState,
  );
  expect(
    selectionState.device?.notCanceled === false && selectionState.device.defaultPrevented === true,
    "机身仍应禁用长按选词（selectstart 被阻止）",
    selectionState,
  );
  const vconsoleBefore = await evaluate(`(() => ({
    loaded: Boolean(document.querySelector("#__vconsole")),
    stored: localStorage.getItem("j2me:show-vconsole"),
  }))()`);
  expect(
    vconsoleBefore.loaded === false && vconsoleBefore.stored !== "1",
    "vConsole 默认不应展示",
    vconsoleBefore,
  );
  const vconsoleToggled = await evaluate(`(async () => {
    const toggle = document
      .querySelector("#show-vconsole-label")
      ?.closest(".settings__row")
      ?.querySelector(".settings__switch");
    if (!toggle) return null;
    const waitFor = async (predicate) => {
      for (let index = 0; index < 50; index += 1) {
        if (predicate()) return true;
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      return predicate();
    };
    const switchVisible = () => {
      const element = document.querySelector(".vc-switch");
      return Boolean(element) && getComputedStyle(element).display !== "none";
    };
    toggle.click();
    const on = await waitFor(switchVisible);
    const stateOn = {
      visible: switchVisible(),
      stored: localStorage.getItem("j2me:show-vconsole"),
      checked: toggle.getAttribute("aria-checked"),
    };
    toggle.click();
    const off = await waitFor(() => !switchVisible());
    const stateOff = {
      visible: switchVisible(),
      panelOpen: document.querySelector("#__vconsole")?.classList.contains("vc-toggle") ?? false,
      stored: localStorage.getItem("j2me:show-vconsole"),
      checked: toggle.getAttribute("aria-checked"),
    };
    toggle.click();
    const reOn = await waitFor(switchVisible);
    toggle.click();
    const reOff = await waitFor(() => !switchVisible());
    return { on, stateOn, off, stateOff, reOn, reOff };
  })()`);
  expect(
    vconsoleToggled &&
      vconsoleToggled.on === true &&
      vconsoleToggled.stateOn.visible === true &&
      vconsoleToggled.stateOn.checked === "true" &&
      vconsoleToggled.stateOn.stored === "1" &&
      vconsoleToggled.off === true &&
      vconsoleToggled.stateOff.visible === false &&
      vconsoleToggled.stateOff.panelOpen === false &&
      vconsoleToggled.stateOff.checked === "false" &&
      vconsoleToggled.stateOff.stored === "0" &&
      vconsoleToggled.reOn === true &&
      vconsoleToggled.reOff === true,
    "设置面板开关应能显示并隐藏 vConsole，且持久化选择",
    vconsoleToggled,
  );
  const keypadBefore = await evaluate(`(() => ({
    visible: Boolean(document.querySelector(".device__numpad")),
    checked: document
      .querySelector("#show-keypad-label")
      ?.closest(".settings__row")
      ?.querySelector(".settings__switch")
      ?.getAttribute("aria-checked") ?? null,
    stored: localStorage.getItem("j2me:show-keypad"),
  }))()`);
  expect(
    keypadBefore.visible === true &&
      keypadBefore.checked === "true" &&
      keypadBefore.stored === "1",
    "数字键盘默认应显示并选中开关",
    keypadBefore,
  );
  const keypadToggled = await evaluate(`(async () => {
    const toggle = document
      .querySelector("#show-keypad-label")
      ?.closest(".settings__row")
      ?.querySelector(".settings__switch");
    if (!toggle) return null;
    const visible = () => Boolean(document.querySelector(".device__numpad"));
    const snapshot = () => ({
      visible: visible(),
      checked: toggle.getAttribute("aria-checked"),
      stored: localStorage.getItem("j2me:show-keypad"),
    });
    toggle.click();
    await new Promise((resolve) => setTimeout(resolve, 120));
    const hidden = snapshot();
    toggle.click();
    await new Promise((resolve) => setTimeout(resolve, 120));
    return { hidden, shown: snapshot() };
  })()`);
  expect(
    keypadToggled &&
      keypadToggled.hidden.visible === false &&
      keypadToggled.hidden.checked === "false" &&
      keypadToggled.hidden.stored === "0" &&
      keypadToggled.shown.visible === true &&
      keypadToggled.shown.checked === "true" &&
      keypadToggled.shown.stored === "1",
    "数字键盘开关应能隐藏/显示数字键盘并持久化选择",
    keypadToggled,
  );
  const positionButtons = await evaluate(`(() => {
    const group = document.querySelector('.settings__group[aria-label="机身位置"]');
    return group
      ? [...group.querySelectorAll("button")].map((item) => ({
          label: item.textContent?.trim() ?? "",
          pressed: item.getAttribute("aria-pressed") === "true",
        }))
      : null;
  })()`);
  expect(
    Array.isArray(positionButtons) &&
      positionButtons.map((item) => item.label).join(",") === "居上,居中,居下" &&
      positionButtons[0]?.pressed === true &&
      positionButtons[1]?.pressed === false &&
      positionButtons[2]?.pressed === false,
    "机身位置应提供居上 / 居中 / 居下三档且默认居上",
    positionButtons,
  );
  // 默认 800×700 视口里手机几乎占满高度，切到更高的视口才能验证自动外边距生效。
  await send("Emulation.setDeviceMetricsOverride", {
    width: 800,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
  });
  const positionToggled = await evaluate(`(async () => {
    const group = document.querySelector('.settings__group[aria-label="机身位置"]');
    const button = (label) =>
      [...(group?.querySelectorAll("button") ?? [])].find(
        (item) => item.textContent?.trim() === label,
      );
    const snapshot = () => {
      const rect = document.querySelector(".device")?.getBoundingClientRect();
      return {
        className: document.querySelector(".app")?.className ?? "",
        top: rect?.top ?? null,
        stored: localStorage.getItem("j2me:device-position"),
      };
    };
    if (!button("居中") || !button("居下") || !button("居上")) return null;
    const initial = snapshot();
    button("居中").click();
    await new Promise((resolve) => setTimeout(resolve, 120));
    const center = snapshot();
    button("居下").click();
    await new Promise((resolve) => setTimeout(resolve, 120));
    const bottom = snapshot();
    button("居上").click();
    await new Promise((resolve) => setTimeout(resolve, 120));
    return { initial, center, bottom, restored: snapshot() };
  })()`);
  await send("Emulation.clearDeviceMetricsOverride");
  expect(
    positionToggled &&
      positionToggled.initial.className.includes("app--device-top") &&
      positionToggled.center.className.includes("app--device-center") &&
      positionToggled.center.stored === "center" &&
      positionToggled.bottom.className.includes("app--device-bottom") &&
      positionToggled.bottom.stored === "bottom" &&
      positionToggled.restored.className.includes("app--device-top") &&
      positionToggled.restored.stored === "top" &&
      positionToggled.center.top > positionToggled.initial.top &&
      positionToggled.bottom.top > positionToggled.center.top,
    "机身位置切换应移动手机模型并持久化选择",
    positionToggled,
  );
  const modeButtons = await evaluate(`(() => {
    const group = document.querySelector('.settings__group[aria-label="运行模式"]');
    return group
      ? [...group.querySelectorAll("button")].map((item) => ({
          label: item.textContent?.trim() ?? "",
          pressed: item.getAttribute("aria-pressed") === "true",
        }))
      : null;
  })()`);
  expect(
    Array.isArray(modeButtons) &&
      modeButtons.length === 2 &&
      modeButtons[0]?.label === "OS 模式" &&
      modeButtons[0]?.pressed === false &&
      modeButtons[1]?.label === "直接模式" &&
      modeButtons[1]?.pressed === true,
    "运行模式应提供 OS 模式 / 直接模式，且直接模式入口应选中直接模式",
    modeButtons,
  );
  // URL 覆盖进入直接模式时，再点当前已选中的直接模式也应写入持久化默认值。
  await evaluate(`window.__modeSameMarker = true`);
  const sameModePicked = await clickSettingButton("运行模式", "直接模式");
  await delay(150);
  const sameModeState = await evaluate(`(() => ({
    stored: localStorage.getItem("j2me:mode"),
    osMode: Boolean(window.__os),
    running: Boolean(window.__j2me?.running),
    notReloaded: window.__modeSameMarker === true,
  }))()`);
  expect(
    sameModePicked &&
      sameModeState.stored === "direct" &&
      !sameModeState.osMode &&
      sameModeState.running &&
      sameModeState.notReloaded,
    "点击当前直接模式应持久化为默认且不重载页面",
    sameModeState,
  );
  const speedLabels = await evaluate(`(() => {
    const group = document.querySelector('.settings__group[aria-label="游戏速度"]');
    return group ? [...group.querySelectorAll("button")].map((item) => item.textContent?.trim()) : null;
  })()`);
  expect(
    Array.isArray(speedLabels) && speedLabels.join(",") === "1×,2×",
    "游戏速度应提供 1× / 2× 两档",
    speedLabels,
  );
  const initialSpeed = await evaluate(`(() => ({
    host: window.__j2me?.gameSpeed ?? null,
    stored: localStorage.getItem("j2me:game-speed"),
  }))()`);
  expect(initialSpeed.host === 1, "游戏速度默认应为 1×", initialSpeed);
  const oneXClock = await measureVirtualClock(300);
  expect(
    oneXClock.virtualElapsed !== null &&
      oneXClock.realElapsed > 0 &&
      oneXClock.virtualElapsed >= oneXClock.realElapsed * 0.5,
    "1× 下直接模式虚拟时钟未随逻辑帧推进",
    oneXClock,
  );
  const pickedTwice = await clickSettingButton("游戏速度", "2×");
  expect(pickedTwice, "找不到 2× 按钮");
  await delay(150);
  const twiceClock = await measureVirtualClock(300);
  const twiceState = await evaluate(`(() => ({
    host: window.__j2me?.gameSpeed ?? null,
    stored: localStorage.getItem("j2me:game-speed"),
  }))()`);
  console.log(`   1×：${JSON.stringify(oneXClock)}，2×：${JSON.stringify(twiceClock)}，${JSON.stringify(twiceState)}`);
  expect(
    twiceClock.virtualElapsed !== null &&
      twiceClock.realElapsed > 0 &&
      twiceClock.virtualElapsed >= twiceClock.realElapsed * 1.5,
    "2× 下直接模式虚拟时钟未按倍速推进",
    twiceClock,
  );
  expect(twiceState.host === 2 && twiceState.stored === "2", "2× 未生效或未持久化", twiceState);
  const pickedOnce = await clickSettingButton("游戏速度", "1×");
  expect(pickedOnce, "找不到 1× 按钮");
  await delay(150);
  const onceState = await evaluate(`(() => ({
    host: window.__j2me?.gameSpeed ?? null,
    stored: localStorage.getItem("j2me:game-speed"),
  }))()`);
  expect(onceState.host === 1 && onceState.stored === "1", "1× 未恢复或未持久化", onceState);
  const frameRateLabels = await evaluate(`(() => {
    const group = document.querySelector('.settings__group[aria-label="逻辑帧率"]');
    return group ? [...group.querySelectorAll("button")].map((item) => item.textContent?.trim()) : null;
  })()`);
  expect(
    Array.isArray(frameRateLabels) &&
      frameRateLabels.join(",") === "10 Hz,15 Hz,30 Hz,60 Hz",
    "逻辑帧率应提供 10 / 15 / 30 / 60 Hz 档位",
    frameRateLabels,
  );
  const initialFrameRate = await evaluate(`window.__j2me?.logicFrameRate ?? null`);
  expect(initialFrameRate === 60, "逻辑帧率默认应为 60 Hz", initialFrameRate);
  const pickedLowRate = await clickSettingButton("逻辑帧率", "15 Hz");
  expect(pickedLowRate, "找不到 15 Hz 按钮");
  await delay(150);
  const lowRateState = await evaluate(`(() => ({
    host: window.__j2me?.logicFrameRate ?? null,
    stored: localStorage.getItem("j2me:logic-fps"),
  }))()`);
  const lowRateClock = await measureVirtualClock(300);
  expect(
    lowRateState.host === 15 && lowRateState.stored === "15",
    "15 Hz 未生效或未持久化",
    lowRateState,
  );
  expect(
    lowRateClock.virtualElapsed !== null &&
      lowRateClock.realElapsed > 0 &&
      lowRateClock.virtualElapsed >= lowRateClock.realElapsed * 0.6 &&
      lowRateClock.virtualElapsed <= lowRateClock.realElapsed * 1.4,
    "降低逻辑帧率不应改变 1× 虚拟时钟速率",
    lowRateClock,
  );
  const pickedLowRateTwice = await clickSettingButton("游戏速度", "2×");
  expect(pickedLowRateTwice, "找不到 2× 按钮");
  await delay(150);
  const lowRateTwiceClock = await measureVirtualClock(300);
  const lowRateTwiceState = await evaluate(`(() => ({
    speed: window.__j2me?.gameSpeed ?? null,
    rate: window.__j2me?.logicFrameRate ?? null,
  }))()`);
  expect(
    lowRateTwiceState.speed === 2 && lowRateTwiceState.rate === 15,
    "15 Hz + 2× 组合未同时生效",
    lowRateTwiceState,
  );
  expect(
    lowRateTwiceClock.virtualElapsed !== null &&
      lowRateTwiceClock.realElapsed > 0 &&
      lowRateTwiceClock.virtualElapsed >= lowRateTwiceClock.realElapsed * 1.4,
    "15 Hz 档位下 2× 虚拟时钟未按倍速推进",
    lowRateTwiceClock,
  );
  const pickedLowRateOnce = await clickSettingButton("游戏速度", "1×");
  expect(pickedLowRateOnce, "找不到 1× 按钮");
  await delay(150);
  const pickedDefaultRate = await clickSettingButton("逻辑帧率", "60 Hz");
  expect(pickedDefaultRate, "找不到 60 Hz 按钮");
  await delay(150);
  const defaultRateState = await evaluate(`(() => ({
    host: window.__j2me?.logicFrameRate ?? null,
    stored: localStorage.getItem("j2me:logic-fps"),
  }))()`);
  expect(
    defaultRateState.host === 60 && defaultRateState.stored === "60",
    "60 Hz 未恢复或未持久化",
    defaultRateState,
  );
  await closeSettings();

  console.log("2. 设备档案仅提供 S700 与 Nokia 6600（不含 N-Gage），切换 6600 176×220");
  await openSettings();
  const deviceOptions = await evaluate(`(() =>
    [...document.querySelectorAll('select[aria-label="设备档案"] option')].map((option) => ({
      value: option.value,
      label: option.textContent?.trim() ?? "",
    }))
  )()`);
  expect(
    deviceOptions.length === 2 &&
      deviceOptions.map((item) => item.value).join(",") === "sony-ericsson-s700,nokia-6600" &&
      !deviceOptions.some((item) => item.value === "nokia-ngage" || item.label.includes("N-Gage")),
    "设备档案应仅提供 S700 与 Nokia 6600，不提供 N-Gage",
    deviceOptions,
  );
  await closeSettings();
  await setDeviceProfile("nokia-6600");
  const small = await assertActiveSize(
    { width: 176, height: 220 },
    "176x220",
    "选择设备档案 Nokia 6600",
  );
  expect(small.j2me?.deviceProfile === "nokia-6600", "调试钩子设备档案未同步", small.j2me?.deviceProfile);
  expect(small.j2me?.platform?.includes("Nokia6600") === true, "平台串未切到 Nokia6600", small.j2me?.platform);
  expect(small.storedDevice === "nokia-6600", "设备档案未持久化", small.storedDevice);
  console.log(
    `   surface=${small.j2me.surfaceSize.width}×${small.j2me.surfaceSize.height}，` +
      `canvas=${small.canvas.width}×${small.canvas.height}，deviceStored=${small.storedDevice}`,
  );
  await shot("02-direct-176x220");

  console.log("3. 切回 Sony Ericsson S700（240×320）");
  await setDeviceProfile("sony-ericsson-s700");
  const large = await assertActiveSize(
    { width: 240, height: 320 },
    "240x320",
    "切换设备档案 Sony Ericsson S700",
  );
  expect(large.storedDevice === "sony-ericsson-s700", "设备档案未持久化", large.storedDevice);
  await shot("03-direct-240x320");

  console.log("4. 选择 Nokia 6600（176×220）并刷新，验证设备档案恢复分辨率");
  await setDeviceProfile("nokia-6600");
  await send("Page.navigate", { url: URL_BASE });
  await waitFor(
    "Boolean(window.__j2me?.running && window.__j2me?.surfaceSize)",
    "刷新后 hello-canvas 启动",
  );
  await delay(300);
  const restored = await assertActiveSize(
    { width: 176, height: 220 },
    "176x220",
    "刷新恢复 Nokia 6600",
  );
  expect(restored.j2me?.deviceProfile === "nokia-6600", "刷新后设备档案未恢复", restored.j2me?.deviceProfile);
  expect(restored.storedDevice === "nokia-6600", "设备档案持久化值不对", restored.storedDevice);
  expect(restored.j2me?.platform?.includes("Nokia6600") === true, "平台串未切到 Nokia6600", restored.j2me?.platform);
  console.log(
    `   恢复后 surface=${restored.j2me.surfaceSize.width}×${restored.j2me.surfaceSize.height}，` +
      `canvas=${restored.canvas.width}×${restored.canvas.height}，deviceStored=${restored.storedDevice}`,
  );
  await shot("04-restored-nokia-6600");

  console.log("5. 无会话（JAR 加载失败）时占位画面也随设备档案重排");
  await evaluate(`localStorage.removeItem("j2me:device-profile")`);
  const missing = new URL(URL_BASE);
  missing.searchParams.set("os", "0");
  // 用一个必然连接失败的地址，让 loadDemo 走 fetch 失败分支、保持占位画面。
  // 不能直接写 __missing__.jar：Vite preview 会对未知路径回退 index.html，
  // 页面会把 HTML 当成 JAR 解析并在控制台报错。
  missing.searchParams.set("jar", "http://127.0.0.1:1/__missing__.jar");
  await send("Page.navigate", { url: missing.toString() });
  await waitFor(
    `(() => {
      const el = document.querySelector("canvas");
      if (!el || el.width !== 240 || el.height !== 320) return false;
      const frame = window.__j2meFrame?.snapshot?.();
      if (!frame) return false;
      return frame.pixels[0] === 0x3d && frame.pixels[1] === 0x5a && frame.pixels[2] === 0x5a;
    })()`,
    "默认占位画面",
  );
  await setDeviceProfile("nokia-6600");
  await waitFor(
    `(() => {
      const el = document.querySelector("canvas");
      if (!el || el.width !== 176 || el.height !== 220) return false;
      const frame = window.__j2meFrame?.snapshot?.();
      if (!frame) return false;
      const index = (219 * frame.width + 175) * 4;
      return frame.pixels[index] === 0x3d && frame.pixels[index + 1] === 0x5a && frame.pixels[index + 2] === 0x5a;
    })()`,
    "176×220 占位画面",
  );
  const placeholder = await readState();
  expect(placeholder.j2me === null, "占位模式不应启动 MIDlet", placeholder);
  expect(placeholder.storedDevice === "nokia-6600", "占位模式设备档案未持久化", placeholder.storedDevice);
  expect(placeholder.pixels?.distinct > 3, "占位画面内容过于单调", placeholder.pixels);
  expect(
    sameColor(placeholder.pixels?.topLeft, SKELETON_BORDER) &&
      sameColor(placeholder.pixels?.bottomRight, SKELETON_BORDER),
    "占位画面边框颜色不对",
    placeholder.pixels,
  );
  console.log(
    `   占位 canvas=${placeholder.canvas.width}×${placeholder.canvas.height}，` +
      `deviceStored=${placeholder.storedDevice}`,
  );
  await shot("05-placeholder-176x220");

  console.log("6. ?device= 参数启动时覆盖档案与原生分辨率（Nokia 6600，176×220）");
  const deviceUrl = new URL(URL_BASE);
  deviceUrl.searchParams.set("device", "nokia-6600");
  await send("Page.navigate", { url: deviceUrl.toString() });
  await waitFor(
    "Boolean(window.__j2me?.running && window.__j2me?.surfaceSize)",
    "?device= 启动 hello-canvas",
  );
  await delay(300);
  const nokia6600 = await assertActiveSize(
    { width: 176, height: 220 },
    "176x220",
    "?device=nokia-6600",
  );
  expect(
    nokia6600.j2me?.deviceProfile === "nokia-6600",
    "?device= 未切换设备档案",
    nokia6600.j2me?.deviceProfile,
  );
  expect(
    nokia6600.j2me?.platform?.includes("Nokia6600") === true,
    "?device= 平台串未切换",
    nokia6600.j2me?.platform,
  );
  console.log(
    `   surface=${nokia6600.j2me.surfaceSize.width}×${nokia6600.j2me.surfaceSize.height}，` +
      `platform=${nokia6600.j2me.platform}`,
  );
  await shot("06-device-url-nokia-6600");

  console.log("7. 设置面板切换运行模式：直接模式 → OS 模式 → 直接模式");
  await openSettings();
  const pickedOs = await clickSettingButton("运行模式", "OS 模式");
  expect(pickedOs, "找不到 OS 模式按钮");
  await waitFor("Boolean(window.__os)", "切换到 OS 模式后重新加载", 15000);
  const osState = await evaluate(`(() => ({
    osMode: Boolean(window.__os),
    stored: localStorage.getItem("j2me:mode"),
    query: new URLSearchParams(location.search).get("os"),
    hasJar: new URLSearchParams(location.search).has("jar"),
  }))()`);
  console.log(`   切到 OS 模式：${JSON.stringify(osState)}`);
  expect(
    osState.osMode &&
      osState.stored === "os" &&
      osState.query === null &&
      osState.hasJar === false,
    "切换后未进入 OS 模式、未持久化或 URL 仍含覆盖参数",
    osState,
  );
  await openSettings();
  const pickedDirect = await clickSettingButton("运行模式", "直接模式");
  expect(pickedDirect, "找不到直接模式按钮");
  await waitFor("Boolean(window.__j2me?.running)", "切回直接模式后重新加载", 15000);
  const directState = await evaluate(`(() => ({
    osMode: Boolean(window.__os),
    stored: localStorage.getItem("j2me:mode"),
    query: new URLSearchParams(location.search).get("os"),
    hasJar: new URLSearchParams(location.search).has("jar"),
  }))()`);
  console.log(`   切回直接模式：${JSON.stringify(directState)}`);
  expect(
    !directState.osMode &&
      directState.stored === "direct" &&
      directState.query === null &&
      directState.hasJar === false,
    "切回直接模式失败、未持久化或 URL 仍含覆盖参数",
    directState,
  );

  expect(runtimeErrors.length === 0, "浏览器运行期出现错误", runtimeErrors);
  console.log("直接运行模式分辨率切换验收通过");
  ctx.check("直接运行模式分辨率切换验收通过", true);
    return { data: { runtimeErrors } };
  },
};
