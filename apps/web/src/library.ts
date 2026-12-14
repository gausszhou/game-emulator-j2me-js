import { appUid, migrateLegacy, type LegacyGame, type PackageRecord } from "@gausszhou/j2me-symbian";
import { idbStorage, legacySource } from "./os/idb.ts";

/**
 * 游戏库：从「一个扁平的 IndexedDB 列表」升级为系统存储（ADR-0012）。
 *
 * 对外仍暴露原来的五个函数，`App.vue` 不用改。内部差异：
 * - id 从随机 UUID 改为 `uid = sha1(jar)[0..8]`，同一个 JAR 重复导入即覆盖；
 * - 数据落在 `symbian-fs` 的 `packages` + `blobs` 两张表；
 * - 首次运行把旧库 `j2me-library` 的数据自动迁移过来，成功后写标记。
 */
export interface StoredGame {
  id: string;
  name: string;
  bytes: Uint8Array;
  addedAt: number;
  lastPlayed: number;
}

/** 迁移失败时退回到旧库直读，保证用户至少还能玩。 */
let useLegacyFallback = false;
let readyPromise: Promise<void> | undefined;

function ready(): Promise<void> {
  readyPromise ??= (async () => {
    try {
      const result = await migrateLegacy(legacySource, idbStorage);
      if (result.failed.length > 0) {
        // 部分失败：已成功的一条已在库里，剩下的下次启动重试，这里只报出来。
        console.warn("[游戏库] 部分旧数据迁移失败：", result.failed);
      }
      if (result.imported > 0) {
        console.info(`[游戏库] 已迁移 ${result.imported} 个旧应用`);
      }
    } catch (error) {
      // 整个迁移失败（例如 IndexedDB 不可用）：退回旧库直读。
      useLegacyFallback = true;
      console.error("[游戏库] 迁移失败，退回到旧库读取：", error);
    }
  })();
  return readyPromise;
}

function toStoredGame(record: PackageRecord, bytes: Uint8Array): StoredGame {
  return {
    id: record.uid,
    name: record.name,
    bytes,
    addedAt: record.installedAt,
    lastPlayed: record.lastLaunched,
  };
}

async function legacyList(): Promise<LegacyGame[]> {
  try {
    return await legacySource.read();
  } catch (error) {
    console.error("[游戏库] 读取旧库失败：", error);
    return [];
  }
}

export async function saveGame(name: string, bytes: Uint8Array): Promise<StoredGame> {
  await ready();
  const uid = appUid(bytes);
  const now = Date.now();
  const existing = await idbStorage.getPackage(uid);
  const record: PackageRecord = {
    uid,
    name,
    // 这一层不解析清单，版本沿用既有值；走 ams.install() 的路径才会写入真实版本。
    version: existing?.version ?? "",
    source: existing?.source ?? "install",
    installedAt: existing?.installedAt ?? now,
    lastLaunched: now,
  };
  await idbStorage.putJar(uid, bytes);
  await idbStorage.putPackage(record);
  return toStoredGame(record, bytes);
}

export async function listGames(): Promise<StoredGame[]> {
  await ready();
  if (useLegacyFallback) {
    const games = await legacyList();
    return games.sort((a, b) => b.lastPlayed - a.lastPlayed);
  }
  const packages = await idbStorage.listPackages();
  const games: StoredGame[] = [];
  for (const record of packages) {
    const bytes = await idbStorage.getJar(record.uid);
    // JAR 字节缺失说明数据不完整，跳过并报出来，不要静默隐藏。
    if (!bytes) {
      console.warn(`[游戏库] 应用 ${record.name}（${record.uid}）缺少 JAR 字节，已跳过`);
      continue;
    }
    games.push(toStoredGame(record, bytes));
  }
  return games;
}

export async function getGame(id: string): Promise<StoredGame | undefined> {
  await ready();
  if (useLegacyFallback) {
    return (await legacyList()).find((game) => game.id === id);
  }
  const record = await idbStorage.getPackage(id);
  if (!record) return undefined;
  const bytes = await idbStorage.getJar(id);
  if (!bytes) return undefined;
  return toStoredGame(record, bytes);
}

export async function deleteGame(id: string): Promise<void> {
  await ready();
  // 删套件会连带清掉 JAR、MIDlet 记录与存档（ADR-0012 §5）。
  await idbStorage.deletePackage(id);
}

export async function touchGame(id: string): Promise<void> {
  await ready();
  const record = await idbStorage.getPackage(id);
  if (!record) return;
  await idbStorage.putPackage({ ...record, lastLaunched: Date.now() });
}
