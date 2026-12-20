import { BinaryReader } from "./util/BinaryReader.ts";
import { decodeModifiedUtf8 } from "./util/ModifiedUtf8.ts";

/** class 文件结构错误。 */
export class ClassFormatError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ClassFormatError";
  }
}

/** 类版本不在支持范围内。 */
export class UnsupportedClassVersionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UnsupportedClassVersionError";
  }
}

const MIN_MAJOR = 45;
const MAX_MAJOR = 52;

export interface ConstantEntry {
  readonly tag: number;
  readonly utf8?: string;
  readonly nameIndex?: number;
  readonly stringIndex?: number;
  readonly classIndex?: number;
  readonly nameAndTypeIndex?: number;
  readonly value?: number;
  /** tag 5（Long）/ tag 6（Double）的高 32 位与低 32 位。 */
  readonly high?: number;
  readonly low?: number;
}

export class ConstantPool {
  readonly entries: ReadonlyArray<ConstantEntry | null>;

  constructor(entries: ReadonlyArray<ConstantEntry | null>) {
    this.entries = entries;
  }

  entry(index: number): ConstantEntry {
    const entry = this.entries[index];
    if (!entry) {
      throw new ClassFormatError(`常量池索引无效：${index}`);
    }
    return entry;
  }

  utf8(index: number): string {
    const entry = this.entry(index);
    if (entry.tag !== 1 || entry.utf8 === undefined) {
      throw new ClassFormatError(`常量池 ${index} 不是 Utf8`);
    }
    return entry.utf8;
  }

  className(index: number): string {
    const entry = this.entry(index);
    if (entry.tag !== 7 || entry.nameIndex === undefined) {
      throw new ClassFormatError(`常量池 ${index} 不是 Class`);
    }
    return this.utf8(entry.nameIndex);
  }

  classNameIfAny(index: number): string | null {
    return index === 0 ? null : this.className(index);
  }

  allClassNames(): string[] {
    const names: string[] = [];
    for (let i = 1; i < this.entries.length; i += 1) {
      const entry = this.entries[i];
      if (entry?.tag === 7) {
        names.push(this.className(i));
      }
    }
    return names;
  }

  allStrings(): string[] {
    const strings: string[] = [];
    for (let i = 1; i < this.entries.length; i += 1) {
      const entry = this.entries[i];
      if (entry?.tag === 8 && entry.stringIndex !== undefined) {
        strings.push(this.utf8(entry.stringIndex));
      }
    }
    return strings;
  }
}

export interface ExceptionHandler {
  readonly startPc: number;
  readonly endPc: number;
  readonly handlerPc: number;
  readonly catchType: number;
}

export interface CodeInfo {
  readonly maxStack: number;
  readonly maxLocals: number;
  readonly code: Uint8Array;
  readonly exceptionTable: readonly ExceptionHandler[];
  readonly attributes: readonly string[];
  readonly hasStackMap: boolean;
  readonly hasSubroutines: boolean;
}

export interface FieldInfo {
  readonly access: number;
  readonly name: string;
  readonly descriptor: string;
  readonly attributes: readonly string[];
}

export interface MethodInfo extends FieldInfo {
  readonly code: CodeInfo | null;
}

/** `ClassFile.parse` 的解析结果，供构造函数回填。 */
export interface ClassFileData {
  readonly minor: number;
  readonly major: number;
  readonly accessFlags: number;
  readonly superName: string | null;
  readonly interfaces: readonly string[];
  readonly fields: readonly FieldInfo[];
  readonly methods: readonly MethodInfo[];
  readonly attributes: readonly string[];
  readonly constantPool: ConstantPool;
}

/**
 * 一个 class 文件：名字 + 原始字节 + 按需解析出来的结构。
 *
 * M0 时它只是字节载体；M1.2 起 `ClassFile.parse` 会填充常量池、方法、`Code` 与
 * `StackMap` 存在性。类型校验不在这里做（ADR-0004），只做结构校验。
 */
export class ClassFile {
  readonly name: string;
  readonly bytes: Uint8Array;
  readonly minor: number;
  readonly major: number;
  readonly accessFlags: number;
  readonly superName: string | null;
  readonly interfaces: readonly string[];
  readonly fields: readonly FieldInfo[];
  readonly methods: readonly MethodInfo[];
  readonly attributes: readonly string[];
  readonly constantPool: ConstantPool;

  constructor(name: string, bytes: Uint8Array, data?: ClassFileData) {
    this.name = name;
    this.bytes = bytes;
    this.minor = data?.minor ?? 0;
    this.major = data?.major ?? 0;
    this.accessFlags = data?.accessFlags ?? 0;
    this.superName = data?.superName ?? null;
    this.interfaces = data?.interfaces ?? [];
    this.fields = data?.fields ?? [];
    this.methods = data?.methods ?? [];
    this.attributes = data?.attributes ?? [];
    this.constantPool = data?.constantPool ?? EMPTY_POOL;
  }

  static parse(bytes: Uint8Array): ClassFile {
    const data = parseClassBytes(bytes);
    const name = data.constantPool.className(data.thisClassIndex);
    return new ClassFile(name, bytes, data);
  }

  get size(): number {
    return this.bytes.byteLength;
  }

  /** 常量池里引用的所有类名（JVM 内部名），供依赖分析/调试用。 */
  get referencedClasses(): string[] {
    return this.constantPool.allClassNames();
  }

  /** 常量池里的字符串常量。 */
  get constantStrings(): string[] {
    return this.constantPool.allStrings();
  }
}

const EMPTY_POOL = new ConstantPool([]);

interface ParsedClassData extends ClassFileData {
  readonly thisClassIndex: number;
}

/** 操作码长度表：-1 表示非法/未支持，0 表示需要特殊处理（switch / wide）。 */
const OPCODE_LENGTH = (() => {
  const table = new Int8Array(256).fill(-1);

  const fill = (from: number, to: number, length: number): void => {
    table.fill(length, from, to + 1);
  };

  fill(0x00, 0x0f, 1);
  table[0x10] = 2;
  table[0x11] = 3;
  table[0x12] = 2;
  table[0x13] = 3;
  table[0x14] = 3;
  fill(0x15, 0x19, 2);
  fill(0x1a, 0x35, 1);
  fill(0x36, 0x3a, 2);
  fill(0x3b, 0x83, 1);
  table[0x84] = 3;
  fill(0x85, 0x98, 1);
  fill(0x99, 0xa8, 3);
  table[0xa9] = 2;
  table[0xaa] = 0;
  table[0xab] = 0;
  fill(0xac, 0xb1, 1);
  fill(0xb2, 0xb8, 3);
  table[0xb9] = 5;
  table[0xba] = 5;
  table[0xbb] = 3;
  table[0xbc] = 2;
  table[0xbd] = 3;
  fill(0xbe, 0xbf, 1);
  table[0xc0] = 3;
  table[0xc1] = 3;
  fill(0xc2, 0xc3, 1);
  table[0xc4] = 0;
  table[0xc5] = 4;
  table[0xc6] = 3;
  table[0xc7] = 3;
  table[0xc8] = 5;
  table[0xc9] = 5;

  return table;
})();

interface ScanResult {
  readonly boundaries: Set<number>;
  readonly hasSubroutines: boolean;
}

/** 走一遍字节码：记录指令边界、检测 jsr/ret，并校验分支目标。 */
function scanCode(code: Uint8Array): ScanResult {
  const view = new DataView(code.buffer, code.byteOffset, code.byteLength);
  const boundaries = new Set<number>();
  const jumps: Array<{ target: number; pc: number }> = [];
  let hasSubroutines = false;
  let pc = 0;

  const addTarget = (pcValue: number, target: number): void => {
    jumps.push({ target, pc: pcValue });
  };

  while (pc < code.length) {
    boundaries.add(pc);
    const opcode = code[pc];

    if (opcode === 0xaa || opcode === 0xab) {
      const padding = (4 - ((pc + 1) % 4)) % 4;
      const base = pc + 1 + padding;
      if (base + 12 > code.length && opcode === 0xaa) {
        throw new ClassFormatError(`tableswitch 越界：pc=${pc}`);
      }

      if (opcode === 0xaa) {
        const low = view.getInt32(base + 4);
        const high = view.getInt32(base + 8);
        const count = high - low + 1;
        if (count < 0 || base + 12 + count * 4 > code.length) {
          throw new ClassFormatError(`tableswitch 长度非法：pc=${pc}`);
        }
        addTarget(pc, pc + view.getInt32(base));
        for (let i = 0; i < count; i += 1) {
          addTarget(pc, pc + view.getInt32(base + 12 + i * 4));
        }
        pc = base + 12 + count * 4;
      } else {
        const pairs = view.getInt32(base + 4);
        if (pairs < 0 || base + 8 + pairs * 8 > code.length) {
          throw new ClassFormatError(`lookupswitch 长度非法：pc=${pc}`);
        }
        addTarget(pc, pc + view.getInt32(base));
        for (let i = 0; i < pairs; i += 1) {
          addTarget(pc, pc + view.getInt32(base + 12 + i * 8));
        }
        pc = base + 8 + pairs * 8;
      }
      continue;
    }

    if (opcode === 0xc4) {
      const sub = code[pc + 1];
      if (sub === undefined) throw new ClassFormatError("wide 指令截断");
      if (sub === 0xa9) hasSubroutines = true;
      const length = sub === 0x84 ? 6 : 4;
      if (pc + length > code.length) {
        throw new ClassFormatError(`wide 指令截断：pc=${pc}`);
      }
      pc += length;
      continue;
    }

    const length = OPCODE_LENGTH[opcode];
    if (length < 0) {
      throw new ClassFormatError(`未知操作码 0x${opcode.toString(16)}：pc=${pc}`);
    }
    if (pc + length > code.length) {
      throw new ClassFormatError(`指令截断：pc=${pc}`);
    }

    if (opcode === 0xa8) hasSubroutines = true; // jsr
    if (opcode === 0xa9) hasSubroutines = true; // ret
    if (opcode === 0xc9) hasSubroutines = true; // jsr_w

    if (opcode >= 0x99 && opcode <= 0xa8) {
      addTarget(pc, pc + view.getInt16(pc + 1));
    } else if (opcode === 0xc6 || opcode === 0xc7) {
      addTarget(pc, pc + view.getInt16(pc + 1));
    } else if (opcode === 0xc8 || opcode === 0xc9) {
      addTarget(pc, pc + view.getInt32(pc + 1));
    }

    pc += length;
  }

  if (pc !== code.length) {
    throw new ClassFormatError("字节码长度与指令边界不一致");
  }

  for (const { target } of jumps) {
    if (target < 0 || target >= code.length || !boundaries.has(target)) {
      throw new ClassFormatError(`分支目标不是指令边界：${target}`);
    }
  }

  return { boundaries, hasSubroutines };
}

function readAttributes(
  reader: BinaryReader,
  pool: ConstantPool,
): string[] {
  const names: string[] = [];
  const count = reader.u2();
  for (let i = 0; i < count; i += 1) {
    const nameIndex = reader.u2();
    const length = reader.u4();
    names.push(pool.utf8(nameIndex));
    reader.skip(length);
  }
  return names;
}

function readCodeAttribute(
  payload: Uint8Array,
  pool: ConstantPool,
): CodeInfo {
  const reader = new BinaryReader(payload);
  const maxStack = reader.u2();
  const maxLocals = reader.u2();
  const codeLength = reader.u4();
  const code = reader.bytesOf(codeLength).slice();

  const scan = scanCode(code);

  const exceptionCount = reader.u2();
  const exceptionTable: ExceptionHandler[] = [];
  for (let i = 0; i < exceptionCount; i += 1) {
    const startPc = reader.u2();
    const endPc = reader.u2();
    const handlerPc = reader.u2();
    const catchType = reader.u2();

    if (startPc >= endPc || endPc > code.length) {
      throw new ClassFormatError("异常表范围非法");
    }
    if (!scan.boundaries.has(handlerPc)) {
      throw new ClassFormatError("异常处理器不是指令边界");
    }

    exceptionTable.push({ startPc, endPc, handlerPc, catchType });
  }

  const attributes = readAttributes(reader, pool);
  const hasStackMap = attributes.some(
    (name) => name === "StackMap" || name === "StackMapTable",
  );

  return {
    maxStack,
    maxLocals,
    code,
    exceptionTable,
    attributes,
    hasStackMap,
    hasSubroutines: scan.hasSubroutines,
  };
}

function readMembers(
  reader: BinaryReader,
  pool: ConstantPool,
): Array<FieldInfo & { code: CodeInfo | null }> {
  const count = reader.u2();
  const members: Array<FieldInfo & { code: CodeInfo | null }> = [];

  for (let i = 0; i < count; i += 1) {
    const access = reader.u2();
    const name = pool.utf8(reader.u2());
    const descriptor = pool.utf8(reader.u2());
    const attributeCount = reader.u2();
    const attributes: string[] = [];
    let code: CodeInfo | null = null;

    for (let j = 0; j < attributeCount; j += 1) {
      const attributeName = pool.utf8(reader.u2());
      const length = reader.u4();
      const payload = reader.bytesOf(length);
      attributes.push(attributeName);

      if (attributeName === "Code") {
        code = readCodeAttribute(payload, pool);
      }
    }

    members.push({ access, name, descriptor, attributes, code });
  }

  return members;
}

function parseClassBytes(bytes: Uint8Array): ParsedClassData {
  const reader = new BinaryReader(bytes);

  if (reader.u4() !== 0xcafebabe) {
    throw new ClassFormatError("不是 class 文件（magic 错误）");
  }

  const minor = reader.u2();
  const major = reader.u2();
  if (major < MIN_MAJOR || major > MAX_MAJOR) {
    throw new UnsupportedClassVersionError(
      `不支持的类版本 ${major}.${minor}（支持 ${MIN_MAJOR}–${MAX_MAJOR}）`,
    );
  }

  const entryCount = reader.u2();
  const entries: Array<ConstantEntry | null> = new Array(entryCount).fill(null);
  for (let i = 1; i < entryCount; i += 1) {
    const tag = reader.u1();
    switch (tag) {
      case 1: {
        const length = reader.u2();
        entries[i] = {
          tag,
          utf8: decodeModifiedUtf8(reader.bytesOf(length)),
        };
        break;
      }
      case 3: {
        entries[i] = { tag, value: reader.u4() };
        break;
      }
      case 4: {
        entries[i] = { tag, value: reader.u4() };
        break;
      }
      case 5: {
        const high = reader.u4();
        const low = reader.u4();
        entries[i] = { tag, high, low };
        i += 1; // Long 占两个槽位
        break;
      }
      case 6: {
        const high = reader.u4();
        const low = reader.u4();
        entries[i] = { tag, high, low };
        i += 1; // Double 占两个槽位
        break;
      }
      case 7: {
        entries[i] = { tag, nameIndex: reader.u2() };
        break;
      }
      case 8: {
        entries[i] = { tag, stringIndex: reader.u2() };
        break;
      }
      case 9:
      case 10:
      case 11: {
        const classIndex = reader.u2();
        const nameAndTypeIndex = reader.u2();
        entries[i] = { tag, classIndex, nameAndTypeIndex };
        break;
      }
      case 12: {
        const nameIndex = reader.u2();
        const descriptorIndex = reader.u2();
        entries[i] = { tag, nameIndex, nameAndTypeIndex: descriptorIndex };
        break;
      }
      default:
        throw new ClassFormatError(`未支持的常量池 tag：${tag}`);
    }
  }

  const pool = new ConstantPool(entries);

  const accessFlags = reader.u2();
  const thisClassIndex = reader.u2();
  const superClassIndex = reader.u2();

  const interfaceCount = reader.u2();
  const interfaces: string[] = [];
  for (let i = 0; i < interfaceCount; i += 1) {
    interfaces.push(pool.className(reader.u2()));
  }

  const fieldCount = reader.u2();
  const fields: FieldInfo[] = [];
  for (let i = 0; i < fieldCount; i += 1) {
    const access = reader.u2();
    const name = pool.utf8(reader.u2());
    const descriptor = pool.utf8(reader.u2());
    const attributes = readAttributes(reader, pool);
    fields.push({ access, name, descriptor, attributes });
  }

  const methods = readMembers(reader, pool).map((member) => ({
    access: member.access,
    name: member.name,
    descriptor: member.descriptor,
    attributes: member.attributes,
    code: member.code,
  }));

  const attributes = readAttributes(reader, pool);

  return {
    minor,
    major,
    accessFlags,
    superName: pool.classNameIfAny(superClassIndex),
    interfaces,
    fields,
    methods,
    attributes,
    constantPool: pool,
    thisClassIndex,
  };
}
