#!/usr/bin/env node
/**
 * 生成存档 / 读档验收用的套件 `save-load.jar`（产物不入库）。
 *
 *   node scripts/build-acceptance-jar.mjs [输出路径]
 *
 * 套件里有两个 MIDlet，字节码都是**直线**（没有分支），因此不会有「测的是分派逻辑」
 * 的噪声：
 *
 *   Writer：openRecordStore("acceptance", true) → addRecord(4 字节) → close
 *   Reader：openRecordStore("acceptance", false) → getRecord(1) → close
 *
 * 判据靠运行时的 RMS 诊断（写入记录 / 读取记录）与落盘文件，不需要游戏配合。
 * 这比驱动某一款游戏的存档菜单可靠：真实游戏里 rbc1 的菜单视图 `B[1]` 从未被激活
 * （代码里没有 `b(1, …)` 调用），根本无法驱动到存档界面。
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { buildClassWithMethods } from "../packages/jvm/test/helpers/classfile.ts";
import { buildZip, textBytes } from "../packages/j2me/test/helpers/zip.ts";

const MIDLET = "javax/microedition/midlet/MIDlet";
const RECORD_STORE = "javax/microedition/rms/RecordStore";

const outPath = resolve(process.argv[2] ?? ".tmp/acceptance/save-load.jar");
mkdirSync(dirname(outPath), { recursive: true });

/** 数组 {10,11,12,13} 的入栈序列。 */
const pushSampleBytes = () => [
  0x07, // iconst_4        数组长度（iconst_3 是 0x06，别写混）
  0xbc, 0x08, // newarray byte
  0x59, 0x03, 0x10, 0x0a, 0x54, // dup; iconst_0; bipush 10; bastore
  0x59, 0x04, 0x10, 0x0b, 0x54, // dup; iconst_1; bipush 11; bastore
  0x59, 0x05, 0x10, 0x0c, 0x54, // dup; iconst_2; bipush 12; bastore
  0x59, 0x06, 0x10, 0x0d, 0x54, // dup; iconst_3; bipush 13; bastore
];

const writer = buildClassWithMethods({
  name: "SaveWriter",
  superClass: MIDLET,
  methods: [
    { name: "<init>", descriptor: "()V", code: ({ methodRefTo }) => [0x2a, 0xb7, 0x00, methodRefTo(MIDLET, "<init>", "()V"), 0xb1] },
    {
      name: "startApp",
      descriptor: "()V",
      maxStack: 5,
      maxLocals: 1,
      code: ({ stringConstant, methodRefTo }) => [
        0x12, stringConstant("acceptance"),
        0x04, // iconst_1：不存在就创建
        0xb8, 0x00, methodRefTo(RECORD_STORE, "openRecordStore", `(Ljava/lang/String;Z)L${RECORD_STORE};`),
        0x4b, // astore_0
        0x2a, // aload_0
        ...pushSampleBytes(),
        0x03, 0x07, // offset=0, length=4
        0xb6, 0x00, methodRefTo(RECORD_STORE, "addRecord", "([BII)I"),
        0x57, // pop
        0x2a,
        0xb6, 0x00, methodRefTo(RECORD_STORE, "closeRecordStore", "()V"),
        0xb1,
      ],
    },
    { name: "pauseApp", descriptor: "()V", code: () => [0xb1] },
    { name: "destroyApp", descriptor: "(Z)V", code: () => [0xb1] },
  ],
});

const reader = buildClassWithMethods({
  name: "SaveReader",
  superClass: MIDLET,
  methods: [
    { name: "<init>", descriptor: "()V", code: ({ methodRefTo }) => [0x2a, 0xb7, 0x00, methodRefTo(MIDLET, "<init>", "()V"), 0xb1] },
    {
      name: "startApp",
      descriptor: "()V",
      maxStack: 2,
      maxLocals: 1,
      code: ({ stringConstant, methodRefTo }) => [
        0x12, stringConstant("acceptance"),
        0x03, // iconst_0：只打开已存在的
        0xb8, 0x00, methodRefTo(RECORD_STORE, "openRecordStore", `(Ljava/lang/String;Z)L${RECORD_STORE};`),
        0x4b, // astore_0
        0x2a,
        0x04, // iconst_1：读第 1 条
        0xb6, 0x00, methodRefTo(RECORD_STORE, "getRecord", "(I)[B"),
        0x57, // pop：长度与内容由 RMS 诊断记录
        0x2a,
        0xb6, 0x00, methodRefTo(RECORD_STORE, "closeRecordStore", "()V"),
        0xb1,
      ],
    },
    { name: "pauseApp", descriptor: "()V", code: () => [0xb1] },
    { name: "destroyApp", descriptor: "(Z)V", code: () => [0xb1] },
  ],
});

const manifest = [
  "Manifest-Version: 1.0",
  "MIDlet-1: SaveWriter, , SaveWriter",
  "MIDlet-2: SaveReader, , SaveReader",
  "MIDlet-Name: SaveLoadAcceptance",
  "MIDlet-Vendor: gausszhou",
  "MIDlet-Version: 1.0",
  "",
].join("\r\n");

const jar = buildZip([
  { name: "META-INF/MANIFEST.MF", data: textBytes(manifest) },
  { name: "SaveWriter.class", data: writer.bytes },
  { name: "SaveReader.class", data: reader.bytes },
]);

writeFileSync(outPath, jar);
console.log(`写入 ${outPath}（${jar.length} 字节，含 SaveWriter / SaveReader 两个 MIDlet）`);
