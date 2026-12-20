/**
 * 解码 class 文件里的 modified UTF-8。
 *
 * 与标准 UTF-8 的差别：
 * - `U+0000` 编码成 `0xC0 0x80`（不是单字节 0）；
 * - 增补平面字符按 UTF-16 代理对拆成两个三字节序列（不是四字节 UTF-8）。
 *
 * 旧版 `javac` 产出的字符串常量也会包含这两种形式。这里同时容忍标准 UTF-8
 * 的四字节序列，坏字节按替换字符处理，避免单个字符串导致整个类加载失败。
 */
export function decodeModifiedUtf8(bytes: Uint8Array): string {
  let result = "";
  let i = 0;

  while (i < bytes.length) {
    const first = bytes[i]!;

    if ((first & 0x80) === 0) {
      result += String.fromCharCode(first);
      i += 1;
      continue;
    }

    if ((first & 0xe0) === 0xc0) {
      const second = bytes[i + 1];
      if (second !== undefined && (second & 0xc0) === 0x80) {
        result += String.fromCharCode(((first & 0x1f) << 6) | (second & 0x3f));
        i += 2;
        continue;
      }
      result += "\ufffd";
      i += 1;
      continue;
    }

    if ((first & 0xf0) === 0xe0) {
      const second = bytes[i + 1];
      const third = bytes[i + 2];
      if (
        second !== undefined &&
        third !== undefined &&
        (second & 0xc0) === 0x80 &&
        (third & 0xc0) === 0x80
      ) {
        result += String.fromCharCode(
          ((first & 0x0f) << 12) | ((second & 0x3f) << 6) | (third & 0x3f),
        );
        i += 3;
        continue;
      }
      result += "\ufffd";
      i += 1;
      continue;
    }

    if ((first & 0xf8) === 0xf0) {
      const second = bytes[i + 1];
      const third = bytes[i + 2];
      const fourth = bytes[i + 3];
      if (
        second !== undefined &&
        third !== undefined &&
        fourth !== undefined &&
        (second & 0xc0) === 0x80 &&
        (third & 0xc0) === 0x80 &&
        (fourth & 0xc0) === 0x80
      ) {
        const codePoint =
          ((first & 0x07) << 18) |
          ((second & 0x3f) << 12) |
          ((third & 0x3f) << 6) |
          (fourth & 0x3f);
        result += String.fromCodePoint(codePoint);
        i += 4;
        continue;
      }
      result += "\ufffd";
      i += 1;
      continue;
    }

    result += "\ufffd";
    i += 1;
  }

  return result;
}
