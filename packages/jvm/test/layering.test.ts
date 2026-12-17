import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 依赖方向守卫（ADR-0018，修订 ADR-0013）。
 *
 * 目标链：
 *
 *   apps/web ──▶ symbian ──▶ j2me ──▶ midp ──▶ cldc ──▶ jvm
 *                                      └─▶ pal
 *
 * 这条链不是靠约定，而是靠本测试强制：
 * 一旦某层 `import` 了它上游的包，测试立刻失败并报出文件与行号。
 *
 * 规则分两档：
 *   - **运行时依赖**（`src/**` 里的 import 与 package.json 的 `dependencies`）必须严格单向；
 *   - **测试期依赖**（`test/**` 的 import、`devDependencies`）允许同层，
 *     因为测试脚手架需要同时构造被依赖的桩。
 */
const repoRoot = join(import.meta.dirname, "..", "..", "..");

/** 每层允许出现的「上游包」。键是包目录名。 */
const ALLOWED: Record<string, readonly string[]> = {
  // PAL：平台端口，纯接口，不依赖任何包
  pal: [],
  // 内核：不许认识任何类库，也不许认识 JAR/清单
  jvm: [],
  // CLDC 只依赖内核（并向上再导出内核公共接口）
  cldc: ["jvm"],
  // MIDP 是 CLDC 之上的 profile 类库，另依赖平台端口接口
  midp: ["cldc", "pal"],
  // 平台装配：只直接依赖 MIDP 入口，下层由 MIDP 逐层透传
  j2me: ["midp"],
  // OS 外壳：只依赖平台入口，不认识任何类库/内核
  symbian: ["j2me"],
  // 浏览器渲染器：只消费 OS 快照/布局，不认识模拟器内核
  "symbian-ui": ["symbian"],
  // 组装根：只依赖平台入口与可选的 OS 外壳（平台细节都由 j2me 透传）
  web: ["j2me", "symbian", "symbian-ui"],
};

/** 包目录 → 作用域包名。 */
const PACKAGES: Record<string, string> = {
  pal: "@gausszhou/j2me-pal",
  symbian: "@gausszhou/j2me-symbian",
  "symbian-ui": "@gausszhou/j2me-symbian-ui",
  jvm: "@gausszhou/j2me-jvm",
  cldc: "@gausszhou/j2me-cldc",
  midp: "@gausszhou/j2me-midp",
  j2me: "@gausszhou/j2me",
};

function collectSources(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      out.push(...collectSources(full));
    } else if (entry.endsWith(".ts") && !entry.endsWith(".d.ts")) {
      out.push(full);
    }
  }
  return out;
}

/** 抽取一个文件里 import / export-from 的模块说明符，带行号。 */
function importsOf(file: string): Array<{ specifier: string; line: number }> {
  const lines = readFileSync(file, "utf8").split("\n");
  const found: Array<{ specifier: string; line: number }> = [];
  lines.forEach((text, index) => {
    // import ... from "x" / export ... from "x" / import("x")
    const match = /(?:from|import)\s*\(?\s*"([^"]+)"/.exec(text);
    if (match) found.push({ specifier: match[1]!, line: index + 1 });
  });
  return found;
}

function violationsFor(packageName: string): string[] {
  const allowed = ALLOWED[packageName];
  if (!allowed) return [];
  const myScope = PACKAGES[packageName];
  const srcDir = join(repoRoot, "packages", packageName, "src");
  const violations: string[] = [];

  for (const file of collectSources(srcDir)) {
    for (const { specifier, line } of importsOf(file)) {
      // 自身内部导入不算违规
      if (myScope !== undefined && specifier.startsWith(myScope)) continue;

      const target = Object.entries(PACKAGES).find(
        ([, scope]) => specifier === scope || specifier.startsWith(`${scope}/`),
      );
      if (!target) continue;

      const [targetName] = target;
      if (!allowed.includes(targetName)) {
        violations.push(
          `${relative(repoRoot, file)}:${line}  ${packageName} 不许依赖 ${targetName}（"${specifier}"）`,
        );
      }
    }
  }
  return violations;
}

describe("依赖方向守卫（ADR-0018）", () => {
  for (const packageName of Object.keys(ALLOWED)) {
    if (packageName === "web") continue; // 组装根由 package.json 断言约束
    if (!statSync(join(repoRoot, "packages", packageName, "src"), { throwIfNoEntry: false })) {
      continue;
    }

    it(`${packageName}/src 的 import 符合单向依赖`, () => {
      expect(violationsFor(packageName)).toEqual([]);
    });
  }

  it("jvm 不认识任何类库", () => {
    const src = join(repoRoot, "packages", "jvm", "src");
    // 只看真实的 import/export 语句，不看注释里的文字。
    const offenders = collectSources(src).filter((file) =>
      importsOf(file).some(({ specifier }) =>
        /^@gausszhou\/(j2me-cldc|j2me-midp|j2me-symbian)$/.test(specifier) ||
        specifier === "@gausszhou/j2me",
      ),
    );
    expect(offenders.map((file) => relative(repoRoot, file))).toEqual([]);
  });

  it("pal 不依赖任何其它包", () => {
    const src = join(repoRoot, "packages", "pal", "src");
    const offenders = collectSources(src).filter((file) =>
      importsOf(file).some(({ specifier }) => specifier.startsWith("@gausszhou/")),
    );
    expect(offenders.map((file) => relative(repoRoot, file))).toEqual([]);
  });

  it("midp 不再持有平台契约的定义（只从 pal 引入）", () => {
    const src = join(repoRoot, "packages", "midp", "src");
    const offenders = collectSources(src).filter((file) => {
      const text = readFileSync(file, "utf8");
      // 允许类型别名，但不允许重新 `export interface AudioSink/RecordStorage`
      return /export interface (AudioSink|RecordStorage|PersistedStore)\b/.test(text);
    });
    expect(offenders.map((file) => relative(repoRoot, file))).toEqual([]);
  });

  it("jvm 不认识 JAR / 清单（不出现 Jar / Suite / Manifest 类型）", () => {
    const src = join(repoRoot, "packages", "jvm", "src");
    const offenders = collectSources(src).filter((file) =>
      /from\s+"\.\/(?:Jar|midlet\/Suite|manifest\/)/.test(readFileSync(file, "utf8")),
    );
    expect(offenders.map((file) => relative(repoRoot, file))).toEqual([]);
  });

  it("package.json 的运行时 dependencies 也遵守 j2me → midp → cldc → jvm", () => {
    const expected: Record<string, { manifest: string; deps: readonly string[] }> = {
      pal: { manifest: "packages/pal/package.json", deps: [] },
      jvm: { manifest: "packages/jvm/package.json", deps: [] },
      cldc: { manifest: "packages/cldc/package.json", deps: ["@gausszhou/j2me-jvm"] },
      midp: {
        manifest: "packages/midp/package.json",
        deps: ["@gausszhou/j2me-cldc", "@gausszhou/j2me-pal"],
      },
      j2me: { manifest: "packages/j2me/package.json", deps: ["@gausszhou/j2me-midp"] },
      symbian: { manifest: "packages/symbian/package.json", deps: ["@gausszhou/j2me"] },
      "symbian-ui": {
        manifest: "packages/symbian-ui/package.json",
        deps: ["@gausszhou/j2me-symbian"],
      },
      web: {
        manifest: "apps/web/package.json",
        deps: [
          "@gausszhou/j2me",
          "@gausszhou/j2me-symbian",
          "@gausszhou/j2me-symbian-ui",
        ],
      },
    };
    for (const [packageName, { manifest: manifestPath, deps }] of Object.entries(expected)) {
      const manifest = JSON.parse(
        readFileSync(join(repoRoot, manifestPath), "utf8"),
      ) as { devDependencies?: Record<string, string>; dependencies?: Record<string, string> };
      // 只看工作区包之间的依赖边；vue 等外部依赖不属于分层约束。
      const workspaceDeps = Object.keys(manifest.dependencies ?? {}).filter((name) =>
        name.startsWith("@gausszhou/"),
      );
      expect(workspaceDeps.sort(), packageName).toEqual([...deps].sort());

      // MIDP 对 CLDC 的依赖必须是运行时依赖，不能再藏在 devDependencies 里。
      if (packageName === "midp") {
        expect(manifest.devDependencies?.["@gausszhou/j2me-cldc"]).toBeUndefined();
      }
    }
  });
});
