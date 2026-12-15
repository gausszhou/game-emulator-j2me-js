import type { AppRecord, PackageRecord, RmsEntry, SettingKey } from "./types.ts";

/**
 * 系统存储接口（ADR-0015 §5）。
 *
 * IndexedDB 与内存各实现一份：浏览器用前者，Node 单测用后者。
 * 刻意不把 `IDBDatabase` 之类的类型泄漏到这里，否则内存实现会被拖进 DOM 类型。
 */
export interface OsStorage {
  // ---- 套件 ----
  listPackages(): Promise<PackageRecord[]>;
  getPackage(uid: string): Promise<PackageRecord | undefined>;
  putPackage(record: PackageRecord): Promise<void>;
  /** 删套件时连带删 JAR、MIDlet 记录与存档。 */
  deletePackage(uid: string): Promise<void>;

  // ---- JAR 字节 ----
  getJar(uid: string): Promise<Uint8Array | undefined>;
  putJar(uid: string, bytes: Uint8Array): Promise<void>;

  // ---- 菜单项（每个 MIDlet 一条）----
  listApps(): Promise<AppRecord[]>;
  putApp(record: AppRecord): Promise<void>;
  deleteApp(id: string): Promise<void>;
  /** 删除某套件下的全部 MIDlet 记录。 */
  deleteAppsOf(uid: string): Promise<void>;

  // ---- 每应用存档 ----
  loadRms(uid: string, store: string): Promise<unknown | undefined>;
  /** 列出某应用全部 RecordStore，供启动前同步预取到宿主缓存。 */
  listRms(uid: string): Promise<RmsEntry[]>;
  saveRms(uid: string, store: string, data: unknown): Promise<void>;
  deleteRmsOf(uid: string): Promise<void>;

  // ---- 设置 ----
  getSetting<T>(key: SettingKey): Promise<T | undefined>;
  setSetting<T>(key: SettingKey, value: T): Promise<void>;
}

/** 旧游戏库（`j2me-library`）里一条记录的形状。 */
export interface LegacyGame {
  id: string;
  name: string;
  bytes: Uint8Array;
  addedAt: number;
  lastPlayed: number;
}

/**
 * 旧库读取源。迁移只依赖这个接口，因此迁移逻辑可以在 Node 里测。
 */
export interface LegacySource {
  /** 是否已经迁移过；已迁移则跳过。 */
  isMigrated(): Promise<boolean>;
  /** 读出旧库全部记录。旧库不存在时返回空数组。 */
  read(): Promise<LegacyGame[]>;
  /** 迁移全部成功后调用，写入「已迁移」标记。 */
  markMigrated(): Promise<void>;
}
