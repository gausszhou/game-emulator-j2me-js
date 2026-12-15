import { describe, expect, it } from "vitest";
import { MemoryStorage } from "../src/memory.ts";
import { appId } from "../src/types.ts";

const pkg = (uid: string, name = "样本") => ({
  uid,
  name,
  version: "1.0",
  source: "install" as const,
  installedAt: 1,
  lastLaunched: 2,
});

describe("MemoryStorage", () => {
  it("套件与 JAR 的读写", async () => {
    const storage = new MemoryStorage();
    await storage.putJar("abc", new Uint8Array([1, 2, 3]));
    await storage.putPackage(pkg("abc"));

    expect((await storage.getPackage("abc"))?.name).toBe("样本");
    expect([...(await storage.getJar("abc"))!]).toEqual([1, 2, 3]);
    expect(await storage.listPackages()).toHaveLength(1);
  });

  it("存 JAR 时复制副本，调用方后续修改不影响已安装内容", async () => {
    const storage = new MemoryStorage();
    const bytes = new Uint8Array([9, 9]);
    await storage.putJar("abc", bytes);
    bytes[0] = 0;
    expect((await storage.getJar("abc"))![0]).toBe(9);
  });

  it("getJar 返回副本，改返回值不污染存储", async () => {
    const storage = new MemoryStorage();
    await storage.putJar("abc", new Uint8Array([5]));
    const read = (await storage.getJar("abc"))!;
    read[0] = 0;
    expect((await storage.getJar("abc"))![0]).toBe(5);
  });

  it("删除套件会连带清掉 JAR、MIDlet 记录与存档", async () => {
    const storage = new MemoryStorage();
    await storage.putJar("aaa", new Uint8Array([1]));
    await storage.putPackage(pkg("aaa"));
    await storage.seedApp("aaa", 0, "a.Main");
    await storage.seedApp("aaa", 1, "a.Second");
    await storage.saveRms("aaa", "config", { records: [] });

    // 另一个套件的数据不能被误删。
    await storage.putJar("bbb", new Uint8Array([2]));
    await storage.putPackage(pkg("bbb"));
    await storage.seedApp("bbb", 0, "b.Main");
    await storage.saveRms("bbb", "config", { records: [] });

    await storage.deletePackage("aaa");

    expect(await storage.getPackage("aaa")).toBeUndefined();
    expect(await storage.getJar("aaa")).toBeUndefined();
    expect(await storage.loadRms("aaa", "config")).toBeUndefined();
    expect((await storage.listApps()).map((app) => app.uid)).toEqual(["bbb"]);
    expect(await storage.getPackage("bbb")).toBeDefined();
  });

  it("存档按应用隔离，同名 RecordStore 不互相覆盖", async () => {
    const storage = new MemoryStorage();
    await storage.saveRms("aaa", "config", { owner: "aaa" });
    await storage.saveRms("bbb", "config", { owner: "bbb" });

    expect(await storage.loadRms("aaa", "config")).toEqual({ owner: "aaa" });
    expect(await storage.loadRms("bbb", "config")).toEqual({ owner: "bbb" });

    await storage.deleteRmsOf("aaa");
    expect(await storage.loadRms("aaa", "config")).toBeUndefined();
    expect(await storage.loadRms("bbb", "config")).toEqual({ owner: "bbb" });
  });

  it("listRms 只返回指定应用的 RecordStore 全量数据", async () => {
    const storage = new MemoryStorage();
    await storage.saveRms("aaa", "config", { owner: "aaa" });
    await storage.saveRms("aaa", "member", { level: 3 });
    await storage.saveRms("bbb", "config", { owner: "bbb" });

    const rows = await storage.listRms("aaa");
    expect(rows.map((row) => row.store).sort()).toEqual(["config", "member"]);
    expect(rows.every((row) => row.uid === "aaa")).toBe(true);
    expect(rows.find((row) => row.store === "member")?.data).toEqual({ level: 3 });
    expect(await storage.listRms("missing")).toEqual([]);

    // saveRms 写 null 表示删除，listRms 不应再返回它。
    await storage.saveRms("aaa", "member", null);
    expect((await storage.listRms("aaa")).map((row) => row.store)).toEqual(["config"]);
  });

  it("设置读写与默认值分离（默认值由调用方决定）", async () => {
    const storage = new MemoryStorage();
    expect(await storage.getSetting("osShell")).toBeUndefined();
    await storage.setSetting("osShell", "off");
    expect(await storage.getSetting("osShell")).toBe("off");
  });

  it("seedApp 使用 uid:index 作为主键", async () => {
    const storage = new MemoryStorage();
    const record = await storage.seedApp("aaa", 3, "a.Main");
    expect(record.id).toBe(appId("aaa", 3));
    expect((await storage.listApps())[0]?.className).toBe("a.Main");
  });
});
