/**
 * 测试用的最小 class 文件生成器。
 *
 * 生成：`class <name> extends java/lang/Object { public static void run()V { <code> } }`
 * 常量池手工排列，便于断言解析结果。
 */
export interface BuildClassOptions {
  readonly name?: string;
  readonly major?: number;
  readonly minor?: number;
  readonly code?: readonly number[];
  readonly withStackMap?: boolean;
}

class Writer {
  private readonly buffer: number[] = [];

  u1(value: number): void {
    this.buffer.push(value & 0xff);
  }

  // class 文件统一大端序
  u2(value: number): void {
    this.u1(value >>> 8);
    this.u1(value);
  }

  u4(value: number): void {
    this.u1(value >>> 24);
    this.u1(value >>> 16);
    this.u1(value >>> 8);
    this.u1(value);
  }

  raw(bytes: Uint8Array): void {
    for (const byte of bytes) this.u1(byte);
  }

  get length(): number {
    return this.buffer.length;
  }

  finish(): Uint8Array {
    return Uint8Array.from(this.buffer);
  }
}

export function buildClass(options: BuildClassOptions = {}): Uint8Array {
  const name = options.name ?? "TestClass";
  const major = options.major ?? 48;
  const minor = options.minor ?? 0;
  const code = options.code ?? [0xb1]; // return
  const withStackMap = options.withStackMap ?? false;

  // 常量池：Utf8 / Class / Utf8 / Class / Utf8(run) / Utf8(()V) / Utf8(Code) [/ Utf8(StackMap)]
  const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);

  const writer = new Writer();
  writer.u4(0xcafebabe);
  writer.u2(minor);
  writer.u2(major);

  const constantCount = withStackMap ? 9 : 8;
  writer.u2(constantCount);

  const writeUtf8 = (text: string): void => {
    const bytes = utf8(text);
    writer.u1(1);
    writer.u2(bytes.length);
    writer.raw(bytes);
  };

  writeUtf8(name); // #1
  writer.u1(7); // Class
  writer.u2(1); // #2
  writeUtf8("java/lang/Object"); // #3
  writer.u1(7); // Class
  writer.u2(3); // #4
  writeUtf8("run"); // #5
  writeUtf8("()V"); // #6
  writeUtf8("Code"); // #7
  if (withStackMap) writeUtf8("StackMap"); // #8

  writer.u2(0x0021); // public super
  writer.u2(2); // this_class
  writer.u2(4); // super_class
  writer.u2(0); // interfaces
  writer.u2(0); // fields
  writer.u2(1); // methods

  // method: public static void run()
  writer.u2(0x0009);
  writer.u2(5);
  writer.u2(6);
  writer.u2(1); // one attribute: Code
  writer.u2(7);

  const codeWriter = new Writer();
  codeWriter.u2(1); // max_stack
  codeWriter.u2(0); // max_locals
  codeWriter.u4(code.length);
  for (const byte of code) codeWriter.u1(byte);
  codeWriter.u2(0); // exception table
  codeWriter.u2(withStackMap ? 1 : 0);
  if (withStackMap) {
    codeWriter.u2(8); // StackMap
    codeWriter.u4(0); // 空属性，只为标记存在
  }

  const codeAttribute = codeWriter.finish();
  writer.u4(codeAttribute.length);
  writer.raw(codeAttribute);

  writer.u2(0); // class attributes
  return writer.finish();
}
