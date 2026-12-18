import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  compareVersions,
  inspectJar,
  install,
  InstallError,
  listInstalled,
  sortApps,
  uninstall,
} from "../src/ams.ts";
import { MemoryStorage } from "../src/memory.ts";
import type { AppRecord } from "../src/types.ts";

const ROMS = join(process.cwd(), ".tmp", "roms");
const SAMPLES = [
  "彩虹城堡1-七彩宝石篇.jar",
  "彩虹城堡2-魔界双星篇.jar",
  "彩虹城堡3-命运的征程.jar",
  "仙剑奇侠传.jar",
].map((name) => join(ROMS, name));
const available = SAMPLES.filter((path) => existsSync(path));
const read = (path: string): Uint8Array => new Uint8Array(readFileSync(path));

/** 一个只有 EOCD、没有条目的空 ZIP（22 字节）。 */
const EMPTY_ZIP = new Uint8Array([
  0x50, 0x4b, 0x05, 0x06,
  0, 0, 0, 0,
  0, 0, 0, 0,
  0, 0, 0, 0,
  0, 0, 0, 0,
]);

describe("compareVersions", () => {
  it("按数字段比较，而不是字典序", () => {
    expect(compareVersions("1.10", "1.9")).toBeGreaterThan(0);
    expect(compareVersions("1.9", "1.10")).toBeLessThan(0);
    expect(compareVersions("1.2", "1.2.0")).toBe(0);
  });

  it("段数不同时按 0 补齐", () => {
    expect(compareVersions("2", "2.0.0")).toBe(0);
    expect(compareVersions("2.0.1", "2")).toBeGreaterThan(0);
  });

  it("无法解析的段按 0 处理，不抛异常", () => {
    expect(compareVersions("abc", "0")).toBe(0);
    expect(compareVersions("1.0-beta", "1.0")).toBe(0);
  });
});

describe("sortApps", () => {
  const app = (id: string, midletName: string, lastLaunched: number): AppRecord => ({
    id,
    uid: id,
    midletName,
    vendor: "测试",
    version: "1.0",
    className: "Main",
    midletIndex: 0,
    installedAt: 0,
    lastLaunched,
  });

  it("按时间排序：最近启动的在前，时间相同按名称", () => {
    const apps = [app("a", "Beta", 1), app("b", "Alpha", 3), app("c", "Gamma", 1)];
    expect(sortApps(apps, "time").map((item) => item.midletName)).toEqual([
      "Alpha",
      "Beta",
      "Gamma",
    ]);
  });

  it("按名称排序：中文按拼音顺序", () => {
    const apps = [app("c", "彩虹城堡", 9), app("a", "阿凡达", 2), app("b", "波波", 5)];
    expect(sortApps(apps, "name").map((item) => item.midletName)).toEqual([
      "阿凡达",
      "波波",
      "彩虹城堡",
    ]);
  });

  it("按名称排序：英文忽略大小写", () => {
    const apps = [app("b", "beta", 1), app("a", "Alpha", 5), app("c", "Gamma", 3)];
    expect(sortApps(apps, "name").map((item) => item.midletName)).toEqual([
      "Alpha",
      "beta",
      "Gamma",
    ]);
  });

  it("返回新数组且同名时按 uid 稳定排序", () => {
    const apps = [app("b", "同名", 2), app("a", "同名", 2)];
    const sorted = sortApps(apps, "name");
    expect(apps.map((item) => item.id)).toEqual(["b", "a"]);
    expect(sorted.map((item) => item.id)).toEqual(["a", "b"]);
    expect(sortApps([...sorted].reverse(), "name").map((item) => item.id)).toEqual(["a", "b"]);
  });
});

describe("install 的错误路径", () => {
  it("空文件", async () => {
    const storage = new MemoryStorage();
    await expect(install(storage, new Uint8Array(0))).rejects.toMatchObject({
      name: "InstallError",
      reason: "empty",
    });
  });

  it("不是 ZIP", async () => {
    const storage = new MemoryStorage();
    const junk = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
    await expect(install(storage, junk)).rejects.toBeInstanceOf(InstallError);
    await expect(install(storage, junk)).rejects.toMatchObject({ reason: "not-a-zip" });
  });

  it("是 ZIP 但没有 MIDlet-1", async () => {
    const storage = new MemoryStorage();
    await expect(install(storage, EMPTY_ZIP)).rejects.toMatchObject({ reason: "no-midlets" });
  });

  it("失败后不留下半成品", async () => {
    const storage = new MemoryStorage();
    await expect(install(storage, EMPTY_ZIP)).rejects.toThrow();
    expect(storage.stats).toEqual({ packages: 0, jars: 0, apps: 0, rms: 0 });
  });
});

describe.skipIf(available.length === 0)("install 真实样本", () => {
  it("每个样本都能装出一个套件和至少一个菜单项", async () => {
    const storage = new MemoryStorage();
    for (const path of available) {
      const result = await install(storage, read(path));
      expect(result.status).toBe("installed");
      expect(result.uid).toMatch(/^[0-9a-f]{16}$/);
      expect(result.name.length).toBeGreaterThan(0);
      expect(result.apps.length).toBeGreaterThan(0);
      // 菜单项的 id 必须是 uid:index，且主类能对上。
      for (const app of result.apps) {
        expect(app.id).toBe(`${result.uid}:${app.midletIndex}`);
        expect(app.className.length).toBeGreaterThan(0);
      }
    }
    expect(await storage.listPackages()).toHaveLength(available.length);
  });

  it("重复安装同一份字节返回 unchanged，且不产生重复记录", async () => {
    const storage = new MemoryStorage();
    const bytes = read(available[0]!);
    const first = await install(storage, bytes);
    const second = await install(storage, bytes);

    expect(first.status).toBe("installed");
    expect(second.status).toBe("unchanged");
    expect(second.uid).toBe(first.uid);
    expect(second.apps).toHaveLength(first.apps.length);
    expect(await storage.listPackages()).toHaveLength(1);
    expect(storage.stats.apps).toBe(first.apps.length);
  });

  it("已安装更高版本时拒绝降级", async () => {
    const storage = new MemoryStorage();
    const bytes = read(available[0]!);
    const result = await install(storage, bytes);
    const record = (await storage.getPackage(result.uid))!;
    // 伪造一个更高的已安装版本。
    await storage.putPackage({ ...record, version: "99.0" });

    await expect(install(storage, bytes)).rejects.toMatchObject({ reason: "downgrade" });
  });

  it("能解出 MIDlet-Icon 并接受它", async () => {
    const storage = new MemoryStorage();
    for (const path of available) {
      const result = await install(storage, read(path));
      for (const app of result.apps) {
        if (!app.icon) continue;
        // 图标必须是可识别的 PNG/GIF 头，否则 readIcon 早就丢掉了。
        const png = app.icon[0] === 0x89 && app.icon[1] === 0x50;
        const gif = app.icon[0] === 0x47 && app.icon[1] === 0x49 && app.icon[2] === 0x46;
        expect(png || gif).toBe(true);
      }
    }
  });

  it("卸载会连 JAR、菜单项与存档一起清掉", async () => {
    const storage = new MemoryStorage();
    const bytes = read(available[0]!);
    const result = await install(storage, bytes);
    await storage.saveRms(result.uid, "config", { records: [] });

    await uninstall(storage, result.uid);

    expect(storage.stats).toEqual({ packages: 0, jars: 0, apps: 0, rms: 0 });
    expect(await listInstalled(storage)).toEqual([]);
  });

  it("inspectJar 只返回预览信息，不写存储", async () => {
    const preview = inspectJar(read(available[0]!));
    expect(preview.name.length).toBeGreaterThan(0);
    expect(preview.midlets.length).toBeGreaterThan(0);
    expect(preview.uid).toMatch(/^[0-9a-f]{16}$/);
  });

  it("卸载选择保留存档时，JAR 与菜单项仍清除，RMS 留下", async () => {
    const storage = new MemoryStorage();
    const bytes = read(available[0]!);
    const result = await install(storage, bytes);
    await storage.saveRms(result.uid, "config", { records: [1, 2, 3] });

    await uninstall(storage, result.uid, { keepRms: true });

    expect(await storage.getPackage(result.uid)).toBeUndefined();
    expect(await storage.getJar(result.uid)).toBeUndefined();
    expect((await storage.listApps()).filter((app) => app.uid === result.uid)).toEqual([]);
    expect(await storage.loadRms(result.uid, "config")).toEqual({ records: [1, 2, 3] });

    // 重新安装后仍可读到旧存档
    await install(storage, bytes);
    expect(await storage.loadRms(result.uid, "config")).toEqual({ records: [1, 2, 3] });
  });

  it("升级中途失败会恢复旧版本而不是把旧版本删掉", async () => {
    const storage = new MemoryStorage();
    const bytes = read(available[0]!);
    const first = await install(storage, bytes);
    // 伪造一个更低的旧版本，并写入旧 JAR 哨兵，触发真实升级路径。
    const oldRecord = { ...(await storage.getPackage(first.uid))!, version: "0.1.0" };
    await storage.putPackage(oldRecord);
    await storage.putJar(first.uid, new Uint8Array([1, 2, 3]));

    let failPutApp = true;
    const broken = new Proxy(storage, {
      get(target, property) {
        if (property === "putApp") {
          return async (record: unknown) => {
            if (failPutApp) {
              failPutApp = false;
              throw new Error("模拟升级写盘失败");
            }
            return target.putApp(record as never);
          };
        }
        const value = Reflect.get(target, property);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });

    await expect(install(broken as never, bytes)).rejects.toThrow("模拟升级写盘失败");
    expect((await storage.getPackage(first.uid))?.version).toBe("0.1.0");
    expect([...(await storage.getJar(first.uid))!]).toEqual([1, 2, 3]);
    expect((await storage.listApps()).filter((app) => app.uid === first.uid)).toHaveLength(first.apps.length);
  });

  it("listInstalled 把套件与菜单项配对，并让空套件排在最后", async () => {
    const storage = new MemoryStorage();
    await install(storage, read(available[0]!));
    // 造一个没有菜单项的半成品套件（旧库迁移来的就是这种）。
    await storage.putPackage({
      uid: "0000000000000000",
      name: "半成品",
      version: "",
      source: "migrated",
      installedAt: 1,
      lastLaunched: Date.now(),
    });

    const installed = await listInstalled(storage);
    expect(installed).toHaveLength(2);
    expect(installed.at(-1)?.package.name).toBe("半成品");
    expect(installed[0]!.apps.length).toBeGreaterThan(0);
  });
});
