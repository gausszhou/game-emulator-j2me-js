import type { LegacyGame, OsStorage } from "./store.ts";
import {
  type AppRecord,
  appId,
  type PackageRecord,
  type RmsEntry,
  rmsKey,
  type SettingKey,
} from "./types.ts";

/**
 * 内存版 `OsStorage`：给 Node 单测用。
 *
 * 行为要与 IndexedDB 实现保持一致（尤其是「删套件连带删干净」），
 * 否则测试通过而浏览器出错。
 */
export class MemoryStorage implements OsStorage {
  private readonly packages = new Map<string, PackageRecord>();
  private readonly jars = new Map<string, Uint8Array>();
  private readonly apps = new Map<string, AppRecord>();
  private readonly rms = new Map<string, unknown>();
  private readonly settings = new Map<string, unknown>();

  /** 便于断言「有没有残留」。 */
  get stats(): { packages: number; jars: number; apps: number; rms: number } {
    return {
      packages: this.packages.size,
      jars: this.jars.size,
      apps: this.apps.size,
      rms: this.rms.size,
    };
  }

  async listPackages(): Promise<PackageRecord[]> {
    return [...this.packages.values()].sort((a, b) => b.lastLaunched - a.lastLaunched);
  }

  async getPackage(uid: string): Promise<PackageRecord | undefined> {
    return this.packages.get(uid);
  }

  async putPackage(record: PackageRecord): Promise<void> {
    this.packages.set(record.uid, { ...record });
  }

  async deletePackage(uid: string): Promise<void> {
    this.packages.delete(uid);
    this.jars.delete(uid);
    for (const key of [...this.apps.keys()]) {
      if (this.apps.get(key)?.uid === uid) this.apps.delete(key);
    }
    for (const key of [...this.rms.keys()]) {
      if (key.startsWith(`${uid}/`)) this.rms.delete(key);
    }
  }

  async getJar(uid: string): Promise<Uint8Array | undefined> {
    const bytes = this.jars.get(uid);
    return bytes ? bytes.slice() : undefined;
  }

  async putJar(uid: string, bytes: Uint8Array): Promise<void> {
    // 存副本：调用方后续修改原数组不应该影响已安装的内容。
    this.jars.set(uid, bytes.slice());
  }

  async listApps(): Promise<AppRecord[]> {
    return [...this.apps.values()].sort((a, b) => b.lastLaunched - a.lastLaunched);
  }

  async putApp(record: AppRecord): Promise<void> {
    this.apps.set(record.id, { ...record });
  }

  async deleteApp(id: string): Promise<void> {
    this.apps.delete(id);
  }

  async deleteAppsOf(uid: string): Promise<void> {
    for (const [key, record] of [...this.apps]) {
      if (record.uid === uid) this.apps.delete(key);
    }
  }

  async loadRms(uid: string, store: string): Promise<unknown | undefined> {
    return this.rms.get(rmsKey(uid, store));
  }

  async listRms(uid: string): Promise<RmsEntry[]> {
    const prefix = `${uid}/`;
    return [...this.rms.entries()]
      // saveRms(..., null) 表示删除；不要把它当成存在的存档返回。
      .filter(([key, data]) => key.startsWith(prefix) && data !== null && data !== undefined)
      .map(([key, data]) => ({
        key,
        uid,
        store: key.slice(prefix.length),
        data,
      }));
  }

  async saveRms(uid: string, store: string, data: unknown): Promise<void> {
    this.rms.set(rmsKey(uid, store), data);
  }

  async deleteRmsOf(uid: string): Promise<void> {
    for (const key of [...this.rms.keys()]) {
      if (key.startsWith(`${uid}/`)) this.rms.delete(key);
    }
  }

  async getSetting<T>(key: SettingKey): Promise<T | undefined> {
    return this.settings.get(key) as T | undefined;
  }

  async setSetting<T>(key: SettingKey, value: T): Promise<void> {
    this.settings.set(key, value);
  }

  /** 测试辅助：直接塞一条 MIDlet 记录，免去走完整安装流程。 */
  async seedApp(uid: string, midletIndex: number, className: string): Promise<AppRecord> {
    const record: AppRecord = {
      id: appId(uid, midletIndex),
      uid,
      midletName: `测试应用 ${midletIndex}`,
      vendor: "测试",
      version: "1.0",
      className,
      midletIndex,
      installedAt: Date.now(),
      lastLaunched: Date.now(),
    };
    await this.putApp(record);
    return record;
  }
}

/** 内存版旧库源，用于测迁移。 */
export class MemoryLegacySource {
  private migrated = false;
  private games: LegacyGame[];

  constructor(games: LegacyGame[] = []) {
    this.games = games;
  }

  async isMigrated(): Promise<boolean> {
    return this.migrated;
  }

  async read(): Promise<LegacyGame[]> {
    return this.games.map((game) => ({ ...game }));
  }

  async markMigrated(): Promise<void> {
    this.migrated = true;
  }
}
