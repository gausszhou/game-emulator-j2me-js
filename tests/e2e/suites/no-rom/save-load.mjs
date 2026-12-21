import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { diagnostics } from "../../../../packages/j2me/src/index.ts";
import { delay, runCommand } from "../../lib/util.mjs";
import { HeadlessMidlet } from "../../lib/vmHarness.mjs";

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

async function runMidlet(jarPath, midletIndex, storage, settleMs) {
  const session = new HeadlessMidlet({
    jarPath,
    midletIndex,
    width: 240,
    height: 320,
    storage,
  });
  session.start();
  const end = Date.now() + settleMs;
  while (Date.now() < end && !session.host.destroyed) {
    session.interpreter.runSlice(20000);
    session.pumpEvents();
    await delay(2);
  }
  return { session, className: session.className };
}

const eventsOf = (name, pattern) =>
  diagnostics.snapshotOf(name).filter((entry) => pattern.test(entry.message));

export default {
  id: "save-load",
  group: "no-rom",
  title: "存档 / 读档端到端验收",
  timeoutMs: 30_000,
  requires: { web: false, chrome: false, roms: [] },
  async run(ctx) {
    await runCommand(process.execPath, ["scripts/build-acceptance-jar.mjs"], {
      cwd: ctx.root,
    });
    const jarPath = join(ctx.root, ".tmp/acceptance/save-load.jar");
    const storagePath = join(ctx.outDir, "storage.json");
    const outDir = ctx.outDir;
    if (!existsSync(jarPath)) throw new Error(`找不到验收套件：${jarPath}`);
    mkdirSync(outDir, { recursive: true });
    rmSync(storagePath, { force: true });

    const storage = diskStorage(storagePath);
    const report = { generated: new Date().toISOString() };

    diagnostics.clear?.();
    const writer = await runMidlet(jarPath, 0, storage, 800);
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

    diagnostics.clear?.();
    const reader = await runMidlet(jarPath, 1, storage, 800);
    report.readerClass = reader.className;
    report.reads = eventsOf("rms", /读取记录/).map((entry) => entry.data ?? {});
    report.readerCreated = eventsOf("rms", /新建存档/).length > 0;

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
      [
        "重新读文件后记录还在",
        report.rereadRecords === 1 && JSON.stringify(report.rereadFirst) === JSON.stringify(expected),
      ],
      ["全新虚拟机读回了记录", report.reads.length > 0],
      ["读回长度是 4 字节", (report.reads[0]?.bytes ?? 0) === 4],
      ["读档打开的是已有存档（没有新建）", !report.readerCreated],
    ];
    for (const [name, ok] of checks) ctx.check(name, ok);
    ctx.artifact(storagePath);
    return {
      data: {
        writerClass: report.writerClass,
        stores: report.stores,
        readerClass: report.readerClass,
        rereadRecords: report.rereadRecords,
        rereadFirst: report.rereadFirst,
      },
    };
  },
};
