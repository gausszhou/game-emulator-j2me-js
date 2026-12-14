import type { LegacySource, OsStorage } from "./store.ts";
import type { PackageRecord } from "./types.ts";
import { appUid } from "./uid.ts";

/** 迁移结果。失败条目会保留在 `failed` 里，且**不会**写入「已迁移」标记。 */
export interface MigrationResult {
  /** 新导入的套件数。 */
  imported: number;
  /** 因已存在而跳过的套件数（同一个 JAR 装过两次，或迁移中断后重跑）。 */
  skipped: number;
  /** 失败条目；非空时下次启动会重试。 */
  failed: Array<{ name: string; error: string }>;
  /** 是否写入了「已迁移」标记。 */
  markedMigrated: boolean;
}

/**
 * 把旧游戏库（`j2me-library`）导入新系统存储（ADR-0012 §5）。
 *
 * 三条硬约束：
 * 1. **幂等**：同一个 JAR 无论迁移几次都只留一条（用 `uid` 去重）；
 * 2. **失败不标记**：只要有一条失败，就不写「已迁移」，下次启动整体重试；
 * 3. **不删旧库**：迁移只读旧库，旧数据留给回退路径。
 */
export async function migrateLegacy(
  source: LegacySource,
  storage: OsStorage,
  now = Date.now(),
): Promise<MigrationResult> {
  const result: MigrationResult = { imported: 0, skipped: 0, failed: [], markedMigrated: false };

  if (await source.isMigrated()) return result;

  const games = await source.read();

  for (const game of games) {
    try {
      if (game.bytes.length === 0) throw new Error("字节为空");
      const uid = appUid(game.bytes);
      if (await storage.getPackage(uid)) {
        result.skipped += 1;
        continue;
      }
      await storage.putJar(uid, game.bytes);
      const record: PackageRecord = {
        uid,
        name: game.name,
        // 旧库没有版本信息；留空表示「未知」，安装同 uid 的新包会被判定为升级。
        version: "",
        source: "migrated",
        // 保留旧库的时间戳，游戏库里「最近游玩」的排序才不会因为迁移被打乱。
        installedAt: game.addedAt || now,
        lastLaunched: game.lastPlayed || game.addedAt || now,
      };
      await storage.putPackage(record);
      result.imported += 1;
    } catch (error) {
      result.failed.push({
        name: game.name,
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }

  // 全部成功（含「本来就没有数据」）才标记，否则下次重试。
  if (result.failed.length === 0) {
    await source.markMigrated();
    result.markedMigrated = true;
  }
  return result;
}
