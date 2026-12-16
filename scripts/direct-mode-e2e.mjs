/**
 * 直接运行模式（`?os=0` / `?jar=`）的分辨率切换浏览器验收。
 *
 * 与 `os-shell-e2e.mjs` 互补：那个验证 Symbian 外壳内的分辨率切换，
 * 这个验证没有外壳时：
 *   1. 运行中的 MIDlet 切换 176×208 / 240×320 时，DisplayHost、canvas
 *      与 localStorage 同步，且画面按新尺寸重绘；
 *   2. 刷新后从 localStorage 恢复上次选择的分辨率；
 *   3. 还没有会话（JAR 加载失败/加载中）时，占位画面也随切换重排。
 *
 * 用法：
 *   pnpm build
 *   pnpm --filter @gausszhou/j2me-web preview --port 4180
 *   node scripts/direct-mode-e2e.mjs
 *
 * 可用 `DIRECT_URL` 覆盖入口（默认 `http://127.0.0.1:4180/?os=0&jar=hello-canvas.jar`），
 * `CDP_PORT` 覆盖调试端口（默认 9334）。
 */
import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";

const PORT = process.env.CDP_PORT ?? "9334";
const URL_BASE = process.env.DIRECT_URL ?? "http://127.0.0.1:4180/?os=0&jar=hello-canvas.jar";
const SHOTS = ".tmp/accept/direct";
const CHROME = process.env.CHROME ?? "google-chrome";

const BG = [0x10, 0x20, 0x30, 0xff];
const SKELETON_BORDER = [0x3d, 0x5a, 0x5a, 0xff];

await mkdir(SHOTS, { recursive: true });

const chrome = spawn(
  CHROME,
  [
    "--headless=new",
    "--no-sandbox",
    "--disable-gpu",
    "--hide-scrollbars",
    `--remote-debugging-port=${PORT}`,
    "--window-size=800,700",
    "about:blank",
  ],
  { stdio: "ignore" },
);

/** 等 DevTools 端口就绪。 */
async function waitForPort() {
  for (let i = 0; i < 60; i += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${PORT}/json/version`);
      if (response.ok) return;
    } catch {
      /* 还没起来 */
    }
    await delay(200);
  }
  throw new Error(`Chrome 调试端口 ${PORT} 未就绪`);
}

function expect(condition, message, detail) {
  if (condition) return;
  const suffix = detail === undefined ? "" : `：${JSON.stringify(detail)}`;
  throw new Error(`${message}${suffix}`);
}

function sameColor(actual, expected) {
  return Array.isArray(actual) && actual.every((value, index) => value === expected[index]);
}

try {
  await waitForPort();
  const targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
  const page = targets.find((target) => target.type === "page");
  if (!page) throw new Error("没有可用页面");

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve) => ws.addEventListener("open", resolve, { once: true }));

  let nextId = 1;
  const pending = new Map();
  const runtimeErrors = [];
  ws.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
    if (message.method === "Runtime.exceptionThrown") {
      const details = message.params.exceptionDetails;
      runtimeErrors.push(details.exception?.description ?? details.text ?? "未知异常");
      return;
    }
    if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") {
      runtimeErrors.push(message.params.args.map((arg) => arg.value ?? arg.description ?? "").join(" "));
      return;
    }
    const resolve = pending.get(message.id);
    if (!resolve) return;
    pending.delete(message.id);
    resolve(message);
  });
  const send = (method, params = {}) =>
    new Promise((resolve, reject) => {
      const id = nextId++;
      pending.set(id, (message) => {
        if (message.error) reject(new Error(`${method}: ${message.error.message}`));
        else resolve(message.result);
      });
      ws.send(JSON.stringify({ id, method, params }));
    });

  const evaluate = async (expression) => {
    const result = await send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description ?? "求值失败");
    }
    return result.result?.value;
  };

  async function waitFor(expression, description, timeoutMs = 10000) {
    const deadline = Date.now() + timeoutMs;
    while (Date.now() < deadline) {
      const value = await evaluate(expression);
      if (value) return value;
      await delay(100);
    }
    throw new Error(`等待超时：${description}`);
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
        const context = el.getContext("2d");
        const at = (x, y) => {
          if (!context) return null;
          const data = context.getImageData(x, y, 1, 1).data;
          return [data[0], data[1], data[2], data[3]];
        };
        let white = 0;
        let distinct = 0;
        if (context) {
          const width = el.width;
          const height = el.height;
          const image = context.getImageData(0, 0, width, height).data;
          const colors = new Set();
          for (let i = 0; i < image.length; i += 4) {
            if (image[i] === 255 && image[i + 1] === 255 && image[i + 2] === 255) white += 1;
            if ((i & 63) === 0) colors.add((image[i] << 16) | (image[i + 1] << 8) | image[i + 2]);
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

  async function setScreenSize(label) {
    const opened = await evaluate(`(() => {
      if (document.querySelector(".settings")) return true;
      const button = document.querySelector('button[aria-label="设置"]');
      if (!button) return false;
      button.click();
      return true;
    })()`);
    expect(opened, "找不到设置按钮");
    await waitFor("Boolean(document.querySelector('.settings'))", "设置面板打开");
    const picked = await evaluate(`(() => {
      const group = document.querySelector('.settings__group[aria-label="屏幕分辨率"]');
      if (!group) return false;
      const button = [...group.querySelectorAll("button")].find(
        (item) => item.textContent?.trim() === ${JSON.stringify(label)},
      );
      if (!button) return false;
      button.click();
      return true;
    })()`);
    expect(picked, `设置面板缺少分辨率按钮 ${label}`);
    await delay(200);
    await evaluate(`document.querySelector('button[aria-label="关闭设置"]')?.click()`);
    await delay(150);
  }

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

  async function assertActiveSize(size, sizeId, stored, label) {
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
    if (stored !== undefined) {
      expect(state.stored === stored, `${label}：localStorage 未持久化`, state.stored);
    }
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
    null,
    "初始画面",
  );
  console.log(
    `   surface=${initial.j2me.surfaceSize.width}×${initial.j2me.surfaceSize.height}，` +
      `canvas=${initial.canvas.width}×${initial.canvas.height}`,
  );
  await shot("01-direct-240x320");

  console.log("2. 切到 176×208：运行中会话随尺寸重建并重绘");
  await setScreenSize("176×208");
  const small = await assertActiveSize(
    { width: 176, height: 208 },
    "176x208",
    "176x208",
    "切到 176×208",
  );
  console.log(
    `   surface=${small.j2me.surfaceSize.width}×${small.j2me.surfaceSize.height}，` +
      `canvas=${small.canvas.width}×${small.canvas.height}，stored=${small.stored}`,
  );
  await shot("02-direct-176x208");

  console.log("3. 切回 240×320");
  await setScreenSize("240×320");
  const large = await assertActiveSize(
    { width: 240, height: 320 },
    "240x320",
    "240x320",
    "切回 240×320",
  );
  console.log(
    `   surface=${large.j2me.surfaceSize.width}×${large.j2me.surfaceSize.height}，` +
      `canvas=${large.canvas.width}×${large.canvas.height}`,
  );

  console.log("3.1 切到 128×160（最矮屏）");
  await setScreenSize("128×160");
  const tiny = await assertActiveSize(
    { width: 128, height: 160 },
    "128x160",
    "128x160",
    "切到 128×160",
  );
  console.log(
    `   surface=${tiny.j2me.surfaceSize.width}×${tiny.j2me.surfaceSize.height}，` +
      `canvas=${tiny.canvas.width}×${tiny.canvas.height}`,
  );
  await shot("02b-direct-128x160");

  console.log("4. 刷新后从 localStorage 恢复 176×208");
  await setScreenSize("176×208");
  await send("Page.navigate", { url: URL_BASE });
  await waitFor(
    "Boolean(window.__j2me?.running && window.__j2me?.surfaceSize)",
    "刷新后 hello-canvas 启动",
  );
  await delay(300);
  const restored = await assertActiveSize(
    { width: 176, height: 208 },
    "176x208",
    "176x208",
    "刷新恢复 176×208",
  );
  console.log(
    `   恢复后 surface=${restored.j2me.surfaceSize.width}×${restored.j2me.surfaceSize.height}，` +
      `canvas=${restored.canvas.width}×${restored.canvas.height}`,
  );
  await shot("03-restored-176x208");

  console.log("5. 选择设备档案 Nokia 6600（176×220）：更新平台串与分辨率");
  await setDeviceProfile("nokia-6600");
  const profileState = await assertActiveSize(
    { width: 176, height: 220 },
    "176x220",
    "176x220",
    "选择设备档案 Nokia 6600",
  );
  expect(
    profileState.j2me?.deviceProfile === "nokia-6600",
    "调试钩子设备档案未同步",
    profileState.j2me?.deviceProfile,
  );
  expect(
    profileState.j2me?.platform?.includes("Nokia6600") === true,
    "平台串未切到 Nokia6600",
    profileState.j2me?.platform,
  );
  expect(
    profileState.storedDevice === "nokia-6600",
    "设备档案未持久化",
    profileState.storedDevice,
  );
  console.log(
    `   surface=${profileState.j2me.surfaceSize.width}×${profileState.j2me.surfaceSize.height}，` +
      `platform=${profileState.j2me.platform}，deviceStored=${profileState.storedDevice}`,
  );
  await shot("04-direct-device-nokia-6600");

  console.log("5.1 选择 Samsung SGH-E700（128×160）：字体集跟随档案切到 12px");
  await setDeviceProfile("samsung-sgh-e700");
  const samsungState = await assertActiveSize(
    { width: 128, height: 160 },
    "128x160",
    "128x160",
    "选择设备档案 Samsung SGH-E700",
  );
  expect(
    samsungState.j2me?.deviceProfile === "samsung-sgh-e700",
    "三星档案未生效",
    samsungState.j2me?.deviceProfile,
  );
  expect(
    samsungState.j2me?.platform?.includes("SAMSUNG-SGH-E700") === true,
    "平台串未切到三星",
    samsungState.j2me?.platform,
  );
  expect(
    samsungState.storedFontSize === "12",
    "字体集未随设备档案切换为 12px",
    samsungState.storedFontSize,
  );
  console.log(
    `   surface=${samsungState.j2me.surfaceSize.width}×${samsungState.j2me.surfaceSize.height}，` +
      `platform=${samsungState.j2me.platform}，fontSize=${samsungState.storedFontSize}`,
  );
  await shot("04b-direct-device-samsung-e700");

  console.log("6. 无会话（JAR 加载失败）时占位画面也随分辨率重排");
  await evaluate(`localStorage.removeItem("j2me:screen-size")`);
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
      const data = el.getContext("2d")?.getImageData(0, 0, 1, 1).data;
      return Boolean(data) && data[0] === 0x3d && data[1] === 0x5a && data[2] === 0x5a;
    })()`,
    "默认占位画面",
  );
  await setScreenSize("176×208");
  await waitFor(
    `(() => {
      const el = document.querySelector("canvas");
      if (!el || el.width !== 176 || el.height !== 208) return false;
      const data = el.getContext("2d")?.getImageData(175, 207, 1, 1).data;
      return Boolean(data) && data[0] === 0x3d && data[1] === 0x5a && data[2] === 0x5a;
    })()`,
    "176×208 占位画面",
  );
  const placeholder = await readState();
  expect(placeholder.j2me === null, "占位模式不应启动 MIDlet", placeholder);
  expect(placeholder.stored === "176x208", "占位模式切换未持久化", placeholder.stored);
  expect(placeholder.pixels?.distinct > 3, "占位画面内容过于单调", placeholder.pixels);
  expect(
    sameColor(placeholder.pixels?.topLeft, SKELETON_BORDER) &&
      sameColor(placeholder.pixels?.bottomRight, SKELETON_BORDER),
    "占位画面边框颜色不对",
    placeholder.pixels,
  );
  console.log(
    `   占位 canvas=${placeholder.canvas.width}×${placeholder.canvas.height}，` +
      `stored=${placeholder.stored}`,
  );
  await shot("05-placeholder-176x208");

  console.log("7. ?device= 参数启动时覆盖档案与原生分辨率（208×208）");
  const deviceUrl = new URL(URL_BASE);
  deviceUrl.searchParams.set("device", "nokia-6230");
  await send("Page.navigate", { url: deviceUrl.toString() });
  await waitFor(
    "Boolean(window.__j2me?.running && window.__j2me?.surfaceSize)",
    "?device= 启动 hello-canvas",
  );
  await delay(300);
  const nokia6230 = await assertActiveSize(
    { width: 208, height: 208 },
    "208x208",
    undefined,
    "?device=nokia-6230",
  );
  expect(
    nokia6230.j2me?.deviceProfile === "nokia-6230",
    "?device= 未切换设备档案",
    nokia6230.j2me?.deviceProfile,
  );
  expect(
    nokia6230.j2me?.platform?.includes("Nokia6230") === true,
    "?device= 平台串未切换",
    nokia6230.j2me?.platform,
  );
  console.log(
    `   surface=${nokia6230.j2me.surfaceSize.width}×${nokia6230.j2me.surfaceSize.height}，` +
      `platform=${nokia6230.j2me.platform}`,
  );
  await shot("06-device-url-nokia-6230");

  expect(runtimeErrors.length === 0, "浏览器运行期出现错误", runtimeErrors);
  ws.close();
  console.log("直接运行模式分辨率切换验收通过");
} finally {
  chrome.kill("SIGTERM");
}
