import { Interpreter, JavaException } from "@gausszhou/j2me-cldc";
import { createRuntime } from "@gausszhou/j2me-cldc";
import { describe, expect, it } from "vitest";
import { DisplayHost, installLcdui } from "../src/index.ts";

const IMAGE = "javax/microedition/lcdui/Image";

describe("Image.createImage(String) 的空资源名", () => {
  it("null 按 IOException 处理，而不是抛 JS Error 终止渲染线程", () => {
    const runtime = createRuntime();
    installLcdui(runtime, new DisplayHost(16, 16));
    const interpreter = new Interpreter(runtime);
    let error: unknown;
    try {
      interpreter.invokeStatic(IMAGE, "createImage", `(Ljava/lang/String;)L${IMAGE};`, [0]);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(JavaException);
    expect(runtime.classNameOf((error as JavaException).handle)).toBe("java/io/IOException");
    expect(runtime.messageOf((error as JavaException).handle)).toContain("图片资源名为空");
  });
});
