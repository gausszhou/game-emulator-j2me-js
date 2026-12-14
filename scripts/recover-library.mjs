/**
 * 从旧的 Chrome 配置里救回游戏库（IndexedDB `j2me-library`）。
 *
 * 背景：`.tmp/roms` 曾被一次符号链接误操作清空。之前的 e2e 用
 * `--user-data-dir=/tmp/chr-rbN` 跑过，页面把 JAR 字节写进了 IndexedDB，
 * 所以那些 profile 里还有副本。
 *
 * 用法：`node scripts/recover-library.mjs <profileDir> <origin>`
 *   node scripts/recover-library.mjs /tmp/chr-rb1 http://localhost:4173/
 */
import { spawn } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { setTimeout as delay } from "node:timers/promises";

const profile = process.argv[2];
const origin = process.argv[3] ?? "http://localhost:4173/";
if (!profile) {
  console.error("用法：node scripts/recover-library.mjs <profileDir> [origin]");
  process.exit(1);
}

const PORT = process.env.CDP_PORT ?? "9401";
const chrome = spawn(
  "google-chrome",
  [
    "--headless=new",
    "--no-sandbox",
    "--disable-gpu",
    `--user-data-dir=${profile}`,
    `--remote-debugging-port=${PORT}`,
    "--window-size=400,400",
    "about:blank",
  ],
  { stdio: "ignore" },
);

async function waitForPort() {
  for (let i = 0; i < 80; i += 1) {
    try {
      if ((await fetch(`http://127.0.0.1:${PORT}/json/version`)).ok) return;
    } catch {
      /* 等 */
    }
    await delay(200);
  }
  throw new Error("Chrome 未就绪");
}

try {
  await waitForPort();
  const targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
  const page = targets.find((t) => t.type === "page");
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => ws.addEventListener("open", r, { once: true }));

  let nextId = 1;
  const pending = new Map();
  ws.addEventListener("message", (event) => {
    const message = JSON.parse(event.data);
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
    const result = await send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.exception?.description ?? "求值失败");
    }
    return result.result?.value;
  };

  await send("Page.enable");
  await send("Runtime.enable");
  // 必须同源才能读该 origin 的 IndexedDB。
  await send("Page.navigate", { url: origin });
  await delay(2000);

  const databases = await evaluate("indexedDB.databases()");
  console.log("数据库：", JSON.stringify(databases));

  const games = await evaluate(`(async () => {
    const open = (name) => new Promise((resolve, reject) => {
      const request = indexedDB.open(name);
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
    const out = [];
    for (const dbName of ["j2me-library", "symbian-fs"]) {
      let db;
      try { db = await open(dbName); } catch { continue; }
      const stores = [...db.objectStoreNames];
      for (const storeName of stores) {
      const rows = await new Promise((resolve, reject) => {
        const request = db.transaction(storeName, "readonly").objectStore(storeName).getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
      for (const row of rows) {
        // 两种库的字段名不同：旧库 bytes、新库 blob/jar/icon。
        const bytes = row.bytes ?? row.blob ?? row.jar ?? row.data;
        if (!bytes || typeof bytes === "string") continue;
        if (bytes.byteLength !== undefined && bytes.byteLength < 4096) continue;
        const buffer = bytes instanceof ArrayBuffer ? new Uint8Array(bytes) : new Uint8Array(bytes.buffer ?? bytes);
        // 分块转 base64，避免超长参数。
        let binary = "";
        const chunk = 0x8000;
        for (let i = 0; i < buffer.length; i += chunk) {
          binary += String.fromCharCode.apply(null, buffer.subarray(i, i + chunk));
        }
        out.push({ store: dbName + "/" + storeName, name: row.name ?? row.id ?? row.uid ?? "unnamed", size: buffer.length, base64: btoa(binary) });
      }
      }
    }
    return out;
  })()`);

  if (!Array.isArray(games) || games.length === 0) {
    console.log("旧游戏库里没有数据");
    process.exitCode = 1;
  } else {
    await mkdir(".tmp/recovered", { recursive: true });
    for (const game of games) {
      const fileName = game.name.endsWith(".jar") ? game.name : `${game.name}.jar`;
      await writeFile(`.tmp/recovered/${fileName}`, Buffer.from(game.base64, "base64"));
      console.log(`恢复 ${fileName}（${game.size} 字节，来自 ${game.store}）`);
    }
  }
  ws.close();
} finally {
  chrome.kill("SIGTERM");
}
