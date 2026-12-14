#!/usr/bin/env node
/**
 * 浏览器端到端验收：驱动一个开了远程调试的 Chrome，跑完 仙剑奇侠传 的
 * 标题 → 主菜单（含左右选择）→ 装载地图 → 剧情对话 → 30 秒稳定性长跑，
 * 并把每一步裁到 canvas 存成干净的游戏画面。
 *
 * 前置：
 *   1) pnpm --filter @gausszhou/j2me-web build && pnpm --filter @gausszhou/j2me-web preview --port 4173
 *   2) 把 ROM 放到 apps/web/dist/xianjian.jar
 *   3) 用远程调试启动 Chrome：
 *      google-chrome --headless=new --remote-debugging-port=9222 \
 *        --user-data-dir=/tmp/chr-e2e http://localhost:4173/
 *
 * 用法：
 *   node scripts/e2e-browser.mjs 9222 http://localhost:4173 .tmp/accept
 *
 * 产物：01-title.png … 07-stable.png 与 log.json（各阶段 FPS、诊断事件统计）。
 */
import { writeFileSync, mkdirSync } from "node:fs";
const PORT = Number(process.argv[2] ?? 9222);
const BASE = process.argv[3] ?? "http://localhost:4173";
const OUT = process.argv[4] ?? ".tmp/acceptance/e2e-browser";
mkdirSync(OUT, { recursive: true });

const targets = await (await fetch(`http://127.0.0.1:${PORT}/json`)).json();
const t = targets.find((x) => x.type === "page" && x.url.includes("4174"));
if (!t) { console.error("找不到 4174 页面"); process.exit(1); }
const ws = new WebSocket(t.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r));
let id = 1;
const call = (method, params = {}) => new Promise((resolve, reject) => {
  const cid = id++;
  const on = (e) => { const m = JSON.parse(e.data); if (m.id === cid) { ws.removeEventListener("message", on); m.error ? reject(m.error) : resolve(m.result); } };
  ws.addEventListener("message", on);
  ws.send(JSON.stringify({ id: cid, method, params }));
});
await call("Runtime.enable"); await call("Page.enable");
await call("Page.navigate", { url: `${BASE}/?theme=nokia216&jar=/xianjian.jar&v=${Date.now()}` });
await new Promise((r) => setTimeout(r, 9000));

const ev = async (expression) => (await call("Runtime.evaluate", { expression, returnByValue: true })).result.value;
const FPS_EXPR = '(document.querySelector(".debug")?.textContent||"").match(/FPS\\s*(\\d+)/)?.[1] ?? "-1"';
const fps = async () => Number(await ev(FPS_EXPR));
const status = async () => ev('document.querySelector(".status")?.textContent');

async function shot(name) {
  const rect = await ev('(()=>{const c=document.querySelector("canvas"); const b=c.getBoundingClientRect(); return JSON.stringify({x:b.x,y:b.y,width:b.width,height:b.height});})()');
  const clip = JSON.parse(rect);
  const s = await call("Page.captureScreenshot", { format: "png", clip: { ...clip, scale: 2 } });
  writeFileSync(`${OUT}/${name}.png`, Buffer.from(s.data, "base64"));
}
async function press(key) {
  const r = await ev(`(()=>{const el=document.querySelector('g[data-key="${key}"]'); if(!el) return "missing"; const b=el.getBoundingClientRect(); return JSON.stringify({x:b.x+b.width/2,y:b.y+b.height/2});})()`);
  if (r === "missing") return false;
  const { x, y } = JSON.parse(r);
  await call("Input.dispatchMouseEvent", { type: "mousePressed", x, y, button: "left", clickCount: 1 });
  await new Promise((res) => setTimeout(res, 120));
  await call("Input.dispatchMouseEvent", { type: "mouseReleased", x, y, button: "left", clickCount: 1 });
  return true;
}
const log = [];
async function mark(label, name) {
  const f = await fps();
  const st = await status();
  await shot(name);
  log.push({ label, fps: f, status: st });
  console.log(`${label.padEnd(14)} FPS=${f} status=${st}`);
}

await mark("标题页", "01-title");
await press("-5");
await new Promise((r) => setTimeout(r, 1500));
await mark("主菜单", "02-menu");
await press("-4");
await new Promise((r) => setTimeout(r, 700));
await mark("菜单右移", "03-menu-right");
await press("-3");
await new Promise((r) => setTimeout(r, 700));
await press("-6");
await new Promise((r) => setTimeout(r, 2500));
await mark("装载地图", "04-loading");
for (let i = 0; i < 6; i += 1) { await press("-5"); await new Promise((r) => setTimeout(r, 1800)); }
await mark("剧情对话1", "05-story-1");
for (let i = 0; i < 6; i += 1) { await press("-5"); await new Promise((r) => setTimeout(r, 1800)); }
await mark("剧情对话2", "06-story-2");

let minFps = 999, samples = 0;
const until = Date.now() + 30000;
while (Date.now() < until) {
  await new Promise((r) => setTimeout(r, 1000));
  const f = await fps();
  if (f >= 0) { samples += 1; minFps = Math.min(minFps, f); }
}
await mark("30秒长跑后", "07-stable");
console.log(`30 秒长跑：${samples} 个采样，最低 FPS=${minFps}`);

const diag = await ev('(()=>{const d=window.__j2meDiag; if(!d) return "null"; const e=d.snapshot(); const by={}; for(const x of e) by[x.category]=(by[x.category]||0)+1; return JSON.stringify({total:d.count(), by, errors:e.filter(x=>x.level==="error").map(x=>x.category+": "+x.message)});})()');
console.log("诊断:", diag);
writeFileSync(`${OUT}/log.json`, JSON.stringify({ stages: log, minFps, diag }, null, 2));
ws.close();
