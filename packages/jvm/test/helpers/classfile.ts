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
// 多方法 class：给解释器测试用（可带字段、外部类引用与方法调用）
// ---------------------------------------------------------------------------

type CpEntry =
  | { tag: 0 }
  | { tag: 1; text: string }
  | { tag: 3; value: number }
  | { tag: 4; value: number }
  | { tag: 5; high: number; low: number }
  | { tag: 6; high: number; low: number }
  | { tag: 7; nameIndex: number }
  | { tag: 8; stringIndex: number }
  | { tag: 9; classIndex: number; nameAndTypeIndex: number }
  | { tag: 10; classIndex: number; nameAndTypeIndex: number }
  | { tag: 12; nameIndex: number; descriptorIndex: number };

/** class 文件的 modified UTF-8：NUL 用 `C0 80`，代理对拆成两个三字节序列。 */
function encodeModifiedUtf8(text: string): Uint8Array {
  const bytes: number[] = [];
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code >= 0x0001 && code <= 0x007f) {
      bytes.push(code);
    } else if (code <= 0x07ff) {
      bytes.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else {
      bytes.push(
        0xe0 | (code >> 12),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return Uint8Array.from(bytes);
}

export interface BuiltFieldSpec {
  readonly name: string;
  readonly descriptor: string;
  readonly access?: number;
}

export interface BuiltMethodContext {
  readonly thisClass: number;
  classIndex(className: string): number;
  methodRef(name: string, descriptor: string): number;
  methodRefTo(className: string, name: string, descriptor: string): number;
  fieldRef(name: string, descriptor: string): number;
  fieldRefTo(className: string, name: string, descriptor: string): number;
  stringConstant(text: string): number;
  intConstant(value: number): number;
  longConstant(high: number, low: number): number;
  floatConstant(value: number): number;
  doubleConstant(high: number, low: number): number;
}

export interface BuiltMethodSpec {
  readonly name: string;
  readonly descriptor: string;
  readonly code: (context: BuiltMethodContext) => readonly number[];
  readonly access?: number;
  readonly maxStack?: number;
  readonly maxLocals?: number;
  readonly withStackMap?: boolean;
  readonly exceptions?: readonly {
    readonly startPc: number;
    readonly endPc: number;
    readonly handlerPc: number;
    /** 缺省表示 catch (Throwable)，即 catch_type = 0 */
    readonly catchType?: string;
  }[];
}

export interface BuildClassWithMethodsOptions {
  readonly name?: string;
  readonly superClass?: string;
  readonly major?: number;
  readonly minor?: number;
  readonly fields?: readonly BuiltFieldSpec[];
  readonly methods: readonly BuiltMethodSpec[];
  readonly methodRefs?: readonly {
    readonly className?: string;
    readonly name: string;
    readonly descriptor: string;
  }[];
  readonly fieldRefs?: readonly {
    readonly className?: string;
    readonly name: string;
    readonly descriptor: string;
  }[];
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

  const classIndices = new Map<string, number>();
  const classIndex = (name: string): number => {
    const existing = classIndices.get(name);
    if (existing) return existing;
    const nameIndex = addUtf8(name);
    entries.push({ tag: 7, nameIndex });
    const index = entries.length;
    classIndices.set(name, index);
    return index;
  };

  const thisClass = classIndex(className);
  const superClass = classIndex(options.superClass ?? "java/lang/Object");
  const codeUtf8 = addUtf8("Code");

  const stringConstant = (text: string): number => {
    const stringIndex = addUtf8(text);
    entries.push({ tag: 8, stringIndex });
    return entries.length;
  };

  const intConstant = (value: number): number => {
    entries.push({ tag: 3, value: value | 0 });
    return entries.length;
  };

  const longConstant = (high: number, low: number): number => {
    entries.push({ tag: 5, high: high | 0, low: low | 0 });
    entries.push({ tag: 0 }); // long 占两个常量池槽位
    return entries.length - 1;
  };

  const floatConstant = (value: number): number => {
    const buffer = new DataView(new ArrayBuffer(4));
    buffer.setFloat32(0, value);
    entries.push({ tag: 4, value: buffer.getUint32(0) });
    return entries.length;
  };

  const doubleConstant = (high: number, low: number): number => {
    entries.push({ tag: 6, high: high | 0, low: low | 0 });
    entries.push({ tag: 0 }); // double 占两个常量池槽位
    return entries.length - 1;
  };

  const nameAndTypeIndex = (name: string, descriptor: string): number => {
    const nameIndex = addUtf8(name);
    const descriptorIndex = addUtf8(descriptor);
    entries.push({ tag: 12, nameIndex, descriptorIndex });
    return entries.length;
  };

  const methodRefs = new Map<string, number>();
  const fieldRefs = new Map<string, number>();

  const ensureMethodRef = (
    owner: string,
    name: string,
    descriptor: string,
  ): number => {
    const key = `${owner}.${name}${descriptor}`;
    const existing = methodRefs.get(key);
    if (existing) return existing;
    const nameAndType = nameAndTypeIndex(name, descriptor);
    entries.push({
      tag: 10,
      classIndex: classIndex(owner),
      nameAndTypeIndex: nameAndType,
    });
    const index = entries.length;
    methodRefs.set(key, index);
    return index;
  };

  const ensureFieldRef = (
    owner: string,
    name: string,
    descriptor: string,
  ): number => {
    const key = `${owner}.${name}${descriptor}`;
    const existing = fieldRefs.get(key);
    if (existing) return existing;
    const nameAndType = nameAndTypeIndex(name, descriptor);
    entries.push({
      tag: 9,
      classIndex: classIndex(owner),
      nameAndTypeIndex: nameAndType,
    });
    const index = entries.length;
    fieldRefs.set(key, index);
    return index;
  };

  for (const reference of options.methodRefs ?? []) {
    ensureMethodRef(
      reference.className ?? className,
      reference.name,
      reference.descriptor,
    );
  }
  for (const reference of options.fieldRefs ?? []) {
    ensureFieldRef(
      reference.className ?? className,
      reference.name,
      reference.descriptor,
    );
  }

  const context: BuiltMethodContext = {
    thisClass,
    classIndex,
    methodRef: (name, descriptor) => ensureMethodRef(className, name, descriptor),
    methodRefTo: (owner, name, descriptor) =>
      ensureMethodRef(owner, name, descriptor),
    fieldRef: (name, descriptor) => ensureFieldRef(className, name, descriptor),
    fieldRefTo: (owner, name, descriptor) =>
      ensureFieldRef(owner, name, descriptor),
    stringConstant,
    intConstant,
    longConstant,
    floatConstant,
    doubleConstant,
  };

  // 先把所有方法体生成出来（它们可能新增常量池条目），再序列化。
  const codes = options.methods.map((method) => method.code(context));
  const exceptionTables = options.methods.map((method) =>
    (method.exceptions ?? []).map((handler) => ({
      ...handler,
      catchTypeIndex: handler.catchType ? classIndex(handler.catchType) : 0,
    })),
  );
  const stackMapUtf8 = options.methods.some((method) => method.withStackMap)
    ? addUtf8("StackMap")
    : 0;

  const methodNameIndices = options.methods.map((method) => addUtf8(method.name));
  const methodDescriptorIndices = options.methods.map((method) =>
    addUtf8(method.descriptor),
  );

  const fields = options.fields ?? [];
  const fieldNameIndices = fields.map((field) => addUtf8(field.name));
  const fieldDescriptorIndices = fields.map((field) => addUtf8(field.descriptor));

  const writer = new Writer();
  writer.u4(0xcafebabe);
  writer.u2(minor);
  writer.u2(major);
  writer.u2(entries.length + 1);

  for (const entry of entries) {
    switch (entry.tag) {
      case 1: {
        const bytes = encodeModifiedUtf8(entry.text);
        writer.u1(1);
        writer.u2(bytes.length);
        writer.raw(bytes);
        break;
      }
      case 7:
        writer.u1(7);
        writer.u2(entry.nameIndex);
        break;
      case 3:
        writer.u1(3);
        writer.u4(entry.value >>> 0);
        break;
      case 4:
        writer.u1(4);
        writer.u4(entry.value >>> 0);
        break;
      case 6:
        writer.u1(6);
        writer.u4(entry.high >>> 0);
        writer.u4(entry.low >>> 0);
        break;
      case 5:
        writer.u1(5);
        writer.u4(entry.high >>> 0);
        writer.u4(entry.low >>> 0);
        break;
      case 0:
        break;
      case 8:
        writer.u1(8);
        writer.u2(entry.stringIndex);
        break;
      case 9:
        writer.u1(9);
        writer.u2(entry.classIndex);
        writer.u2(entry.nameAndTypeIndex);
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

  writer.u2(fields.length);
  fields.forEach((field, index) => {
    writer.u2(field.access ?? 0x0001);
    writer.u2(fieldNameIndices[index]);
    writer.u2(fieldDescriptorIndices[index]);
    writer.u2(0); // attributes
  });

  writer.u2(options.methods.length);
  options.methods.forEach((method, index) => {
    writer.u2(method.access ?? 0x0009);
    writer.u2(methodNameIndices[index]);
    writer.u2(methodDescriptorIndices[index]);
    writer.u2(1); // Code

    const code = codes[index];
    const codeWriter = new Writer();
    codeWriter.u2(method.maxStack ?? 8);
    codeWriter.u2(method.maxLocals ?? 8);
    codeWriter.u4(code.length);
    for (const byte of code) codeWriter.u1(byte);
    const handlers = exceptionTables[index] ?? [];
    codeWriter.u2(handlers.length);
    for (const handler of handlers) {
      codeWriter.u2(handler.startPc);
      codeWriter.u2(handler.endPc);
      codeWriter.u2(handler.handlerPc);
      codeWriter.u2(handler.catchTypeIndex);
    }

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

  const methodRefIndex = (name: string, descriptor: string): number => {
    const index = methodRefs.get(`${className}.${name}${descriptor}`);
    if (!index) {
      throw new Error(`测试 class 没有方法引用：${name}${descriptor}`);
    }
    return index;
  };

  return { bytes: writer.finish(), methodRefIndex };
}
