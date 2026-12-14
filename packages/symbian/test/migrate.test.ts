import { describe, expect, it } from "vitest";
import { MemoryLegacySource, MemoryStorage } from "../src/memory.ts";
import { migrateLegacy } from "../src/migrate.ts";
import type { LegacySource, OsStorage } from "../src/store.ts";
import { appUid } from "../src/uid.ts";

const jar = (marker: number) => new Uint8Array([0x50, 0x4b, 0x03, 0x04, marker]);
const legacy = (name: string, marker: number, addedAt = 100, lastPlayed = 200) => ({
  id: `legacy-${marker}`,
  name,
  bytes: jar(marker),
  addedAt,
  lastPlayed,
});

describe("migrateLegacy", () => {
  it("把旧库导入新存储，并保留时间戳", async () => {
    const storage = new MemoryStorage();
    const source = new MemoryLegacySource([legacy("彩虹城堡1", 1, 111, 222)]);

    const result = await migrateLegacy(source, storage, 999);

    expect(result.imported).toBe(1);
    expect(result.failed).toEqual([]);
    expect(result.markedMigrated).toBe(true);

    const uid = appUid(jar(1));
    const record = await storage.getPackage(uid);
    expect(record?.name).toBe("彩虹城堡1");
    expect(record?.source).toBe("migrated");
    // 保留旧时间戳，游戏库排序不会因为迁移被打乱。
    expect(record?.installedAt).toBe(111);
    expect(record?.lastLaunched).toBe(222);
    expect([...(await storage.getJar(uid))!]).toEqual([...jar(1)]);
  });

  it("幂等：重复迁移不产生重复条目", async () => {
    const storage = new MemoryStorage();
    const games = [legacy("A", 1), legacy("B", 2)];

    const first = await migrateLegacy(new MemoryLegacySource(games), storage);
    expect(first.imported).toBe(2);

    // 同一个源再跑一次：已标记迁移，直接跳过。
    const again = new MemoryLegacySource(games);
    await again.markMigrated();
    expect((await migrateLegacy(again, storage)).imported).toBe(0);
    expect(await storage.listPackages()).toHaveLength(2);

    // 换个「未标记」的新源但内容相同：靠 uid 去重，仍然不会重复。
    const third = new MemoryLegacySource(games);
    const result = await migrateLegacy(third, storage);
    expect(result.imported).toBe(0);
    expect(result.skipped).toBe(2);
    expect(await storage.listPackages()).toHaveLength(2);
  });

  it("空旧库也标记已迁移，避免每次启动都白扫一遍", async () => {
    const storage = new MemoryStorage();
    const result = await migrateLegacy(new MemoryLegacySource([]), storage);
    expect(result.markedMigrated).toBe(true);
    expect(result.imported).toBe(0);
  });

  it("有失败条目不写标记，下次启动重试", async () => {
    const storage = new MemoryStorage();
    const source = new MemoryLegacySource([legacy("好的", 1), legacy("空的", 2)]);
    // 把第二条的字节弄成空的，制造失败。
    const original = await source.read();
    original[1]!.bytes = new Uint8Array(0);
    const failing: LegacySource = {
      isMigrated: () => source.isMigrated(),
      read: async () => original,
      markMigrated: () => source.markMigrated(),
    };

    const result = await migrateLegacy(failing, storage);

    expect(result.imported).toBe(1);
    expect(result.failed).toEqual([{ name: "空的", error: "字节为空" }]);
    expect(result.markedMigrated).toBe(false);
    // 未标记 → 下次还会重试。
    expect(await source.isMigrated()).toBe(false);
  });

  it("存储写入抛错时不标记，也不吞掉异常", async () => {
    const storage = new MemoryStorage();
    // 用 Proxy 包一层：只让 putJar 失败，其余方法照常并把 this 绑回原对象。
    const broken = new Proxy(storage, {
      get(target, property) {
        if (property === "getPackage") return async () => undefined;
        if (property === "putJar") {
          return async () => {
            throw new Error("磁盘满了");
          };
        }
        const value = Reflect.get(target, property);
        return typeof value === "function" ? value.bind(target) : value;
      },
    }) as OsStorage;
    const source = new MemoryLegacySource([legacy("A", 1)]);

    const result = await migrateLegacy(source, broken);

    expect(result.imported).toBe(0);
    expect(result.failed).toEqual([{ name: "A", error: "磁盘满了" }]);
    expect(result.markedMigrated).toBe(false);
  });
});
