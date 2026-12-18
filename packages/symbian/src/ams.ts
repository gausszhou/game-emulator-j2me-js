import { ClassFile, Jar, Suite } from "@gausszhou/j2me";
import { decodeGif, decodePng } from "@gausszhou/j2me";
import type { OsStorage } from "./store.ts";
import { type AppRecord, appId, type PackageRecord } from "./types.ts";
import { appUid } from "./uid.ts";

/**
 * AMS：应用安装管理（ADR-0015）。
 *
 * 这里只做**安装/卸载/枚举**，不碰运行时——启动应用是 S3 的事。
 * 因此整个文件都能在 Node 里跑，不需要浏览器。
 */

/** 安装失败的原因，UI 据此选文案。 */
export type InstallFailure =
  | "empty"
  | "not-a-zip"
  | "no-midlets"
  | "missing-class"
  | "unsupported-class"
  | "downgrade";

export class InstallError extends Error {
  readonly reason: InstallFailure;

  constructor(message: string, reason: InstallFailure) {
    super(message);
    this.name = "InstallError";
    this.reason = reason;
  }
}

/** 安装结果。 */
export interface InstallResult {
  uid: string;
  /** `installed` 新装；`upgraded` 覆盖升级；`unchanged` 同版本已存在（未改动）。 */
  status: "installed" | "upgraded" | "unchanged";
  name: string;
  vendor: string;
  version: string;
  apps: AppRecord[];
}

/** 一个已安装应用（套件 + 它的菜单项）。 */
export interface InstalledPackage {
  package: PackageRecord;
  apps: AppRecord[];
}

/** 最高可接受的 class 文件主版本：Java 8。再高说明不是 J2ME 时代的产物。 */
const MAX_CLASS_MAJOR = 52;

/** CLDC 1.1 对应的 class 版本上界，超过只警告不拒绝。 */
const CLDC_CLASS_MAJOR = 48;

/** 解析 `1.2.3` 形式的版本号；无法解析的段按 0 处理。 */
function versionParts(version: string): number[] {
  return version
    .split(/[.\-_+]/)
    .map((part) => {
      const value = Number.parseInt(part, 10);
      return Number.isFinite(value) ? value : 0;
    });
}

/** 比较两个版本号：正数表示 a 更新，负数表示 b 更新，0 相同。 */
export function compareVersions(a: string, b: string): number {
  const left = versionParts(a);
  const right = versionParts(b);
  const length = Math.max(left.length, right.length);
  for (let index = 0; index < length; index += 1) {
    const delta = (left[index] ?? 0) - (right[index] ?? 0);
    if (delta !== 0) return delta;
  }
  return 0;
}

/** 解出图标字节；不是可识别的图片就丢弃并报出来，不让它拖垮安装。 */
function readIcon(jar: Jar, path: string | null): Uint8Array | undefined {
  if (!path) return undefined;
  const entry = path.startsWith("/") ? path.slice(1) : path;
  if (!jar.has(entry)) {
    console.warn(`[symbian] 图标缺失：${path}`);
    return undefined;
  }
  const bytes = jar.read(entry);
  try {
    // 校验能解出来：坏图不应该等到画菜单时才崩。
    if (bytes[0] === 0x89 && bytes[1] === 0x50) decodePng(bytes);
    else if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46) decodeGif(bytes);
    else {
      console.warn(`[symbian] 图标格式未知，已忽略：${path}`);
      return undefined;
    }
    return bytes;
  } catch (error) {
    console.warn(`[symbian] 图标解码失败，已忽略：${path}`, error);
    return undefined;
  }
}

/**
 * ZIP 签名检查。
 *
 * `Jar` 本身对垃圾字节很宽容（会当成空归档），所以「是不是 ZIP」必须自己判，
 * 否则错误原因会从「不是 JAR」退化成含糊的「没有 MIDlet-1」。
 */
function looksLikeZip(bytes: Uint8Array): boolean {
  if (bytes.length < 4) return false;
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) return false;
  const third = bytes[2];
  const fourth = bytes[3];
  // 本地文件头 PK\x03\x04
  if (third === 0x03 && fourth === 0x04) return true;
  // 空归档 PK\x05\x06
  if (third === 0x05 && fourth === 0x06) return true;
  // 跨卷 PK\x07\x08
  return third === 0x07 && fourth === 0x08;
}

/** 解析并校验 JAR，产出待写入的记录（不落盘）。 */
function inspect(bytes: Uint8Array): { uid: string; suite: Suite; apps: AppRecord[]; name: string } {
  if (bytes.length === 0) throw new InstallError("文件为空", "empty");
  if (!looksLikeZip(bytes)) throw new InstallError("不是 JAR/ZIP 文件（签名不符）", "not-a-zip");

  let jar: Jar;
  try {
    jar = new Jar(bytes);
  } catch (error) {
    throw new InstallError(
      `不是有效的 JAR（ZIP 解析失败）：${error instanceof Error ? error.message : String(error)}`,
      "not-a-zip",
    );
  }

  let suite: Suite;
  try {
    suite = Suite.fromJar(jar);
  } catch (error) {
    throw new InstallError(
      `JAR 清单非法：${error instanceof Error ? error.message : String(error)}`,
      "no-midlets",
    );
  }

  if (suite.midlets.length === 0) {
    throw new InstallError("不是 J2ME 应用：清单里没有 MIDlet-1", "no-midlets");
  }

  const now = Date.now();
  const uid = appUid(bytes);
  const apps: AppRecord[] = suite.midlets.map((midlet) => {
    const entry = `${midlet.className.replace(/\./g, "/")}.class`;
    if (!jar.has(entry)) {
      throw new InstallError(`主类不存在：${midlet.className}`, "missing-class");
    }
    // 校验 class 版本：太低能跑，太高说明不是这个年代的东西。
    let major = CLDC_CLASS_MAJOR;
    try {
      major = ClassFile.parse(jar.read(entry)).major;
    } catch (error) {
      throw new InstallError(
        `主类无法解析：${midlet.className}（${error instanceof Error ? error.message : String(error)}）`,
        "missing-class",
      );
    }
    if (major > MAX_CLASS_MAJOR) {
      throw new InstallError(
        `class 版本过高（${major}.x）：不是 J2ME 应用`,
        "unsupported-class",
      );
    }
    if (major > CLDC_CLASS_MAJOR) {
      console.warn(`[symbian] ${midlet.className} 的 class 版本为 ${major}.x，超出 CLDC 1.1 但会尝试运行`);
    }

    return {
      id: appId(uid, midlet.index),
      uid,
      midletName: midlet.name,
      vendor: suite.attributes.get("MIDlet-Vendor") ?? "",
      version: suite.attributes.get("MIDlet-Version") ?? "",
      className: midlet.className,
      midletIndex: midlet.index,
      icon: readIcon(jar, midlet.icon),
      installedAt: now,
      lastLaunched: now,
    } satisfies AppRecord;
  });

  const name = suite.attributes.get("MIDlet-Name") ?? apps[0]!.midletName;
  return { uid, suite, apps, name };
}

/** 安装前的轻量预览：给 S60 安装确认对话框用，不写盘。 */
export interface PackagePreview {
  uid: string;
  name: string;
  vendor: string;
  version: string;
  midlets: Array<{ name: string; index: number }>;
}

/** 校验并预览一个 JAR；失败抛 InstallError，便于安装确认前给出可读原因。 */
export function inspectJar(bytes: Uint8Array): PackagePreview {
  const { uid, suite, apps, name } = inspect(bytes);
  return {
    uid,
    name,
    vendor: suite.attributes.get("MIDlet-Vendor") ?? apps[0]?.vendor ?? "",
    version: suite.attributes.get("MIDlet-Version") ?? apps[0]?.version ?? "",
    midlets: apps.map((app) => ({ name: app.midletName, index: app.midletIndex })),
  };
}

/**
 * 安装一个 JAR。
 *
 * 同一份字节重复安装由 `uid` 收敛：版本更高则覆盖升级，相同则原样返回，
 * 更低则拒绝（ADR-0015 §5）。
 */
export async function install(storage: OsStorage, bytes: Uint8Array): Promise<InstallResult> {
  const { uid, apps, name } = inspect(bytes);
  const vendor = apps[0]?.vendor ?? "";
  const version = apps[0]?.version ?? "";
  const existing = await storage.getPackage(uid);

  if (existing) {
    const delta = compareVersions(version, existing.version ?? "");
    if (delta < 0) {
      throw new InstallError(
        `已安装更高版本（${existing.version || "未知"}），拒绝降级到 ${version || "未知"}`,
        "downgrade",
      );
    }
    if (delta === 0) {
      // 同版本：不重复写盘，直接返回既有菜单项。
      const installed = (await storage.listApps()).filter((app) => app.uid === uid);
      return { uid, status: "unchanged", name, vendor, version, apps: installed };
    }
  }

  const now = Date.now();
  const record: PackageRecord = {
    uid,
    name,
    version,
    source: existing?.source ?? "install",
    installedAt: existing?.installedAt ?? now,
    lastLaunched: now,
  };
  // 升级失败要恢复旧版本，而不是把旧版本一起删掉。
  const previousJar = existing ? await storage.getJar(uid) : undefined;
  const previousApps = existing
    ? (await storage.listApps()).filter((app) => app.uid === uid)
    : [];

  try {
    await storage.putJar(uid, bytes);
    await storage.putPackage(record);
    // 覆盖安装时先清掉旧菜单项，避免 MIDlet 数量变化后留下孤儿。
    await storage.deleteAppsOf(uid);
    for (const app of apps) await storage.putApp(app);
  } catch (error) {
    try {
      if (existing) {
        if (previousJar) await storage.putJar(uid, previousJar);
        await storage.putPackage(existing);
        await storage.deleteAppsOf(uid);
        for (const app of previousApps) await storage.putApp(app);
      } else {
        await storage.deletePackage(uid);
      }
    } catch (restoreError) {
      console.error("[symbian] 安装回滚失败：", restoreError);
    }
    throw error;
  }

  return {
    uid,
    status: existing ? "upgraded" : "installed",
    name,
    vendor,
    version,
    apps,
  };
}

export interface UninstallOptions {
  /** 为 true 时卸载套件但保留该应用的 RMS 存档，重装后可继续读取。 */
  readonly keepRms?: boolean;
}

/** 卸载：默认连 JAR、菜单项与存档一起清掉；可显式选择保留存档。 */
export async function uninstall(
  storage: OsStorage,
  uid: string,
  options: UninstallOptions = {},
): Promise<void> {
  if (!options.keepRms) {
    await storage.deletePackage(uid);
    return;
  }
  const rms = await storage.listRms(uid);
  await storage.deletePackage(uid);
  for (const entry of rms) {
    await storage.saveRms(uid, entry.store, entry.data);
  }
}

/** 列出全部已安装应用，供菜单渲染。 */
export async function listInstalled(storage: OsStorage): Promise<InstalledPackage[]> {
  const [packages, apps] = await Promise.all([storage.listPackages(), storage.listApps()]);
  return packages
    .map((record) => ({
      package: record,
      apps: apps
        .filter((app) => app.uid === record.uid)
        .sort((a, b) => a.midletIndex - b.midletIndex),
    }))
    // 没有菜单项的套件是半成品（旧库迁移来的就是这种），排到最后但不隐藏。
    .sort((a, b) => {
      const left = a.apps.length === 0 ? 1 : 0;
      const right = b.apps.length === 0 ? 1 : 0;
      if (left !== right) return left - right;
      return b.package.lastLaunched - a.package.lastLaunched;
    });
}

/** 菜单应用的排序方式。 */
export type AppSort = "time" | "name";

/**
 * 按指定顺序排序应用列表，返回新数组，不改动入参。
 *
 * - `time`：最近启动的在前（与存储层默认顺序一致）；
 * - `name`：按 MIDlet 名称的本地化顺序（中文按拼音），忽略大小写。
 *
 * 主键相等时用名称、uid 与 midletIndex 兜底，保证同一份数据每次排序结果一致。
 */
export function sortApps(apps: readonly AppRecord[], sort: AppSort): AppRecord[] {
  const byName = (a: AppRecord, b: AppRecord): number =>
    a.midletName.localeCompare(b.midletName, "zh-CN", { sensitivity: "base" }) ||
    a.uid.localeCompare(b.uid) ||
    a.midletIndex - b.midletIndex;
  const compare =
    sort === "name"
      ? byName
      : (a: AppRecord, b: AppRecord): number =>
          b.lastLaunched - a.lastLaunched || byName(a, b);
  return [...apps].sort(compare);
}
