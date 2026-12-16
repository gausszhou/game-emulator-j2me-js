import type { PimStorage } from "@gausszhou/j2me";

/** localStorage 里的 JSR-75 PIM 联系人库键前缀。 */
const PIM_PREFIX = "j2me:pim:";

/**
 * 浏览器端的 PIM 联系人持久化：一个命名空间一份 JSON 快照。
 *
 * 写入失败（隐私模式/配额满）时静默退化为内存存储，不打断 MIDlet。
 */
export const localStoragePimStorage: PimStorage = {
  load(name) {
    try {
      const raw = localStorage.getItem(PIM_PREFIX + name);
      return raw === null ? undefined : (JSON.parse(raw) as ReturnType<PimStorage["load"]>);
    } catch {
      return undefined;
    }
  },
  save(name, snapshot) {
    try {
      localStorage.setItem(PIM_PREFIX + name, JSON.stringify(snapshot));
    } catch {
      // 配额不足或隐私模式：本次会话仍保留内存数据
    }
  },
  remove(name) {
    try {
      localStorage.removeItem(PIM_PREFIX + name);
    } catch {
      // ignore
    }
  },
};
