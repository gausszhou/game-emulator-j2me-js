import { ClassFile, Interpreter, createRuntime } from "@gausszhou/j2me-cldc";
import type {
  HostServices,
  NetworkAuthorization,
  NetworkBackend,
  NetworkRequest,
  NetworkResponse,
} from "@gausszhou/j2me-pal";
import { describe, expect, it } from "vitest";
import { buildClassWithMethods } from "../../jvm/test/helpers/classfile.ts";
import { DisplayHost, installLcdui } from "../src/index.ts";

const HTTP = "javax/microedition/io/HttpConnection";
const CONNECTOR = "javax/microedition/io/Connector";

function u2(index: number): number[] {
  return [(index >>> 8) & 0xff, index & 0xff];
}

function invokeInterface(index: number, slots: number): number[] {
  return [0xb9, ...u2(index), slots & 0xff, 0];
}

function defineHttpProbe(runtime: ReturnType<typeof createRuntime>): void {
  const built = buildClassWithMethods({
    name: "HttpProbe",
    fields: [
      { name: "conn", descriptor: "Ljavax/microedition/io/Connection;" },
      { name: "status", descriptor: "I" },
      { name: "value", descriptor: "I" },
      { name: "text", descriptor: "Ljava/lang/String;" },
    ],
    methods: [
      {
        name: "open",
        descriptor: "(Ljava/lang/String;)V",
        maxStack: 2,
        maxLocals: 1,
        code: ({ methodRefTo, fieldRef }) => [
          0x2a,
          0xb8,
          ...u2(methodRefTo(CONNECTOR, "open", "(Ljava/lang/String;)Ljavax/microedition/io/Connection;")),
          0xb3,
          ...u2(fieldRef("conn", "Ljavax/microedition/io/Connection;")),
          0xb1,
        ],
      },
      {
        name: "status",
        descriptor: "()V",
        maxStack: 1,
        maxLocals: 0,
        code: ({ methodRefTo, fieldRef }) => [
          0xb2,
          ...u2(fieldRef("conn", "Ljavax/microedition/io/Connection;")),
          ...invokeInterface(methodRefTo(HTTP, "getResponseCode", "()I"), 1),
          0xb3,
          ...u2(fieldRef("status", "I")),
          0xb1,
        ],
      },
      {
        name: "header",
        descriptor: "(Ljava/lang/String;)V",
        maxStack: 2,
        maxLocals: 1,
        code: ({ methodRefTo, fieldRef }) => [
          0xb2,
          ...u2(fieldRef("conn", "Ljavax/microedition/io/Connection;")),
          0x2a,
          ...invokeInterface(
            methodRefTo(HTTP, "getHeaderField", "(Ljava/lang/String;)Ljava/lang/String;"),
            2,
          ),
          0xb3,
          ...u2(fieldRef("text", "Ljava/lang/String;")),
          0xb1,
        ],
      },
      {
        name: "readFirst",
        descriptor: "()V",
        maxStack: 2,
        maxLocals: 1,
        code: ({ methodRefTo, fieldRef }) => [
          0xb2,
          ...u2(fieldRef("conn", "Ljavax/microedition/io/Connection;")),
          ...invokeInterface(
            methodRefTo(HTTP, "openInputStream", "()Ljava/io/InputStream;"),
            1,
          ),
          0x4b,
          0x2a,
          0xb6,
          ...u2(methodRefTo("java/io/InputStream", "read", "()I")),
          0xb3,
          ...u2(fieldRef("value", "I")),
          0x2a,
          0xb6,
          ...u2(methodRefTo("java/io/InputStream", "close", "()V")),
          0xb1,
        ],
      },
      {
        name: "close",
        descriptor: "()V",
        maxStack: 1,
        maxLocals: 0,
        code: ({ methodRefTo, fieldRef }) => [
          0xb2,
          ...u2(fieldRef("conn", "Ljavax/microedition/io/Connection;")),
          ...invokeInterface(methodRefTo(HTTP, "close", "()V"), 1),
          0xb1,
        ],
      },
      {
        name: "postBody",
        descriptor: "()V",
        maxStack: 2,
        maxLocals: 1,
        code: ({ methodRefTo, fieldRef }) => [
          0xb2,
          ...u2(fieldRef("conn", "Ljavax/microedition/io/Connection;")),
          ...invokeInterface(
            methodRefTo(HTTP, "openOutputStream", "()Ljava/io/OutputStream;"),
            1,
          ),
          0x4b,
          0x2a,
          0x10,
          0x61,
          0xb6,
          ...u2(methodRefTo("java/io/OutputStream", "write", "(I)V")),
          0x2a,
          0x10,
          0x62,
          0xb6,
          ...u2(methodRefTo("java/io/OutputStream", "write", "(I)V")),
          0x2a,
          0x10,
          0x63,
          0xb6,
          ...u2(methodRefTo("java/io/OutputStream", "write", "(I)V")),
          0x2a,
          0xb6,
          ...u2(methodRefTo("java/io/OutputStream", "close", "()V")),
          0xb1,
        ],
      },
    ],
  });
  runtime.defineClass(ClassFile.parse(built.bytes));
}

async function pump(interpreter: Interpreter): Promise<void> {
  for (let i = 0; i < 100 && interpreter.mainThreadBusy; i += 1) {
    await Promise.resolve();
    await Promise.resolve();
    interpreter.runSlice();
  }
  expect(interpreter.mainThreadBusy).toBe(false);
}

function setup(
  response: Partial<NetworkResponse> = {},
  authorizeOverride?: (url: string) => NetworkAuthorization,
) {
  const runtime = createRuntime();
  defineHttpProbe(runtime);
  const requests: NetworkRequest[] = [];
  const authorized: string[] = [];
  const finalized: NetworkResponse = {
    status: 200,
    statusText: "OK",
    headers: [
      ["Content-Type", "text/plain"],
      ["Content-Length", "5"],
    ],
    body: Uint8Array.from([104, 101, 108, 108, 111]),
    url: "http://example.test/hello",
    ...response,
  };
  const backend: NetworkBackend = {
    authorize:
      authorizeOverride ??
      ((url) => {
        authorized.push(url);
        return { decision: Promise.resolve(), cancel: () => undefined };
      }),
    request: (request) => {
      requests.push(request);
      return {
        response: Promise.resolve(finalized),
        cancel: () => undefined,
      };
    },
  };
  const services: HostServices = { network: backend };
  const host = new DisplayHost(
    240,
    320,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    services,
  );
  installLcdui(runtime, host);
  const interpreter = new Interpreter(runtime);
  const stat = (name: string, descriptor = "I"): number =>
    runtime.getStatic(runtime.staticKey("HttpProbe", name, descriptor));
  const open = (url: string) =>
    interpreter.invokeStatic("HttpProbe", "open", "(Ljava/lang/String;)V", [
      runtime.internString(url),
    ]);
  const call = (name: string, descriptor: string, args: number[] = []) =>
    interpreter.invokeStatic("HttpProbe", name, descriptor, args);
  const textValue = (): string => runtime.stringAt(stat("text", "Ljava/lang/String;"));
  const flush = () => pump(interpreter);
  return { runtime, interpreter, requests, authorized, open, call, stat, textValue, flush };
}

describe("MIDP HttpConnection 真实网络路径", () => {
  it("Connector.open 经授权等待后返回连接，getResponseCode/头/流按状态机读取", async () => {
    const { runtime, open, call, authorized, requests, stat, textValue, flush } = setup();
    open("http://example.test/hello");
    await flush();
    expect(authorized).toEqual(["http://example.test/hello"]);
    expect(stat("conn", "Ljavax/microedition/io/Connection;")).not.toBe(0);
    expect(requests).toHaveLength(0);

    call("status", "()V");
    await flush();
    expect(stat("status")).toBe(200);
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      url: "http://example.test/hello",
      method: "GET",
    });

    call("header", "(Ljava/lang/String;)V", [runtime.internString("Content-Type")]);
    await flush();
    expect(textValue()).toBe("text/plain");

    call("readFirst", "()V");
    await flush();
    expect(stat("value")).toBe(104);
  });

  it("output stream 打开时把 GET 自动改为 POST 并发送请求体", async () => {
    const { open, call, requests, flush, stat } = setup();
    open("http://example.test/post");
    await flush();
    expect(requests).toHaveLength(0);
    call("postBody", "()V");
    await flush();
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({
      url: "http://example.test/post",
      method: "POST",
    });
    expect(Array.from(requests[0]!.body ?? [])).toEqual([0x61, 0x62, 0x63]);
    call("status", "()V");
    await flush();
    expect(stat("status")).toBe(200);
  });

  it("HTTPS 连接返回 HttpsConnection 类型且仍经同一授权路径", async () => {
    const { runtime, open, authorized, flush } = setup();
    open("https://example.test/secure");
    await flush();
    const conn = runtime.getStatic(runtime.staticKey("HttpProbe", "conn", "Ljavax/microedition/io/Connection;"));
    expect(authorized).toEqual(["https://example.test/secure"]);
    expect(runtime.isAssignable(runtime.classNameOf(conn), "javax/microedition/io/HttpsConnection")).toBe(true);
  });

  it("线程被中断时取消仍在等待的授权询问", () => {
    let cancelled = 0;
    const decision = new Promise<void>(() => undefined);
    const { interpreter, runtime } = setup({}, () => ({
      decision,
      cancel: () => {
        cancelled += 1;
      },
    }));
    const worker = buildClassWithMethods({
      name: "AuthWorker",
      superClass: "java/lang/Thread",
      methods: [
        {
          name: "run",
          descriptor: "()V",
          maxStack: 1,
          maxLocals: 1,
          exceptions: [{ startPc: 0, endPc: 5, handlerPc: 6, catchType: "java/io/IOException" }],
          code: ({ methodRefTo, stringConstant }) => [
            0x12,
            stringConstant("http://example.test/hello"),
            0xb8,
            ...u2(methodRefTo("HttpProbe", "open", "(Ljava/lang/String;)V")),
            0xb1,
            0x57,
            0xb1,
          ],
        },
      ],
    });
    const main = buildClassWithMethods({
      name: "AuthMain",
      fields: [{ name: "t", descriptor: "Ljava/lang/Thread;", access: 0x0009 }],
      methods: [
        {
          name: "go",
          descriptor: "()V",
          maxStack: 3,
          maxLocals: 0,
          code: ({ classIndex, fieldRefTo, methodRefTo }) => [
            0xbb,
            0x00,
            classIndex("AuthWorker"),
            0x59,
            0xb7,
            0x00,
            methodRefTo("java/lang/Thread", "<init>", "()V"),
            0x59,
            0xb3,
            0x00,
            fieldRefTo("AuthMain", "t", "Ljava/lang/Thread;"),
            0xb6,
            0x00,
            methodRefTo("java/lang/Thread", "start", "()V"),
            0xb1,
          ],
        },
        {
          name: "interruptWorker",
          descriptor: "()V",
          maxStack: 1,
          maxLocals: 0,
          code: ({ fieldRefTo, methodRefTo }) => [
            0xb2,
            0x00,
            fieldRefTo("AuthMain", "t", "Ljava/lang/Thread;"),
            0xb6,
            0x00,
            methodRefTo("java/lang/Thread", "interrupt", "()V"),
            0xb1,
          ],
        },
      ],
    });
    runtime.defineClass(ClassFile.parse(worker.bytes));
    runtime.defineClass(ClassFile.parse(main.bytes));
    interpreter.invokeStatic("AuthMain", "go", "()V");
    interpreter.runSlice(1000);
    expect(cancelled).toBe(0);
    interpreter.invokeStatic("AuthMain", "interruptWorker", "()V");
    expect(cancelled).toBe(1);
    interpreter.runSlice(1000);
    expect(interpreter.describeThreads().join("\n")).not.toContain("io-wait");
  });
});
