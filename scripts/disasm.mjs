#!/usr/bin/env node
/**
 * 字节码反汇编工具。
 *
 *   node scripts/disasm.mjs <jar> <类名> [方法名[描述符]]
 *   node scripts/disasm.mjs .tmp/roms/彩虹城堡2-魔界双星篇.jar u run
 *   node scripts/disasm.mjs .tmp/roms/彩虹城堡2-魔界双星篇.jar u
 *
 * 为什么要有它：排查真实游戏的「按了没反应」时，手工对字节码数偏移极易出错
 * （分支偏移是相对**指令地址**而非下一条指令）。这里把常量池引用、
 * 分支目标、switch 表都解析出来，读起来才可靠。
 *
 * 只依赖仓库自己的 ClassFile / Jar / Suite，不引入第三方反汇编库。
 */
import { readFileSync } from "node:fs";
import { Jar, Suite } from "../packages/j2me/src/index.ts";

/** 操作码表：名字 + 总长度（含操作码本身）。 */
const OPS = (() => {
  const table = new Array(256).fill(null);
  const set = (from, to, name, length) => {
    for (let code = from; code <= to; code += 1) table[code] = { name: name(code), length };
  };
  table[0x00] = { name: "nop", length: 1 };
  table[0x01] = { name: "aconst_null", length: 1 };
  set(0x02, 0x08, (c) => `iconst_${["m1", "0", "1", "2", "3", "4", "5"][c - 0x02]}`, 1);
  set(0x09, 0x0a, (c) => `lconst_${c - 0x09}`, 1);
  set(0x0b, 0x0d, (c) => `fconst_${c - 0x0b}`, 1);
  set(0x0e, 0x0f, (c) => `dconst_${c - 0x0e}`, 1);
  table[0x10] = { name: "bipush", length: 2 };
  table[0x11] = { name: "sipush", length: 3 };
  table[0x12] = { name: "ldc", length: 2 };
  table[0x13] = { name: "ldc_w", length: 3 };
  table[0x14] = { name: "ldc2_w", length: 3 };
  const loads = ["iload", "lload", "fload", "dload", "aload"];
  loads.forEach((name, index) => {
    table[0x15 + index] = { name, length: 2 };
    set(0x1a + index * 4, 0x1a + index * 4 + 3, (c) => `${name}_${c - (0x1a + index * 4)}`, 1);
  });
  set(0x2e, 0x35, (c) => ["iaload", "laload", "faload", "daload", "aaload", "baload", "caload", "saload"][c - 0x2e], 1);
  const stores = ["istore", "lstore", "fstore", "dstore", "astore"];
  stores.forEach((name, index) => {
    table[0x36 + index] = { name, length: 2 };
    set(0x3b + index * 4, 0x3b + index * 4 + 3, (c) => `${name}_${c - (0x3b + index * 4)}`, 1);
  });
  set(0x4f, 0x56, (c) => ["iastore", "lastore", "fastore", "dastore", "aastore", "bastore", "castore", "sastore"][c - 0x4f], 1);
  set(0x57, 0x5f, (c) => ["pop", "pop2", "dup", "dup_x1", "dup_x2", "dup2", "dup2_x1", "dup2_x2", "swap"][c - 0x57], 1);
  const arithmetic = [
    "iadd", "ladd", "fadd", "dadd", "isub", "lsub", "fsub", "dsub",
    "imul", "lmul", "fmul", "dmul", "idiv", "ldiv", "fdiv", "ddiv",
    "irem", "lrem", "frem", "drem", "ineg", "lneg", "fneg", "dneg",
    "ishl", "lshl", "ishr", "lshr", "iushr", "lushr", "iand", "land",
    "ior", "lor", "ixor", "lxor",
  ];
  set(0x60, 0x83, (c) => arithmetic[c - 0x60], 1);
  table[0x84] = { name: "iinc", length: 3 };
  set(0x85, 0x93, (c) => ["i2l", "i2f", "i2d", "l2i", "l2f", "l2d", "f2i", "f2l", "f2d", "d2i", "d2l", "d2f", "i2b", "i2c", "i2s"][c - 0x85], 1);
  set(0x94, 0x98, (c) => ["lcmp", "fcmpl", "fcmpg", "dcmpl", "dcmpg"][c - 0x94], 1);
  set(0x99, 0xa6, (c) => ["ifeq", "ifne", "iflt", "ifge", "ifgt", "ifle", "if_icmpeq", "if_icmpne", "if_icmplt", "if_icmpge", "if_icmpgt", "if_icmple", "if_acmpeq", "if_acmpne"][c - 0x99], 3);
  table[0xa7] = { name: "goto", length: 3 };
  table[0xa8] = { name: "jsr", length: 3 };
  table[0xa9] = { name: "ret", length: 2 };
  table[0xaa] = { name: "tableswitch", length: 0 };
  table[0xab] = { name: "lookupswitch", length: 0 };
  set(0xac, 0xb1, (c) => ["ireturn", "lreturn", "freturn", "dreturn", "areturn", "return"][c - 0xac], 1);
  set(0xb2, 0xb5, (c) => ["getstatic", "putstatic", "getfield", "putfield"][c - 0xb2], 3);
  set(0xb6, 0xb8, (c) => ["invokevirtual", "invokespecial", "invokestatic"][c - 0xb6], 3);
  table[0xb9] = { name: "invokeinterface", length: 5 };
  table[0xba] = { name: "invokedynamic", length: 5 };
  table[0xbb] = { name: "new", length: 3 };
  table[0xbc] = { name: "newarray", length: 2 };
  table[0xbd] = { name: "anewarray", length: 3 };
  table[0xbe] = { name: "arraylength", length: 1 };
  table[0xbf] = { name: "athrow", length: 1 };
  set(0xc0, 0xc1, (c) => ["checkcast", "instanceof"][c - 0xc0], 3);
  set(0xc2, 0xc3, (c) => ["monitorenter", "monitorexit"][c - 0xc2], 1);
  table[0xc4] = { name: "wide", length: 0 };
  table[0xc5] = { name: "multianewarray", length: 4 };
  set(0xc6, 0xc7, (c) => ["ifnull", "ifnonnull"][c - 0xc6], 3);
  table[0xc8] = { name: "goto_w", length: 5 };
  table[0xc9] = { name: "jsr_w", length: 5 };
  return table;
})();

const BRANCHES = new Set([
  "ifeq", "ifne", "iflt", "ifge", "ifgt", "ifle",
  "if_icmpeq", "if_icmpne", "if_icmplt", "if_icmpge", "if_icmpgt", "if_icmple",
  "if_acmpeq", "if_acmpne", "ifnull", "ifnonnull", "goto", "jsr",
]);

const ARRAY_TYPES = ["boolean", "char", "float", "double", "byte", "short", "int", "long"];

function poolEntry(cf, index) {
  const entry = cf.constantPool.entries[index];
  if (!entry) return `#${index}?`;
  const utf8 = (i) => {
    try {
      return cf.constantPool.utf8(i);
    } catch {
      return "?";
    }
  };
  const className = (i) => {
    try {
      return cf.constantPool.className(i);
    } catch {
      return "?";
    }
  };
  switch (entry.tag) {
    case 1:
      return JSON.stringify(entry.utf8);
    case 3:
      return `int ${entry.intValue}`;
    case 4:
      return `float ${entry.floatValue}`;
    // 解析器把 long / double 存成 { high, low } 两个 32 位字（占两个常量槽），
    // 这里按位拼回来；直接读 entry.longValue 会拿到 undefined。
    case 5: {
      const value = (entry.high | 0) * 4294967296 + (entry.low >>> 0);
      return `long ${value}`;
    }
    case 6: {
      const view = new DataView(new ArrayBuffer(8));
      view.setUint32(0, entry.high >>> 0);
      view.setUint32(4, entry.low >>> 0);
      return `double ${view.getFloat64(0)}`;
    }
    case 7:
      return `class ${className(index)}`;
    case 8:
      return `String ${JSON.stringify(utf8(entry.stringIndex))}`;
    case 9:
    case 10:
    case 11: {
      const kind = entry.tag === 9 ? "field" : "method";
      const owner = className(entry.classIndex);
      const nat = cf.constantPool.entries[entry.nameAndTypeIndex];
      // NameAndType 在本仓的 ConstantEntry 里复用字段：
      // nameIndex = 名字，nameAndTypeIndex = 描述符（见 ClassFile 解析的 tag 12）。
      const name = nat ? utf8(nat.nameIndex) : "?";
      const descriptor = nat && nat.nameAndTypeIndex !== undefined ? utf8(nat.nameAndTypeIndex) : "";
      return `${kind} ${owner}.${name}${descriptor}`;
    }
    case 12: {
      const name = utf8(entry.nameIndex);
      const descriptor = entry.nameAndTypeIndex !== undefined ? utf8(entry.nameAndTypeIndex) : "";
      return `${name}${descriptor}`;
    }
    default:
      return `tag${entry.tag}`;
  }
}

function disassemble(cf, method) {
  const code = method.code.code;
  const lines = [];
  let pc = 0;
  while (pc < code.length) {
    const opcode = code[pc];
    const info = OPS[opcode];
    const at = pc;
    if (!info) {
      lines.push(`${pad(at)}: ${hex(opcode)}        <未知操作码>`);
      pc += 1;
      continue;
    }
    let length = info.length;
    let text = info.name;

    if (info.name === "tableswitch" || info.name === "lookupswitch") {
      let base = at + 1;
      while (base % 4 !== 0) base += 1;
      const view = new DataView(code.buffer, code.byteOffset, code.byteLength);
      if (info.name === "tableswitch") {
        const def = view.getInt32(base);
        const low = view.getInt32(base + 4);
        const high = view.getInt32(base + 8);
        const targets = [];
        for (let i = 0; i <= high - low; i += 1) {
          targets.push(`${low + i}→${pad(at + view.getInt32(base + 12 + i * 4))}`);
        }
        text += ` [default→${pad(at + def)}] ${targets.join(" ")}`;
        length = base - at + 12 + (high - low + 1) * 4;
      } else {
        const def = view.getInt32(base);
        const pairs = view.getInt32(base + 4);
        const targets = [];
        for (let i = 0; i < pairs; i += 1) {
          const key = view.getInt32(base + 8 + i * 8);
          const offset = view.getInt32(base + 12 + i * 8);
          targets.push(`${key}→${pad(at + offset)}`);
        }
        text += ` [default→${pad(at + def)}] ${targets.join(" ")}`;
        length = base - at + 8 + pairs * 8;
      }
      lines.push(`${pad(at)}: ${info.name} ${text.slice(info.name.length)}`);
      pc += length;
      continue;
    }

    if (info.name === "wide") {
      const inner = OPS[code[at + 1]];
      text += ` ${inner?.name ?? "?"}`;
      length = inner?.name === "iinc" ? 6 : 4;
      lines.push(`${pad(at)}: ${text}`);
      pc += length;
      continue;
    }

    if (BRANCHES.has(info.name)) {
      const view = new DataView(code.buffer, code.byteOffset, code.byteLength);
      const offset = view.getInt16(at + 1);
      text += ` ${pad(at + offset)}`;
      if (info.name === "goto_w" || info.name === "jsr_w") length = 5;
      lines.push(`${pad(at)}: ${text}`);
      pc += length;
      continue;
    }

    switch (info.name) {
      case "bipush":
        text += ` ${(code[at + 1] << 24) >> 24}`;
        break;
      case "sipush": {
        const view = new DataView(code.buffer, code.byteOffset, code.byteLength);
        text += ` ${view.getInt16(at + 1)}`;
        break;
      }
      case "ldc":
      case "ldc_w":
      case "ldc2_w": {
        const index = info.name === "ldc" ? code[at + 1] : (code[at + 1] << 8) | code[at + 2];
        text += ` #${index}  // ${poolEntry(cf, index)}`;
        break;
      }
      case "getstatic":
      case "putstatic":
      case "getfield":
      case "putfield":
      case "invokevirtual":
      case "invokespecial":
      case "invokestatic":
      case "new":
      case "anewarray":
      case "checkcast":
      case "instanceof": {
        const index = (code[at + 1] << 8) | code[at + 2];
        text += ` #${index}  // ${poolEntry(cf, index)}`;
        break;
      }
      case "invokeinterface": {
        const index = (code[at + 1] << 8) | code[at + 2];
        text += ` #${index}  // ${poolEntry(cf, index)}`;
        break;
      }
      case "iinc":
        text += ` ${code[at + 1]}, ${(code[at + 2] << 24) >> 24}`;
        break;
      case "newarray":
        text += ` ${ARRAY_TYPES[code[at + 1] - 4] ?? code[at + 1]}`;
        break;
      case "iload":
      case "lload":
      case "fload":
      case "dload":
      case "aload":
      case "istore":
      case "lstore":
      case "fstore":
      case "dstore":
      case "astore":
      case "ret":
        text += ` ${code[at + 1]}`;
        break;
      default:
        break;
    }
    lines.push(`${pad(at)}: ${text}`);
    pc += length;
  }
  return lines.join("\n");
}

const pad = (value) => String(value).padStart(4, "0");
const hex = (value) => value.toString(16).padStart(2, "0");

const [, , jarPath, className, methodFilter] = process.argv;
if (!jarPath || !className) {
  console.error("用法：node scripts/disasm.mjs <jar> <类名> [方法名[描述符]]");
  process.exit(1);
}

const suite = Suite.fromJar(new Jar(new Uint8Array(readFileSync(jarPath))));
const cf = suite.classes.get(className);
console.log(`类 ${cf.name}  extends ${cf.superName}`);
console.log(`字段：${cf.fields.map((f) => `${f.name}:${f.descriptor}`).join(", ") || "（无）"}`);

for (const method of cf.methods) {
  const id = `${method.name}${method.descriptor}`;
  if (methodFilter && !id.startsWith(methodFilter) && method.name !== methodFilter) continue;
  console.log(`\n===== ${id} =====`);
  if (!method.code) {
    console.log("（无字节码：abstract/native）");
    continue;
  }
  console.log(disassemble(cf, method));
}
