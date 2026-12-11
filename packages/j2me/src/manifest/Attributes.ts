/**
 * JAR manifest / JAD 都是「键: 值」的文本格式（RFC 822 风格）：
 * - 行分隔为 CRLF / LF / CR；
 * - 以单个空格开头的行是上一行的续行（行首空格去掉后拼接）；
 * - 空行结束当前 section；套件级属性只取第一个 section；
 * - 键大小写不敏感。
 */
export class Attributes {
  private readonly values = new Map<string, string>();
  private readonly originalKeys = new Map<string, string>();

  constructor(entries: Iterable<readonly [string, string]> = []) {
    for (const [key, value] of entries) {
      this.set(key, value);
    }
  }

  static parse(text: string): Attributes {
    const attributes = new Attributes();
    let currentKey: string | null = null;
    let currentValue = "";
    let seenContent = false;

    const flush = (): void => {
      if (currentKey !== null) {
        attributes.set(currentKey, currentValue);
        currentKey = null;
        currentValue = "";
      }
    };

    for (const rawLine of text.split(/\r\n|\r|\n/)) {
      if (rawLine.length === 0) {
        // 空行：结束当前 section；套件属性只关心第一个 section。
        flush();
        if (seenContent) break;
        continue;
      }

      if (rawLine.startsWith(" ")) {
        if (currentKey === null) {
          continue; // 孤立的续行，忽略
        }
        currentValue += rawLine.slice(1);
        continue;
      }

      flush();
      const separator = rawLine.indexOf(":");
      if (separator <= 0) {
        continue;
      }
      currentKey = rawLine.slice(0, separator).trim();
      currentValue = rawLine.slice(separator + 1).replace(/^ /, "");
      seenContent = true;
    }

    flush();
    return attributes;
  }

  set(key: string, value: string): void {
    const normalized = key.toLowerCase();
    if (!this.originalKeys.has(normalized)) {
      this.originalKeys.set(normalized, key);
    }
    this.values.set(normalized, value);
  }

  get(key: string): string | undefined {
    return this.values.get(key.toLowerCase());
  }

  has(key: string): boolean {
    return this.values.has(key.toLowerCase());
  }

  get size(): number {
    return this.values.size;
  }

  /** 原始大小写的键列表。 */
  get keys(): string[] {
    return [...this.originalKeys.values()];
  }

  *entries(): IterableIterator<[string, string]> {
    for (const [normalized, value] of this.values) {
      yield [this.originalKeys.get(normalized) ?? normalized, value];
    }
  }
}
