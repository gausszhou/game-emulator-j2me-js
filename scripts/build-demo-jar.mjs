/**
 * 从 `tests/java/HelloCanvas.java` 编译生成内置演示套件
 * `apps/web/public/hello-canvas.jar`。
 *
 * 使用 JDK 的 javac 编译测试源码（MIDP 依赖来自 `tests/java/api` 编译桩），
 * 主版本号降为 48 以兼容旧设备/KEmulator，再打包成确定性 ZIP。
 * 运行：pnpm build:demo
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { buildZip, textBytes } from "../packages/j2me/test/helpers/zip.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const source = join(root, "tests", "java", "HelloCanvas.java");
const apiRoot = join(root, "tests", "java", "api");
const target = join(root, "apps", "web", "public", "hello-canvas.jar");

function collectJavaFiles(dir) {
  const files = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) files.push(...collectJavaFiles(path));
    else if (entry.endsWith(".java")) files.push(path);
  }
  return files;
}

function collectFiles(dir, suffix) {
  const files = [];
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) files.push(...collectFiles(path, suffix));
    else if (entry.endsWith(suffix)) files.push(path);
  }
  return files;
}

const javac = process.env.JAVA_HOME
  ? join(process.env.JAVA_HOME, "bin", "javac")
  : "javac";
const version = spawnSync(javac, ["-version"], { encoding: "utf8" });
if (version.status !== 0) {
  console.error("编译 hello-canvas 需要 JDK 17+：找不到 javac。");
  process.exit(1);
}

const work = mkdtempSync(join(tmpdir(), "j2me-hello-canvas-"));
try {
  const stubs = join(work, "stubs");
  const classes = join(work, "classes");
  mkdirSync(stubs, { recursive: true });
  mkdirSync(classes, { recursive: true });

  // 先编译 MIDP 编译桩（只作 classpath，不会打进 JAR）。
  const stubResult = spawnSync(
    javac,
    [
      "--release",
      "7",
      "-encoding",
      "UTF-8",
      "-nowarn",
      "-d",
      stubs,
      ...collectJavaFiles(apiRoot),
    ],
    { encoding: "utf8" },
  );
  if (stubResult.status !== 0) {
    console.error(stubResult.stdout || stubResult.stderr || "编译 MIDP 桩失败。");
    process.exit(stubResult.status ?? 1);
  }

  // 从 tests/java 源码编译演示 MIDlet。
  const compileResult = spawnSync(
    javac,
    ["--release", "7", "-encoding", "UTF-8", "-nowarn", "-cp", stubs, "-d", classes, source],
    { encoding: "utf8" },
  );
  if (compileResult.status !== 0) {
    console.error(compileResult.stdout || compileResult.stderr || "编译 HelloCanvas.java 失败。");
    process.exit(compileResult.status ?? 1);
  }

  // 与 tests/java/build.sh 一致：主版本号降为 48（Java 4）。
  const classFiles = collectFiles(classes, ".class").sort();
  for (const file of classFiles) {
    const bytes = readFileSync(file);
    bytes[6] = 0;
    bytes[7] = 48;
    writeFileSync(file, bytes);
  }

  const manifest = [
    "Manifest-Version: 1.0",
    "MIDlet-Name: Hello Canvas",
    "MIDlet-Version: 1.0",
    "MIDlet-Vendor: gausszhou",
    "MIDlet-1: Hello, , HelloCanvas",
    "",
  ].join("\r\n");

  const entries = [
    { name: "META-INF/MANIFEST.MF", data: textBytes(manifest), method: 0 },
    ...classFiles.map((file) => ({
      name: relative(classes, file).split("\\").join("/"),
      data: new Uint8Array(readFileSync(file)),
      method: 8,
    })),
  ];
  const jar = buildZip(entries);
  if (!existsSync(dirname(target))) mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, jar);
  console.log(`写入 ${target}（${jar.length} 字节；源码 tests/java/HelloCanvas.java）`);
} finally {
  rmSync(work, { recursive: true, force: true });
}
