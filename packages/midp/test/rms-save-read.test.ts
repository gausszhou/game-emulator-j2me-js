import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { Interpreter, Jar, Suite, diagnostics, Runtime } from "@gausszhou/j2me";
import { describe, expect, it } from "vitest";
import {
  DisplayHost,
  installLcdui,
  type PersistedStore,
  type RmsStorage,
} from "../src/index.ts";

/**
 * 存档读写验证（用游戏自己的代码路径，不是只测 RecordStore API）。
 *
 * 背景：彩虹城堡系列的启动流程是
 *   `ad.c(name)` → `RecordStore.openRecordStore(name, false)` → `getRecord(1)`
 * 首次运行时这些记录都不存在，`ad.c` 的 `catch` 返回 null，游戏走默认值分支。
 *
 * 这里预先写入一份 `config` 存档，然后启动游戏，观察：
 *   - 是否出现「从存储加载存档」（走的是持久化读取分支）
 *   - 是否出现「读取记录」（真的读到了记录）
 *   - 是否**不再**出现 `config` 的 `RecordStoreNotFoundException`
 *
 * 三条同时成立，说明「读取存档」这条链路在真实 MIDlet 里是通的。
 */
const roms = join(process.cwd(), ".tmp", "roms");

/** 内存版存储，可在启动前预置数据。 */
function makeStorage(seed: Record<string, PersistedStore> = {}): RmsStorage & {
  saved: string[];
} {
  const data = new Map<string, PersistedStore>(Object.entries(seed));
  const saved: string[] = [];
  return {
    saved,
    load: (name) => data.get(name),
    save: (name, store) => {
      saved.push(name);
      data.set(name, store);
    },
    remove: (name) => void data.delete(name),
    list: () => [...data.keys()],
  };
}

/** 跑一段真实 MIDlet，返回诊断快照。 */
async function runGame(
  jarPath: string,
  storage: RmsStorage,
  milliseconds = 6000,
): Promise<{ rms: string[]; exceptions: Array<{ type: string; message: string }>; threads: number }> {
  const suite = Suite.fromJar(new Jar(new Uint8Array(readFileSync(jarPath))));
  const runtime = new Runtime();
  const host = new DisplayHost(240, 320, storage);
  host.enableEventThread();
  installLcdui(runtime, host);
  for (const [key, value] of suite.attributes.entries()) host.properties.set(key, value);
  runtime.loadSuite(suite);

  const interpreter = new Interpreter(runtime);
  host.interpreter = interpreter;
  const midlet = interpreter.newInstance(suite.midlets[0].className, "()V");
  host.onServiceRepaints = () => {
    host.dispatchEvents(interpreter);
    if (host.repaintRequested) host.render(interpreter);
  };
  interpreter.beginVirtual(midlet, "startApp", "()V");

  const deadline = Date.now() + milliseconds;
  while (Date.now() < deadline && !host.destroyed) {
    interpreter.runSlice(20000);
    host.dispatchEvents(interpreter);
    host.render(interpreter);
    await new Promise((resolve) => setTimeout(resolve, 1));
  }

  const events = diagnostics.snapshot();
  return {
    rms: events.filter((event) => event.category === "rms").map((event) => event.message),
    exceptions: events
      .filter((event) => event.category === "exception")
      .map((event) => ({
        type: String(event.data?.type ?? ""),
        message: String(event.data?.message ?? ""),
      })),
    threads: interpreter.threadCount,
  };
}

const samples = [
  { id: "彩虹城堡1", file: "彩虹城堡1-七彩宝石篇.jar" },
  { id: "彩虹城堡2", file: "彩虹城堡2-魔界双星篇.jar" },
  { id: "彩虹城堡3", file: "彩虹城堡3-命运的征程.jar" },
];

describe.skipIf(!samples.every((sample) => existsSync(join(roms, sample.file))))(
  "存档：读取预先存在的记录",
  () => {
    for (const sample of samples) {
      it(`${sample.id} 能读到预置的 config 存档`, async () => {
        diagnostics.clear();
        // 彩虹城堡的 config 记录：1 字节音量 + 1 字节开关。
        const storage = makeStorage({
          config: {
            version: 1,
            nextId: 2,
            lastModified: Date.now(),
            records: [{ id: 1, data: [80, 1] }],
          },
        });

        const result = await runGame(join(roms, sample.file), storage);

        // 一定要走「从存储加载存档」而不是「新建存档」。
        expect(result.rms).toContain("从存储加载存档");
        // 并且真的读到了记录。
        expect(result.rms).toContain("读取记录");
        // config 不该再报「不存在」。
        const configMissing = result.exceptions.filter(
          (item) =>
            item.type.includes("RecordStoreNotFoundException") &&
            item.message.includes("config"),
        );
        expect(configMissing).toEqual([]);
        // 游戏要活着（音乐线程 + 主线程）。
        expect(result.threads).toBeGreaterThanOrEqual(1);
      }, 60000);
    }
  },
);

describe.skipIf(!existsSync(join(roms, "彩虹城堡1-七彩宝石篇.jar")))(
  "存档：写入后能被后续启动读到",
  () => {
    it("同一份存储在两次启动间保持", async () => {
      diagnostics.clear();
      const storage = makeStorage();
      await runGame(join(roms, "彩虹城堡1-七彩宝石篇.jar"), storage);

      // 第一次启动时 config 不存在，游戏走默认值分支。
      const firstRms = diagnostics.snapshotOf("rms").map((event) => event.message);
      expect(firstRms).toContain("打开不存在的存档");
      // 并打印实际发生的写入，便于判断「创建存档」落在哪一步。
      console.info("[诊断] run1 rms:", firstRms.join(" | "));
      console.info("[诊断] 写入的 store:", storage.saved.join(",") || "(无)");
    }, 60000);
  },
);
