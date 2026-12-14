import { describe, expect, it } from "vitest";
import { createRuntime, ClassNotFoundException, ClassPath, Jar, Suite } from "../src/index.ts";
import { buildClass } from "../../jvm/test/helpers/classfile.ts";
import { buildZip, textBytes } from "./helpers/zip.ts";

function suiteJar(): Jar {
  return new Jar(
    buildZip([
      {
        name: "META-INF/MANIFEST.MF",
        data: textBytes("MIDlet-Name: Demo\r\nMIDlet-1: Demo, , engine.GameMIDlet\r\n"),
      },
      {
        name: "engine/GameMIDlet.class",
        data: buildClass({ name: "engine/GameMIDlet" }),
      },
      { name: "a.class", data: buildClass({ name: "a" }) },
    ]),
  );
}

describe("ClassPath", () => {
  it("列出套件里的类", () => {
    const classPath = new ClassPath(suiteJar());
    expect(classPath.names()).toEqual(["a", "engine/GameMIDlet"]);
  });

  it("接受内部名与点分名", () => {
    const classPath = new ClassPath(suiteJar());
    expect(classPath.has("engine/GameMIDlet")).toBe(true);
    expect(classPath.has("engine.GameMIDlet")).toBe(true);
    expect(classPath.get("engine.GameMIDlet").name).toBe("engine/GameMIDlet");
    expect(classPath.get("a").name).toBe("a");
  });

  it("类名不存在时报错", () => {
    const classPath = new ClassPath(suiteJar());
    expect(() => classPath.get("missing.Class")).toThrow(ClassNotFoundException);
  });

  it("Suite 暴露类索引", () => {
    const suite = Suite.fromJar(suiteJar());
    expect(suite.classes.names()).toEqual(["a", "engine/GameMIDlet"]);
    expect(suite.classes.get("engine.GameMIDlet").superName).toBe(
      "java/lang/Object",
    );
  });
});

describe("Runtime.loadSuite", () => {
  it("把套件里的类全部定义进来", () => {
    const runtime = createRuntime();
    runtime.loadSuite(Suite.fromJar(suiteJar()));
    expect(runtime.classCount).toBe(2);
    expect(runtime.requireClass("engine.GameMIDlet").name).toBe(
      "engine/GameMIDlet",
    );
  });
});
