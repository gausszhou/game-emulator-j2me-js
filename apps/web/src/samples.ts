/**
 * 应用商店条目与「是否已安装」判定。
 *
 * 安装身份以 JAR 内容派生的 `uid`（`sha1(jar)` 前 8 字节）为命名空间。
 * 不能按显示名/前缀匹配：不同作品的 `MIDlet-Name` 可能互为前缀，
 * 甚至只写系列名（例如某一套件的清单名是系列名，另两套是完整标题），
 * 前缀匹配会把未安装的条目误判成已安装。
 */
export interface SampleGame {
  readonly name: string;
  readonly url: string;
  /** 套件身份（与 `PackageRecord.uid` 相同）。声明后只按 uid 判定。 */
  readonly uid?: string;
  /** 商店图标地址：站内相对路径、绝对 URL 或 data URI。 */
  readonly icon?: string;
}

/** 判定只依赖已安装套件的 id 与显示名。 */
export interface InstalledGame {
  readonly id: string;
  readonly name: string;
}

function stripJarSuffix(name: string): string {
  return name.replace(/\.jar$/i, "");
}

/**
 * 商店条目是否已安装。
 *
 * - 条目带 `uid`：只认 id 相同的已安装套件（命名空间隔离）；
 * - 旧清单没有 `uid`：只接受完整同名，绝不按前缀推断。
 */
export function isSampleInstalled(
  sample: SampleGame,
  installed: readonly InstalledGame[],
): boolean {
  if (sample.uid) {
    return installed.some((game) => game.id === sample.uid);
  }
  const sampleName = stripJarSuffix(sample.name);
  return installed.some((game) => stripJarSuffix(game.name) === sampleName);
}
