import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";


const publicDir = join(process.cwd(), "apps", "web", "public");
const manifestPath = join(publicDir, "preinstalled.json");
const hostSource = readFileSync(join(process.cwd(), "apps", "web", "src", "os", "host.ts"), "utf8");

interface Manifest {
  version: string;
  jars: Array<{ name: string; url: string }>;
}

function readManifest(): Manifest {
  return JSON.parse(readFileSync(manifestPath, "utf8")) as Manifest;
}

describe("预装 JAR 清单", () => {
  it("仅预置经典 JBenchmark 系列四个应用，不再包含自编排的测试/基准包", () => {
    const manifest = readManifest();
    const names = manifest.jars.map((entry) => entry.name);
    expect(names).toEqual(["JBenchmark", "JBenchmark2", "JBenchmark3D", "JBenchmarkHD"]);
    for (const name of ["text-acid", "key-test", "benchmark_2d", "benchmark_3d"]) {
      expect(names).not.toContain(name);
      expect(existsSync(join(publicDir, "preinstalled", `${name}.jar`))).toBe(false);
    }
    for (const entry of manifest.jars) {
      expect(entry.url).toContain("preinstalled/JBenchmark");
      const path = join(publicDir, entry.url);
      expect(existsSync(path), entry.url).toBe(true);
      const bytes = readFileSync(path);
      expect(bytes.length).toBeGreaterThan(0);
      // ZIP 本地文件头签名，确保不是误提交的空文件或占位文本。
      expect([...bytes.subarray(0, 4)]).toEqual([0x50, 0x4b, 0x03, 0x04]);
    }
  });

  it("预装安装走 publicUrl，兼容子路径部署", () => {
    expect(hostSource).toContain('publicUrl("preinstalled.json")');
    expect(hostSource).toContain("publicUrl(url)");
    expect(hostSource).toContain("ensurePreinstalled");
  });
});
