import type { AppRecord, LegacyGame, OsStorage, PackageRecord, RmsEntry, SettingKey } from "@gausszhou/j2me-symbian";
import { rmsKey } from "@gausszhou/j2me-symbian";

/**
 * `OsStorage` 的 IndexedDB 实现（ADR-0012 §5）。
 *
 * 五张表：`packages`（套件）、`blobs`（JAR 字节）、`apps`（菜单项）、
 * `rms`（每应用存档）、`settings`（系统设置）。
 * 与内存实现 `MemoryStorage` 保持同一套语义，单测覆盖后者、浏览器用前者。
 */

const DB_NAME = "symbian-fs";
const VERSION = 1;

const PACKAGES = "packages";
const BLOBS = "blobs";
const APPS = "apps";
const RMS = "rms";
const SETTINGS = "settings";

/** 旧游戏库的位置，迁移时只读。 */
const LEGACY_DB = "j2me-library";
const LEGACY_STORE = "games";
const LEGACY_FLAG: SettingKey = "custom:legacyMigrated";

interface BlobRecord {
  uid: string;
  bytes: Uint8Array;
}

interface RmsRow {
  key: string;
  uid: string;
  store: string;
  data: unknown;
}

function requestToPromise<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("IndexedDB 请求失败"));
  });
}

function transactionDone(transaction: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () => reject(transaction.error ?? new Error("IndexedDB 事务失败"));
    transaction.onabort = () => reject(transaction.error ?? new Error("IndexedDB 事务被中止"));
  });
}

let database: Promise<IDBDatabase> | undefined;

function openDatabase(): Promise<IDBDatabase> {
  database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      // 首次创建：五张表一次建好，后续版本只做增量。
      if (!db.objectStoreNames.contains(PACKAGES)) db.createObjectStore(PACKAGES, { keyPath: "uid" });
      if (!db.objectStoreNames.contains(BLOBS)) db.createObjectStore(BLOBS, { keyPath: "uid" });
      if (!db.objectStoreNames.contains(APPS)) db.createObjectStore(APPS, { keyPath: "id" });
      if (!db.objectStoreNames.contains(RMS)) db.createObjectStore(RMS, { keyPath: "key" });
      if (!db.objectStoreNames.contains(SETTINGS)) db.createObjectStore(SETTINGS, { keyPath: "key" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("无法打开系统存储"));
  });
  return database;
}

async function read<T>(store: string, key: IDBValidKey): Promise<T | undefined> {
  const db = await openDatabase();
  return requestToPromise<T | undefined>(db.transaction(store, "readonly").objectStore(store).get(key));
}

async function readAll<T>(store: string): Promise<T[]> {
  const db = await openDatabase();
  return requestToPromise<T[]>(db.transaction(store, "readonly").objectStore(store).getAll());
}

async function write(store: string, value: unknown): Promise<void> {
  const db = await openDatabase();
  const transaction = db.transaction(store, "readwrite");
  transaction.objectStore(store).put(value);
  await transactionDone(transaction);
}

/** 按谓词批量删除；主键由调用方给出，避免对记录形状做假设。 */
async function removeWhere<T>(
  store: string,
  predicate: (value: T) => boolean,
  keyOf: (value: T) => IDBValidKey,
): Promise<void> {
  const db = await openDatabase();
  const transaction = db.transaction(store, "readwrite");
  const objectStore = transaction.objectStore(store);
  const all = await requestToPromise<T[]>(objectStore.getAll());
  for (const value of all) {
    if (predicate(value)) objectStore.delete(keyOf(value));
  }
  await transactionDone(transaction);
}

export const idbStorage: OsStorage = {
  async listPackages(): Promise<PackageRecord[]> {
    const records = await readAll<PackageRecord>(PACKAGES);
    return records.sort((a, b) => b.lastLaunched - a.lastLaunched);
  },

  async getPackage(uid: string): Promise<PackageRecord | undefined> {
    return read<PackageRecord>(PACKAGES, uid);
  },

  async putPackage(record: PackageRecord): Promise<void> {
    await write(PACKAGES, record);
  },

  async deletePackage(uid: string): Promise<void> {
    const db = await openDatabase();
    const transaction = db.transaction([PACKAGES, BLOBS, APPS, RMS], "readwrite");
    transaction.objectStore(PACKAGES).delete(uid);
    transaction.objectStore(BLOBS).delete(uid);
    // `apps` 的主键是 id，`rms` 的主键是 key，分别处理。
    const appStore = transaction.objectStore(APPS);
    for (const record of await requestToPromise<AppRecord[]>(appStore.getAll())) {
      if (record.uid === uid) appStore.delete(record.id);
    }
    const rmsStore = transaction.objectStore(RMS);
    for (const row of await requestToPromise<RmsRow[]>(rmsStore.getAll())) {
      if (row.uid === uid) rmsStore.delete(row.key);
    }
    await transactionDone(transaction);
  },

  async getJar(uid: string): Promise<Uint8Array | undefined> {
    const record = await read<BlobRecord>(BLOBS, uid);
    if (!record) return undefined;
    return record.bytes instanceof Uint8Array ? record.bytes : new Uint8Array(record.bytes);
  },

  async putJar(uid: string, bytes: Uint8Array): Promise<void> {
    // 存副本：调用方后续修改原数组不影响已安装内容（与 MemoryStorage 一致）。
    await write(BLOBS, { uid, bytes: bytes.slice() } satisfies BlobRecord);
  },

  async listApps(): Promise<AppRecord[]> {
    const records = await readAll<AppRecord>(APPS);
    return records.sort((a, b) => b.lastLaunched - a.lastLaunched);
  },

  async putApp(record: AppRecord): Promise<void> {
    await write(APPS, record);
  },

  async deleteApp(id: string): Promise<void> {
    const db = await openDatabase();
    const transaction = db.transaction(APPS, "readwrite");
    transaction.objectStore(APPS).delete(id);
    await transactionDone(transaction);
  },

  async deleteAppsOf(uid: string): Promise<void> {
    await removeWhere<AppRecord>(APPS, (value) => value.uid === uid, (value) => value.id);
  },

  async loadRms(uid: string, store: string): Promise<unknown | undefined> {
    const row = await read<RmsRow>(RMS, rmsKey(uid, store));
    return row?.data;
  },

  async listRms(uid: string): Promise<RmsEntry[]> {
    const rows = await readAll<RmsRow>(RMS);
    return rows
      .filter((row) => row.uid === uid && row.data !== null && row.data !== undefined)
      .map((row) => ({ key: row.key, uid: row.uid, store: row.store, data: row.data }));
  },

  async saveRms(uid: string, store: string, data: unknown): Promise<void> {
    await write(RMS, { key: rmsKey(uid, store), uid, store, data } satisfies RmsRow);
  },

  async deleteRmsOf(uid: string): Promise<void> {
    await removeWhere<RmsRow>(RMS, (value) => value.uid === uid, (value) => value.key);
  },

  async getSetting<T>(key: SettingKey): Promise<T | undefined> {
    const row = await read<{ key: string; value: T }>(SETTINGS, key);
    return row?.value;
  },

  async setSetting<T>(key: SettingKey, value: T): Promise<void> {
    await write(SETTINGS, { key, value });
  },
};

/**
 * 旧游戏库的读取源。旧库不存在时返回空数组——首次安装的用户不该报错。
 */
export const legacySource = {
  async isMigrated(): Promise<boolean> {
    return (await idbStorage.getSetting<boolean>(LEGACY_FLAG)) === true;
  },
  async read(): Promise<LegacyGame[]> {
    const db = await openLegacy();
    // 旧库不存在：openLegacy 已经确认过并返回 undefined。
    if (!db) return [];
    try {
      if (!db.objectStoreNames.contains(LEGACY_STORE)) return [];
      const records = await requestToPromise<LegacyGame[]>(
        db.transaction(LEGACY_STORE, "readonly").objectStore(LEGACY_STORE).getAll(),
      );
      return records.map((record) => ({
        ...record,
        bytes: record.bytes instanceof Uint8Array ? record.bytes : new Uint8Array(record.bytes),
      }));
    } finally {
      db.close();
    }
  },
  async markMigrated(): Promise<void> {
    await idbStorage.setSetting(LEGACY_FLAG, true);
  },
};

/**
 * 打开旧库。**不创建**：浏览器里 `open()` 遇到不存在的库会创建并触发
 * `onupgradeneeded`（oldVersion === 0），据此判定「旧库不存在」并收场，
 * 避免给首次安装的用户留下一个空库。
 */
function openLegacy(): Promise<IDBDatabase | undefined> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(LEGACY_DB);
    let existed = true;
    request.onupgradeneeded = (event) => {
      if ((event as IDBVersionChangeEvent).oldVersion === 0) {
        existed = false;
        // 关掉这个刚被创建的空库，随后删掉它。
        request.transaction?.abort();
      }
    };
    request.onsuccess = () => {
      const db = request.result;
      if (existed) {
        resolve(db);
        return;
      }
      db.close();
      indexedDB.deleteDatabase(LEGACY_DB);
      resolve(undefined);
    };
    request.onerror = () => {
      if (!existed) resolve(undefined);
      else reject(request.error ?? new Error("无法打开旧游戏库"));
    };
    request.onblocked = () => resolve(undefined);
  });
}
