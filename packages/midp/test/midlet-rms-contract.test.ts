import { Interpreter, JavaException, createRuntime, type Runtime } from "@gausszhou/j2me-cldc";
import { describe, expect, it } from "vitest";
import { DisplayHost, installLcdui } from "../src/index.ts";

function setup() {
  const runtime: Runtime = createRuntime();
  const host = new DisplayHost(64, 64);
  installLcdui(runtime, host);
  const interpreter = new Interpreter(runtime);
  const call = (handle: number, name: string, descriptor: string, args: number[] = []) =>
    interpreter.invokeVirtual(handle, name, descriptor, args);
  const callStatic = (className: string, name: string, descriptor: string, args: number[] = []) =>
    interpreter.invokeStatic(className, name, descriptor, args);
  return { runtime, host, interpreter, call, callStatic };
}

function thrownClass(runtime: Runtime, run: () => unknown): string {
  try {
    run();
    return "";
  } catch (error) {
    if (error instanceof JavaException) return runtime.classNameOf(error.handle);
    throw error;
  }
}

describe("MIDP 原生方法自检", () => {
  it("CLDC/MIDP 所有 native 方法都已注册且非抽象方法都有方法体", () => {
    const { runtime } = setup();
    const missingNative: string[] = [];
    const missingCode: string[] = [];
    for (const name of runtime.classNames()) {
      const classFile = runtime.getClass(name);
      for (const method of classFile?.methods ?? []) {
        const isNative = (method.access & 0x0100) !== 0;
        const isAbstract = (method.access & 0x0400) !== 0;
        if (isNative && !runtime.hasNative(name, method.name, method.descriptor)) {
          missingNative.push(`${name}.${method.name}${method.descriptor}`);
        }
        if (!method.code && !isNative && !isAbstract) {
          missingCode.push(`${name}.${method.name}${method.descriptor}`);
        }
      }
    }
    expect(missingNative).toEqual([]);
    expect(missingCode).toEqual([]);
  });
});

describe("MIDlet 生命周期与平台请求", () => {
  it("notifyPaused / resumeRequest 记录状态并通知宿主回调", () => {
    const { runtime, host, call } = setup();
    const midlet = runtime.allocateObject("javax/microedition/midlet/MIDlet");
    call(midlet, "<init>", "()V");
    let resumes = 0;
    host.onResumeRequest = () => {
      resumes += 1;
    };

    expect(host.midletPaused).toBe(false);
    call(midlet, "notifyPaused", "()V");
    expect(host.midletPaused).toBe(true);

    call(midlet, "resumeRequest", "()V");
    expect(host.resumeRequested).toBe(true);
    expect(resumes).toBe(1);

    host.destroyed = true;
    host.midletPaused = false;
    host.resumeRequested = false;
    call(midlet, "notifyPaused", "()V");
    call(midlet, "resumeRequest", "()V");
    expect(host.midletPaused).toBe(false);
    expect(host.resumeRequested).toBe(false);
    expect(resumes).toBe(1);
  });

  it("platformRequest 返回宿主处理结果，空串取消请求，null 抛 NPE", () => {
    const { runtime, host, call } = setup();
    const midlet = runtime.allocateObject("javax/microedition/midlet/MIDlet");
    call(midlet, "<init>", "()V");
    const requests: string[] = [];
    host.onPlatformRequest = (url) => {
      requests.push(url);
      return url.endsWith(".jad");
    };

    const url = runtime.internString("http://example.test/game.jad");
    expect(call(midlet, "platformRequest", "(Ljava/lang/String;)Z", [url])).toBe(1);
    const page = runtime.internString("http://example.test/");
    expect(call(midlet, "platformRequest", "(Ljava/lang/String;)Z", [page])).toBe(0);
    expect(requests).toEqual(["http://example.test/game.jad", "http://example.test/"]);

    const empty = runtime.internString("");
    expect(call(midlet, "platformRequest", "(Ljava/lang/String;)Z", [empty])).toBe(0);
    expect(requests).toHaveLength(2);
    expect(
      thrownClass(runtime, () => call(midlet, "platformRequest", "(Ljava/lang/String;)Z", [0])),
    ).toBe("java/lang/NullPointerException");
  });

  it("checkPermission 返回 int（默认拒绝），MIDletStateChangeException 构造器可用", () => {
    const { runtime, call } = setup();
    const midlet = runtime.allocateObject("javax/microedition/midlet/MIDlet");
    call(midlet, "<init>", "()V");
    const permission = runtime.internString("javax.microedition.io.Connector.sms");
    expect(call(midlet, "checkPermission", "(Ljava/lang/String;)I", [permission])).toBe(0);
    const check = runtime
      .getClass("javax/microedition/midlet/MIDlet")!
      .methods.find((method) => method.name === "checkPermission");
    expect(check?.descriptor).toBe("(Ljava/lang/String;)I");

    const exception = runtime.allocateObject("javax/microedition/midlet/MIDletStateChangeException");
    call(exception, "<init>", "()V");
    const withMessage = runtime.allocateObject("javax/microedition/midlet/MIDletStateChangeException");
    call(withMessage, "<init>", "(Ljava/lang/String;)V", [runtime.internString("later")]);
    expect(
      runtime.stringAt(call(withMessage, "getMessage", "()Ljava/lang/String;") ?? 0),
    ).toBe("later");
  });
});

describe("RMS 接口形状", () => {
  it("RecordEnumeration 是接口，BasicRecordEnumeration 实现它", () => {
    const { runtime } = setup();
    const iface = runtime.getClass("javax/microedition/rms/RecordEnumeration")!;
    expect((iface.accessFlags & 0x0200) !== 0).toBe(true);
    expect(
      runtime.isAssignable(
        "javax/microedition/rms/BasicRecordEnumeration",
        "javax/microedition/rms/RecordEnumeration",
      ),
    ).toBe(true);
    for (const name of [
      "javax/microedition/rms/RecordFilter",
      "javax/microedition/rms/RecordComparator",
      "javax/microedition/rms/RecordListener",
    ]) {
      const classFile = runtime.getClass(name)!;
      expect((classFile.accessFlags & 0x0200) !== 0, name).toBe(true);
      expect(classFile.methods.length, name).toBeGreaterThan(0);
      expect(classFile.methods.every((method) => (method.access & 0x0400) !== 0), name).toBe(true);
    }
  });
});
