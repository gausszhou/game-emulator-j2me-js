import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { connectCdp } from "./cdp.mjs";
import { freePort } from "./util.mjs";

/** 解析可用的 Chrome/Chromium 可执行文件。 */
export function resolveChrome(explicit = process.env.CHROME) {
  const candidates = [
    explicit,
    "google-chrome",
    "google-chrome-stable",
    "chromium",
    "chromium-browser",
  ].filter(Boolean);
  for (const candidate of candidates) {
    const probe = spawnSync(candidate, ["--version"], { stdio: "ignore" });
    if (!probe.error && probe.status === 0) return candidate;
  }
  throw new Error(
    `找不到 Chrome/Chromium（已尝试：${candidates.join(", ")}）；可通过 CHROME 环境变量指定可执行文件`,
  );
}

/** 启动一个隔离 user-data-dir 的无头 Chrome，并等待 DevTools 端口就绪。 */
export async function launchChrome({
  executable = resolveChrome(),
  port,
  windowSize = "800,700",
  extraArgs = [],
} = {}) {
  const actualPort = port ?? (await freePort());
  const userDataDir = mkdtempSync(join(tmpdir(), "j2me-e2e-chrome-"));
  const child = spawn(
    executable,
    [
      "--headless=new",
      "--no-sandbox",
      "--disable-gpu",
      "--hide-scrollbars",
      `--remote-debugging-port=${actualPort}`,
      `--user-data-dir=${userDataDir}`,
      `--window-size=${windowSize}`,
      ...extraArgs,
      "about:blank",
    ],
    { stdio: "ignore" },
  );
  let exited = false;
  child.once("exit", () => {
    exited = true;
  });

  let ready = false;
  for (let attempt = 0; attempt < 75; attempt += 1) {
    if (exited) throw new Error("Chrome 在调试端口就绪前退出");
    try {
      const response = await fetch(`http://127.0.0.1:${actualPort}/json/version`);
      if (response.ok) {
        ready = true;
        break;
      }
    } catch {
      /* 还没起来 */
    }
    await delay(200);
  }
  if (!ready) {
    child.kill("SIGKILL");
    rmSync(userDataDir, { recursive: true, force: true });
    throw new Error(`Chrome 调试端口 ${actualPort} 未就绪`);
  }

  const close = async () => {
    if (!exited) {
      child.kill("SIGTERM");
      const deadline = Date.now() + 3000;
      while (!exited && Date.now() < deadline) await delay(50);
      if (!exited) child.kill("SIGKILL");
    }
    rmSync(userDataDir, { recursive: true, force: true });
  };

  return { port: actualPort, executable, userDataDir, child, close };
}

/** 启动 Chrome 并连接页面 CDP。 */
export async function openBrowserPage(options = {}) {
  const chrome = await launchChrome(options);
  try {
    const client = await connectCdp(chrome.port, { urlIncludes: options.urlIncludes });
    return {
      chrome,
      client,
      close: async () => {
        client.close();
        await chrome.close();
      },
    };
  } catch (error) {
    await chrome.close();
    throw error;
  }
}
