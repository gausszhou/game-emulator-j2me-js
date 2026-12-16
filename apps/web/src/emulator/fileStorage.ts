import type { FileStorage } from "@gausszhou/j2me";

/** localStorage 里的 JSR-75 虚拟盘键前缀。 */
const FS_PREFIX = "j2me:fs:";

/**
 * 浏览器端的虚拟盘持久化：一个命名空间一份 JSON 快照。
 *
 * 快照写入失败（隐私模式/配额满）时静默退化为内存虚拟盘，不打断 MIDlet。
 */
export const localStorageFileStorage: FileStorage = {
  load(name) {
    try {
      const raw = localStorage.getItem(FS_PREFIX + name);
      return raw === null ? undefined : (JSON.parse(raw) as ReturnType<FileStorage["load"]>);
    } catch {
      return undefined;
    }
  },
  save(name, snapshot) {
    try {
      localStorage.setItem(FS_PREFIX + name, JSON.stringify(snapshot));
    } catch {
      // 配额不足或隐私模式：本次会话仍保留内存虚拟盘
    }
  },
  remove(name) {
    try {
      localStorage.removeItem(FS_PREFIX + name);
    } catch {
      // ignore
    }
  },
};
