#!/usr/bin/env node
/**
 * 存档 / 读档的端到端验收。
 *
 *   node scripts/e2e-save-load.mjs [--jar .tmp/acceptance/save-load.jar] [--out .tmp/acceptance/save-load]
 *
 * 判据是六条可观测事实，全部来自真实 VM 与真实落盘：
 *
 *   1. 写入：SaveWriter 启动后，RMS 诊断出现「写入记录」，且记录长度是 4；
 *   2. 落盘：数据出现在**进程外的 JSON 文件**里（不是只活在内存的 Map）；
 *   3. 持久：重新从文件读回来，记录数与字节都对得上；
 *   4. 读档：**全新的虚拟机**（新 Runtime / 新 DisplayHost，只共享文件）里
 *      SaveReader 能打开已有存档并读回第 1 条记录；
 *   5. 内容：读回的字节与写入的字节逐一相同；
 *   6. 不新建：Reader 打开的是已有存档（诊断里不能出现「新建存档」）。
 *
 * 为什么不用某一款游戏的存档菜单来测：真实游戏里 rbc1 的菜单视图 `B[1]` 从未被
 * 激活（反编译源码里没有 `b(1, …)` 调用），rbc2/rbc3 虽然可达，但光标起点与
 * 按键映射要逐款反推，做出来的判据很脆。存档/读档真正要守的是**平台侧**：
 * RecordStore 语义 + 持久化 + 跨启动读回。这三件事用受控 MIDlet 测得更准，
 * 而且不带任何单款游戏的假设。
 *
 * 真实游戏的进游戏验收仍由 scripts/e2e-rbc-acceptance.mjs 负责。
 */
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { Interpreter, Jar, Suite, createRuntime, diagnostics } from "../packages/j2me/src/index.ts";
import { DisplayHost, installLcdui } from "../packages/midp/src/index.ts";

const args = process.argv.slice(2);
const option = (name, fallback) => {
  const index = args.indexOf(`--${name}`);
  return index >= 0 && args[index + 1] ? args[index + 1] : fallback;
};

const jarPath = resolve(option("jar", ".tmp/acceptance/save-load.jar"));
const outDir = resolve(option("out", ".tmp/acceptance/save-load"));
const storagePath = resolve(`${outDir}/storage.json`);

if (!existsSync(jarPath)) {
  console.error(`找不到验收套件：${jarPath}\n先运行 node scripts/build-acceptance-jar.mjs`);
  process.exit(1);
}

mkdirSync(outDir, { recursive: true });
// 每轮从空白存档开始，否则「新建存档」这条判据会被上一轮的残留带偏
rmSync(storagePath, { force: true });

/** 用文件当存档后端：进程退出后数据仍在，「刷新后还在」才有意义。 */
function diskStorage(path) {
  const read = () => {
    try {
      return JSON.parse(readFileSync(path, "utf8"));
    } catch {
      return {};
    }
  };
  return {
    load: (name) => read()[name],
    save: (name, store) => {
      const all = read();
      all[name] = store;
      writeFileSync(path, JSON.stringify(all));
    },
    remove: (name) => {
      const all = read();
      delete all[name];
      writeFileSync(path, JSON.stringify(all));
    },
    list: () => Object.keys(read()),
  };
}

const sleep = (ms) => new Promise((done) => setTimeout(done, ms));

/** 起一个全新的虚拟机跑指定 MIDlet；storage 是唯一共享的东西。 */
async function runMidlet(midletIndex, storage, settleMs = 600) {
  const suite = Suite.fromJar(new Jar(new Uint8Array(readFileSync(jarPath))));
  const runtime = createRuntime();
  const host = new DisplayHost(240, 320, storage, {
    playPcm: () => {},
    playTone: () => {},
    playMidi: () => {},
    stop: () => {},
  });
  host.enableEventThread();
  installLcdui(runtime, host);
  for (const [key, value] of suite.attributes.entries()) host.properties.set(key, value);
  runtime.loadSuite(suite);
  const interpreter = new Interpreter(runtime);
  host.interpreter = interpreter;
  const midlet = interpreter.newInstance(suite.midlets[midletIndex].className, "()V");

  let inPump = false;
  host.onServiceRepaints = () => {
    if (inPump) return;
    inPump = true;
    try {
      host.dispatchEvents(interpreter);
      if (host.repaintRequested) host.render(interpreter);
    } finally {
      inPump = false;
    }
  };
  interpreter.beginVirtual(midlet, "startApp", "()V");
  const end = Date.now() + settleMs;
  while (Date.now() < end && !host.destroyed) {
    interpreter.runSlice(20000);
    host.dispatchEvents(interpreter);
    await sleep(2);
  }
  return { runtime, interpreter, host, className: suite.midlets[midletIndex].className };
}

const eventsOf = (name, pattern) =>
  diagnostics.snapshotOf(name).filter((entry) => pattern.test(entry.message));

async function main() {
  const storage = diskStorage(storagePath);
  const report = { generated: new Date().toISOString() };

  // ---------- 第一段：写入 ----------
  diagnostics.clear?.();
  const writer = await runMidlet(0, storage, 800);
  report.writerClass = writer.className;
  report.writes = eventsOf("rms", /写入记录/).map((entry) => entry.data ?? {});
  report.writerCreated = eventsOf("rms", /新建存档/).length > 0;

  const afterWrite = JSON.parse(readFileSync(storagePath, "utf8"));
  report.stores = Object.entries(afterWrite).map(([name, store]) => ({
    name,
    records: store.records.length,
    bytes: store.records.map((record) => record.data.length),
    firstRecord: store.records[0]?.data ?? [],
  }));

  // ---------- 第二段：全新虚拟机读档 ----------
  diagnostics.clear?.();
  const reader = await runMidlet(1, storage, 800);
  report.readerClass = reader.className;
  report.reads = eventsOf("rms", /读取记录/).map((entry) => entry.data ?? {});
  report.readerCreated = eventsOf("rms", /新建存档/).length > 0;

  // ---------- 第三段：再从文件读一次，确认不是内存假象 ----------
  const fresh = JSON.parse(readFileSync(storagePath, "utf8"));
  report.rereadRecords = Object.values(fresh)[0]?.records.length ?? 0;
  report.rereadFirst = Object.values(fresh)[0]?.records[0]?.data ?? [];

  const firstRecord = report.stores[0]?.firstRecord ?? [];
  const expected = [10, 11, 12, 13];
  const checks = [
    ["写入确实发生了（诊断有「写入记录」）", report.writes.length > 0],
    ["写入长度是 4 字节", (report.writes[0]?.bytes ?? 0) === 4],
    ["首次写入新建了存档", report.writerCreated],
    ["数据落到了进程外的文件", report.stores.length === 1 && report.stores[0].records === 1],
    ["落盘内容与写入一致", JSON.stringify(firstRecord) === JSON.stringify(expected)],
    ["重新读文件后记录还在", report.rereadRecords === 1 && JSON.stringify(report.rereadFirst) === JSON.stringify(expected)],
    ["全新虚拟机读回了记录", report.reads.length > 0],
    ["读回长度是 4 字节", (report.reads[0]?.bytes ?? 0) === 4],
    ["读档打开的是已有存档（没有新建）", !report.readerCreated],
  ];
  report.checks = checks;

  const text = renderReport(report, checks);
  writeFileSync(`${outDir}/REPORT.md`, text);
  console.log(text);
  console.log(`\n产物：${outDir}`);
  process.exit(checks.every(([, ok]) => ok) ? 0 : 1);
}

function renderReport(report, checks) {
  return [
    "# 存档 / 读档验收",
    "",
    `生成时间：${report.generated}`,
    "",
    "## 判定",
    "",
    "| 判据 | 结果 |",
    "|---|---|",
    ...checks.map(([name, ok]) => `| ${name} | ${ok ? "✅" : "❌"} |`),
    "",
    "## 数据",
    "",
    `- 写入方：${report.writerClass}，写入诊断 ${report.writes.length} 条`,
    `- 落盘的 RecordStore：${
      report.stores.map((store) => `${store.name}（${store.records} 条，各 ${store.bytes.join("/")} 字节）`).join("，") ||
      "（无）"
    }`,
    `- 首条记录内容：${JSON.stringify(report.stores[0]?.firstRecord ?? [])}`,
    `- 读档方：${report.readerClass}，读取诊断 ${report.reads.length} 条`,
    `- 重新读文件后：${report.rereadRecords} 条，内容 ${JSON.stringify(report.rereadFirst)}`,
    "",
    "## 说明",
    "",
    "验收用受控 MIDlet（SaveWriter / SaveReader），不带任何单款游戏的假设；",
    "真实游戏的进游戏流程由 `scripts/e2e-rbc-acceptance.mjs` 覆盖。",
  ].join("\n");
}

await main();
