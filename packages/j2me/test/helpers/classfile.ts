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

// ---------------------------------------------------------------------------
// 多方法 class：给解释器测试用（方法体由回调生成，可引用同类的静态方法）
// ---------------------------------------------------------------------------

type CpEntry =
  | { tag: 1; text: string }
  | { tag: 7; nameIndex: number }
  | { tag: 10; classIndex: number; nameAndTypeIndex: number }
  | { tag: 12; nameIndex: number; descriptorIndex: number };

export interface BuiltMethodSpec {
  readonly name: string;
  readonly descriptor: string;
  readonly code: (context: {
    methodRef: (name: string, descriptor: string) => number;
  }) => readonly number[];
  readonly access?: number;
  readonly maxStack?: number;
  readonly maxLocals?: number;
  readonly withStackMap?: boolean;
}

export interface BuildClassWithMethodsOptions {
  readonly name?: string;
  readonly major?: number;
  readonly minor?: number;
  readonly methods: readonly BuiltMethodSpec[];
  readonly methodRefs?: readonly { name: string; descriptor: string }[];
}

export interface BuiltClass {
  readonly bytes: Uint8Array;
  methodRefIndex(name: string, descriptor: string): number;
}

export function buildClassWithMethods(
  options: BuildClassWithMethodsOptions,
): BuiltClass {
  const className = options.name ?? "TestClass";
  const major = options.major ?? 48;
  const minor = options.minor ?? 0;

  const entries: CpEntry[] = [];

  const addUtf8 = (text: string): number => {
    entries.push({ tag: 1, text });
    return entries.length;
  };
  const addClass = (name: string): number => {
    const nameIndex = addUtf8(name);
    entries.push({ tag: 7, nameIndex });
    return entries.length;
  };
  const addNameAndType = (name: string, descriptor: string): number => {
    const nameIndex = addUtf8(name);
    const descriptorIndex = addUtf8(descriptor);
    entries.push({ tag: 12, nameIndex, descriptorIndex });
    return entries.length;
  };
  const addMethodRef = (
    classIndex: number,
    name: string,
    descriptor: string,
  ): number => {
    const nameAndTypeIndex = addNameAndType(name, descriptor);
    entries.push({ tag: 10, classIndex, nameAndTypeIndex });
    return entries.length;
  };

  const thisClass = addClass(className);
  const superClass = addClass("java/lang/Object");
  const codeUtf8 = addUtf8("Code");

  const methodRefs = new Map<string, number>();
  for (const reference of options.methodRefs ?? []) {
    methodRefs.set(
      `${reference.name}${reference.descriptor}`,
      addMethodRef(thisClass, reference.name, reference.descriptor),
    );
  }

  const methodNameIndices = options.methods.map((method) => addUtf8(method.name));
  const methodDescriptorIndices = options.methods.map((method) =>
    addUtf8(method.descriptor),
  );
  const stackMapUtf8 = options.methods.some((method) => method.withStackMap)
    ? addUtf8("StackMap")
    : 0;

  const methodRef = (name: string, descriptor: string): number => {
    const index = methodRefs.get(`${name}${descriptor}`);
    if (!index) {
      throw new Error(`测试 class 没有方法引用：${name}${descriptor}`);
    }
    return index;
  };

  const writer = new Writer();
  writer.u4(0xcafebabe);
  writer.u2(minor);
  writer.u2(major);
  writer.u2(entries.length + 1);

  for (const entry of entries) {
    switch (entry.tag) {
      case 1: {
        const bytes = new TextEncoder().encode(entry.text);
        writer.u1(1);
        writer.u2(bytes.length);
        writer.raw(bytes);
        break;
      }
      case 7:
        writer.u1(7);
        writer.u2(entry.nameIndex);
        break;
      case 10:
        writer.u1(10);
        writer.u2(entry.classIndex);
        writer.u2(entry.nameAndTypeIndex);
        break;
      case 12:
        writer.u1(12);
        writer.u2(entry.nameIndex);
        writer.u2(entry.descriptorIndex);
        break;
    }
  }

  writer.u2(0x0021);
  writer.u2(thisClass);
  writer.u2(superClass);
  writer.u2(0); // interfaces
  writer.u2(0); // fields
  writer.u2(options.methods.length);

  options.methods.forEach((method, index) => {
    writer.u2(method.access ?? 0x0009);
    writer.u2(methodNameIndices[index]);
    writer.u2(methodDescriptorIndices[index]);
    writer.u2(1); // Code

    const code = method.code({ methodRef });
    const codeWriter = new Writer();
    codeWriter.u2(method.maxStack ?? 8);
    codeWriter.u2(method.maxLocals ?? 8);
    codeWriter.u4(code.length);
    for (const byte of code) codeWriter.u1(byte);
    codeWriter.u2(0); // exception table
    codeWriter.u2(method.withStackMap ? 1 : 0);
    if (method.withStackMap) {
      codeWriter.u2(stackMapUtf8);
      codeWriter.u4(0);
    }

    const payload = codeWriter.finish();
    writer.u2(codeUtf8);
    writer.u4(payload.length);
    writer.raw(payload);
  });

  writer.u2(0); // class attributes
  return { bytes: writer.finish(), methodRefIndex: methodRef };
}
