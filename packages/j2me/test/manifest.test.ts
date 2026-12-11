import { describe, expect, it } from "vitest";
import { Attributes, Jar, Suite } from "../src/index.ts";
import { buildZip, textBytes } from "./helpers/zip.ts";

const MANIFEST = [
  "Manifest-Version: 1.0",
  "MIDlet-Name: Hello",
  " World",
  "MIDlet-Vendor: 简乐互动",
  "MIDlet-Version: 1.0",
  "MIDlet-1: 游戏, /icon.png, engine.GameMIDlet",
  "MIDlet-2: 第二, , SecondMIDlet",
  "MIDlet-Icon: /default.png",
  "",
  "Name: engine/GameMIDlet.class",
  "MIDlet-Version: 9.9",
  "",
].join("\r\n");

function suiteJar(): Jar {
  return new Jar(
    buildZip([
      { name: "META-INF/MANIFEST.MF", data: textBytes(MANIFEST), method: 8 },
    ]),
  );
}

describe("Attributes（manifest / JAD 文本）", () => {
  it("支持续行与空行分段", () => {
    const attributes = Attributes.parse(MANIFEST);
    expect(attributes.get("MIDlet-Name")).toBe("HelloWorld");
    expect(attributes.get("MIDlet-Version")).toBe("1.0");
    expect(attributes.has("MIDlet-Vendor")).toBe(true);
  });

  it("键大小写不敏感，UTF-8 中文可读", () => {
    const attributes = Attributes.parse(MANIFEST);
    expect(attributes.get("midlet-vendor")).toBe("简乐互动");
    expect(attributes.get("MIDLET-1")).toBe("游戏, /icon.png, engine.GameMIDlet");
  });

  it("后续 section 不覆盖套件属性", () => {
    const attributes = Attributes.parse(MANIFEST);
    expect(attributes.get("MIDlet-Version")).toBe("1.0");
  });
});

describe("Suite（JAR + JAD）", () => {
  it("从 manifest 读出套件与 MIDlet 列表", () => {
    const suite = Suite.fromJar(suiteJar());
    expect(suite.name).toBe("HelloWorld");
    expect(suite.vendor).toBe("简乐互动");
    expect(suite.midlets).toHaveLength(2);
    expect(suite.midlets[0]).toEqual({
      index: 1,
      name: "游戏",
      icon: "/icon.png",
      className: "engine.GameMIDlet",
    });
  });

  it("空图标回退到 MIDlet-Icon", () => {
    const suite = Suite.fromJar(suiteJar());
    expect(suite.midlets[1].icon).toBe("/default.png");
  });

  it("JAD 覆盖 manifest 同名属性", () => {
    const suite = Suite.fromJar(
      suiteJar(),
      "MIDlet-Name: Override\r\nMIDlet-1: 改名, /icon2.png, engine.Other\r\n",
    );
    expect(suite.name).toBe("Override");
    expect(suite.midlets[0].name).toBe("改名");
    expect(suite.midlets[0].className).toBe("engine.Other");
  });
});
