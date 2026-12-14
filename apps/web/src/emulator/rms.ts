import type { RmsStorage } from "@gausszhou/j2me-midp";

/** localStorage 里的 RMS 键前缀，避免和其他站点数据冲突。 */
const RMS_PREFIX = "j2me:rms:";

/** 浏览器端存档：名字 → 可 JSON 序列化的 RecordStore。 */
export const localStorageRms: RmsStorage = {
  load(name) {
    try {
      const raw = localStorage.getItem(RMS_PREFIX + name);
      return raw === null ? undefined : (JSON.parse(raw) as never);
    } catch {
      return undefined;
    }
  },
  save(name, store) {
    try {
      localStorage.setItem(RMS_PREFIX + name, JSON.stringify(store));
    } catch {
      // 隐私模式或配额满：退化为内存存档
    }
  },
  remove(name) {
    try {
      localStorage.removeItem(RMS_PREFIX + name);
    } catch {
      // ignore
    }
  },
  list() {
    try {
      return Object.keys(localStorage)
        .filter((key) => key.startsWith(RMS_PREFIX))
        .map((key) => key.slice(RMS_PREFIX.length));
    } catch {
      return [];
    }
  },
};
