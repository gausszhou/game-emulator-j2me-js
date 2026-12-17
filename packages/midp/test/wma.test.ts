import {
  ClassFile,
  ConstantPool,
  createRuntime,
  Interpreter,
  type MethodInfo,
  type Runtime,
} from "@gausszhou/j2me-cldc";
import type { HostServices, MessagingGateway, MessagingGatewayMessage } from "@gausszhou/j2me-pal";
import { describe, expect, it } from "vitest";
import { DisplayHost, installLcdui } from "../src/index.ts";

const CONNECTOR = "javax/microedition/io/Connector";
const ILLEGAL_ARGUMENT = "java/lang/IllegalArgumentException";
const IO_EXCEPTION = "java/io/IOException";

let listenerClassId = 0;

function setup(services?: HostServices) {
  const runtime: Runtime = createRuntime();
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

  const open = (url: string) =>
    interpreter.invokeStatic(
      CONNECTOR,
      "open",
      "(Ljava/lang/String;)Ljavax/microedition/io/Connection;",
      [runtime.internString(url)],
    )!;
  const newMessage = (conn: number, type: string, address?: string) =>
    address === undefined
      ? runtime.callVirtual(
          conn,
          "newMessage",
          "(Ljava/lang/String;)Ljavax/wireless/messaging/Message;",
          [runtime.internString(type)],
        )!
      : runtime.callVirtual(
          conn,
          "newMessage",
          "(Ljava/lang/String;Ljava/lang/String;)Ljavax/wireless/messaging/Message;",
          [runtime.internString(type), runtime.internString(address)],
        )!;
  const setText = (message: number, text: string) =>
    runtime.callVirtual(message, "setPayloadText", "(Ljava/lang/String;)V", [runtime.internString(text)]);
  const send = (conn: number, message: number) =>
    runtime.callVirtual(conn, "send", "(Ljavax/wireless/messaging/Message;)V", [message]);
  const receive = (conn: number) =>
    runtime.callVirtual(conn, "receive", "()Ljavax/wireless/messaging/Message;");
  const receiveText = (conn: number): string => {
    const message = receive(conn)!;
    return runtime.stringAt(runtime.callVirtual(message, "getPayloadText", "()Ljava/lang/String;")!);
  };
  const addressOf = (message: number): string =>
    runtime.stringAt(runtime.callVirtual(message, "getAddress", "()Ljava/lang/String;")!);
  const caught = (run: () => unknown): string => {
    try {
      run();
      return "none";
    } catch (error) {
      const handle = (error as { handle?: number }).handle ?? 0;
      return handle ? runtime.classNameOf(handle) : String(error);
    }
  };
  const byteArray = (bytes: readonly number[]) => {
    const handle = runtime.allocateArray("B", bytes.length);
    runtime.arrayAt(handle).values.splice(0, bytes.length, ...bytes);
    return handle;
  };
  const newPart = (bytes: readonly number[], contentType = "application/octet-stream") =>
    interpreter.newInstance(
      "javax/wireless/messaging/MessagePart",
      "(Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;[B)V",
      [
        runtime.internString(contentType),
        runtime.internString("<part>"),
        runtime.internString("part.bin"),
        byteArray(bytes),
      ],
    );
  return {
    runtime,
    host,
    interpreter,
    open,
    newMessage,
    setText,
    send,
    receive,
    receiveText,
    addressOf,
    caught,
    byteArray,
    newPart,
  };
}

function defineMessageListener(runtime: Runtime, events: number[], className: string): number {
  const method: MethodInfo = {
    access: 0x0001 | 0x0100,
    name: "notifyIncomingMessage",
    descriptor: "(Ljavax/wireless/messaging/MessageConnection;)V",
    attributes: [],
    code: null,
  };
  runtime.defineCoreClass(
    new ClassFile(className, new Uint8Array(0), {
      minor: 0,
      major: 48,
      accessFlags: 0x0021,
      superName: "java/lang/Object",
      interfaces: [],
      fields: [],
      methods: [method],
      attributes: [],
      constantPool: new ConstantPool([]),
    }),
  );
  runtime.registerNative(
    className,
    "notifyIncomingMessage",
    "(Ljavax/wireless/messaging/MessageConnection;)V",
    (_runtime, args) => {
      events.push(args[1]!);
      return undefined;
    },
  );
  return runtime.allocateObject(className);
}

function attachListener(
  runtime: Runtime,
  conn: number,
  events: number[],
): void {
  listenerClassId += 1;
  const listener = defineMessageListener(runtime, events, `test/WmaMessageListener${listenerClassId}`);
  runtime.callVirtual(conn, "setMessageListener", "(Ljavax/wireless/messaging/MessageListener;)V", [listener]);
}

describe("JSR-120/205 WMA 协议细节", () => {
  it("解析 sms/mms/cbs URI、规范化地址并拒绝非法端口与畸形地址", () => {
    const { runtime, open, newMessage, addressOf, caught } = setup();
    const valid: ReadonlyArray<readonly [string, string, string]> = [
      ["sms://+12345/", "sms://+12345", "text"],
      ["sms://+12345:5000/", "sms://+12345:5000", "text"],
      ["sms://:5000", "sms://:5000", "text"],
      ["sms://*", "sms://*", "text"],
      ["sms://*:1234", "sms://*:1234", "text"],
      ["sms://+12345:0", "sms://+12345:0", "text"],
      ["sms://+12345:65535", "sms://+12345:65535", "text"],
      ["MMS://+12345:5000/", "mms://+12345:5000", "multipart"],
      ["mms://*", "mms://*", "multipart"],
      ["cbs://+12345", "cbs://+12345", "text"],
      ["cbs://:5000", "cbs://:5000", "text"],
    ];
    for (const [url, normalized, type] of valid) {
      const conn = open(url);
      expect(addressOf(newMessage(conn, type))).toBe(normalized);
    }

    const invalid = [
      "sms://",
      "sms://+12345:abc",
      "sms://+12345:65536",
      "sms://+12345:-1",
      "sms://+12345:",
      "sms://+1:2:3",
      "sms://+12 345",
      "sms://+12345/path",
      "mms://",
      "cbs://:no",
    ];
    for (const url of invalid) {
      expect(caught(() => open(url)), url).toBe(ILLEGAL_ARGUMENT);
    }

    const conn = open("sms://+12345");
    const message = newMessage(conn, "text");
    expect(
      caught(() =>
        runtime.callVirtual(message, "setAddress", "(Ljava/lang/String;)V", [
          runtime.internString("sms://+12345:70000"),
        ]),
      ),
    ).toBe(ILLEGAL_ARGUMENT);
  });

  it("MMS 连接只允许 MultipartMessage", () => {
    const { runtime, open, newMessage, caught } = setup();
    const mms = open("mms://+12345:5000");
    expect(caught(() => newMessage(mms, "text"))).toBe(ILLEGAL_ARGUMENT);
    expect(caught(() => newMessage(mms, "binary"))).toBe(ILLEGAL_ARGUMENT);
    expect(caught(() => newMessage(mms, "text", "mms://+12345:5000"))).toBe(ILLEGAL_ARGUMENT);

    const multipart = newMessage(mms, "multipart");
    expect(runtime.classNameOf(multipart)).toBe("javax/wireless/messaging/MultipartMessage");

    const sms = open("sms://+12345");
    const text = newMessage(sms, "text");
    runtime.callVirtual(text, "setAddress", "(Ljava/lang/String;)V", [
      runtime.internString("mms://+12345:5000"),
    ]);
    expect(caught(() => runtime.callVirtual(mms, "send", "(Ljavax/wireless/messaging/Message;)V", [text]))).toBe(
      ILLEGAL_ARGUMENT,
    );
  });

  it("CBS 连接只接收：send 抛 IOException 且本地回环与网关均不发出", () => {
    const sent: MessagingGatewayMessage[] = [];
    const gatewaySetup = setup({
      messaging: {
        send: (message) => sent.push(message),
      },
    });
    const cbsGateway = gatewaySetup.open("cbs://+12345");
    const gatewayMessage = gatewaySetup.newMessage(cbsGateway, "text");
    gatewaySetup.setText(gatewayMessage, "blocked");
    expect(gatewaySetup.caught(() => gatewaySetup.send(cbsGateway, gatewayMessage))).toBe(IO_EXCEPTION);
    expect(sent).toEqual([]);

    const local = setup();
    const cbs = local.open("cbs://+12345:5000");
    const events: number[] = [];
    attachListener(local.runtime, cbs, events);
    const message = local.newMessage(cbs, "text");
    local.setText(message, "blocked");
    expect(local.caught(() => local.send(cbs, message))).toBe(IO_EXCEPTION);
    expect(local.caught(() => local.receive(cbs))).toBe(IO_EXCEPTION);
    local.host.dispatchEvents(local.interpreter);
    expect(events).toEqual([]);
  });

  it("按 scheme + 地址/端口路由，服务器 :port 只收对应端口，通配匹配任意端口", () => {
    const { open, newMessage, setText, send, receive, receiveText, caught } = setup();
    const server5000 = open("sms://:5000");
    const server6000 = open("sms://:6000");
    const client111 = open("sms://+111:5000");
    const client222 = open("sms://+222:5000");
    const sender = open("sms://+999:6000");

    const to6000 = newMessage(sender, "text");
    setText(to6000, "p6000");
    send(sender, to6000);

    expect(receiveText(server6000)).toBe("p6000");
    expect(receiveText(sender)).toBe("p6000");
    expect(caught(() => receive(server5000))).toBe(IO_EXCEPTION);
    expect(caught(() => receive(client111))).toBe(IO_EXCEPTION);
    expect(caught(() => receive(client222))).toBe(IO_EXCEPTION);

    const wildcard = open("sms://*");
    const to111 = newMessage(client111, "text");
    setText(to111, "p111");
    send(client111, to111);

    expect(receiveText(server5000)).toBe("p111");
    expect(receiveText(client111)).toBe("p111");
    expect(receiveText(wildcard)).toBe("p111");
    expect(caught(() => receive(client222))).toBe(IO_EXCEPTION);
    expect(caught(() => receive(server6000))).toBe(IO_EXCEPTION);
  });

  it("MessageListener 只通知匹配的连接，不向其他地址/端口/scheme 泄漏事件", () => {
    const { runtime, host, interpreter, open, newMessage, setText, send } = setup();
    const c1 = open("sms://+111:5000");
    const c2 = open("sms://+222:5000");
    const server5000 = open("sms://:5000");
    const server6000 = open("sms://:6000");
    const mms = open("mms://+111:5000");
    const sender = open("sms://+111:5000");

    const ev1: number[] = [];
    const ev2: number[] = [];
    const evServer5000: number[] = [];
    const evServer6000: number[] = [];
    const evMms: number[] = [];
    attachListener(runtime, c1, ev1);
    attachListener(runtime, c2, ev2);
    attachListener(runtime, server5000, evServer5000);
    attachListener(runtime, server6000, evServer6000);
    attachListener(runtime, mms, evMms);

    const message = newMessage(sender, "text");
    setText(message, "event");
    send(sender, message);
    host.dispatchEvents(interpreter);

    expect(ev1).toEqual([c1]);
    expect(evServer5000).toEqual([server5000]);
    expect(ev2).toEqual([]);
    expect(evServer6000).toEqual([]);
    expect(evMms).toEqual([]);
  });

  it("本地回环多连接按 scheme 隔离，MMS 可收发 multipart", () => {
    const { runtime, open, newMessage, send, receive, setText, receiveText, caught } = setup();
    const sms = open("sms://+333:5000");
    const mms = open("mms://+333:5000");

    const text = newMessage(sms, "text");
    setText(text, "sms-only");
    send(sms, text);
    expect(receiveText(sms)).toBe("sms-only");
    expect(caught(() => receive(mms))).toBe(IO_EXCEPTION);

    const multipart = newMessage(mms, "multipart");
    runtime.callVirtual(multipart, "setSubject", "(Ljava/lang/String;)V", [runtime.internString("MMS")]);
    send(mms, multipart);
    const received = receive(mms)!;
    expect(runtime.classNameOf(received)).toBe("javax/wireless/messaging/MultipartMessage");
    expect(runtime.stringAt(runtime.callVirtual(received, "getSubject", "()Ljava/lang/String;")!)).toBe("MMS");
    expect(caught(() => receive(sms))).toBe(IO_EXCEPTION);
  });

  it("MessagingGateway.send 填充 protocol/port 并保留既有字段透传", () => {
    const sent: MessagingGatewayMessage[] = [];
    const gateway: MessagingGateway = {
      send: (message) => sent.push(message),
    };
    const { runtime, interpreter, open, newMessage, setText, send, byteArray } = setup({
      messaging: gateway,
    });

    const mms = open("mms://+12345:5000");
    const multipart = newMessage(mms, "multipart", "mms://+12345:5000/");
    runtime.callVirtual(multipart, "setSubject", "(Ljava/lang/String;)V", [runtime.internString("Report")]);
    runtime.callVirtual(multipart, "setHeader", "(Ljava/lang/String;Ljava/lang/String;)V", [
      runtime.internString("X-Message"),
      runtime.internString("yes"),
    ]);
    const part = interpreter.newInstance(
      "javax/wireless/messaging/MessagePart",
      "(Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;[B)V",
      [
        runtime.internString("text/plain"),
        runtime.internString("<p1>"),
        runtime.internString("loc/1"),
        byteArray([65, 66, 67]),
      ],
    );
    runtime.callVirtual(part, "addHeader", "(Ljava/lang/String;Ljava/lang/String;)V", [
      runtime.internString("X-Part"),
      runtime.internString("p"),
    ]);
    runtime.callVirtual(multipart, "addPart", "(Ljavax/wireless/messaging/MessagePart;)V", [part]);
    send(mms, multipart);

    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      address: "mms://+12345:5000",
      protocol: "mms",
      port: 5000,
      type: "multipart",
      subject: "Report",
      contentType: "multipart/mixed",
      timestamp: expect.any(Number),
      headers: { "x-message": "yes" },
      parts: [
        {
          contentID: "<p1>",
          contentLocation: "loc/1",
          contentType: "text/plain",
          data: Uint8Array.from([65, 66, 67]),
          headers: { "x-part": "p" },
        },
      ],
    });

    const sms = open("sms://+12345");
    const text = newMessage(sms, "text");
    setText(text, "hello");
    send(sms, text);
    expect(sent).toHaveLength(2);
    expect(sent[1]).toMatchObject({
      address: "sms://+12345",
      protocol: "sms",
      port: 0,
      type: "text",
      text: "hello",
      subject: "",
      contentType: "text/plain",
      timestamp: expect.any(Number),
      headers: {},
    });
    expect(sent[1]!.payload).toBeInstanceOf(Uint8Array);
  });

  it("gateway receive 优先解析 address，并尊重 protocol/port 覆盖或补充", () => {
    const inbox: MessagingGatewayMessage[] = [];
    const gateway: MessagingGateway = {
      send: () => undefined,
      receive: () => inbox.shift(),
    };
    const { runtime, host, interpreter, open, receive, receiveText, addressOf, caught } = setup({
      messaging: gateway,
    });
    const server5000 = open("sms://:5000");
    const server6000 = open("sms://:6000");
    const mms = open("mms://+12345:5000");
    const mmsEvents: number[] = [];
    attachListener(runtime, mms, mmsEvents);

    inbox.push({ address: "sms://+12345:5000", type: "text", text: "port5000", timestamp: 42 });
    const first = receive(server5000)!;
    expect(runtime.stringAt(runtime.callVirtual(first, "getPayloadText", "()Ljava/lang/String;")!)).toBe("port5000");
    expect(runtime.callVirtual(first, "getTimestamp", "()J")).toBe(42);
    expect(addressOf(first)).toBe("sms://+12345:5000");
    expect(caught(() => receive(mms))).toBe(IO_EXCEPTION);

    inbox.push({
      address: "sms://+12345",
      protocol: "mms",
      port: 5000,
      type: "multipart",
      subject: "Incoming",
      contentType: "multipart/related",
      parts: [{ contentID: "<in1>", contentType: "image/png", data: Uint8Array.from([1, 2]) }],
    });
    host.dispatchEvents(interpreter);
    expect(mmsEvents).toEqual([mms]);
    const second = receive(mms)!;
    expect(runtime.classNameOf(second)).toBe("javax/wireless/messaging/MultipartMessage");
    expect(addressOf(second)).toBe("mms://+12345:5000");
    expect(runtime.stringAt(runtime.callVirtual(second, "getSubject", "()Ljava/lang/String;")!)).toBe("Incoming");
    expect(caught(() => receive(server5000))).toBe(IO_EXCEPTION);

    inbox.push({ address: "+999", protocol: "sms", port: 6000, type: "text", text: "supplement" });
    expect(receiveText(server6000)).toBe("supplement");
  });

  it("numberOfSegments 按 GSM 7-bit/UCS-2 文本、二进制字节与 multipart 合计计算", () => {
    const { runtime, open, newMessage, setText, newPart } = setup();
    const conn = open("sms://+12345");
    const segments = (message: number) =>
      runtime.callVirtual(conn, "numberOfSegments", "(Ljavax/wireless/messaging/Message;)I", [message])!;
    const textSegments = (text: string) => {
      const message = newMessage(conn, "text");
      setText(message, text);
      return segments(message);
    };

    expect(textSegments("hello")).toBe(1);
    expect(textSegments("a".repeat(160))).toBe(1);
    expect(textSegments("a".repeat(161))).toBe(2);
    expect(textSegments("é".repeat(160))).toBe(1);
    expect(textSegments("中".repeat(70))).toBe(1);
    expect(textSegments("中".repeat(71))).toBe(2);
    expect(textSegments("😀".repeat(35))).toBe(1);
    expect(textSegments("😀".repeat(36))).toBe(2);

    const binary = newMessage(conn, "binary");
    const setBinary = (length: number) =>
      runtime.callVirtual(binary, "setPayloadData", "([B)V", [runtime.allocateArray("B", length)]);
    setBinary(140);
    expect(segments(binary)).toBe(1);
    setBinary(141);
    expect(segments(binary)).toBe(2);
    setBinary(0);
    expect(segments(binary)).toBe(1);

    const multipart = newMessage(conn, "multipart");
    expect(segments(multipart)).toBe(1);
    runtime.callVirtual(multipart, "addPart", "(Ljavax/wireless/messaging/MessagePart;)V", [
      newPart(new Array(100).fill(1)),
    ]);
    expect(segments(multipart)).toBe(1);
    runtime.callVirtual(multipart, "addPart", "(Ljavax/wireless/messaging/MessagePart;)V", [
      newPart(new Array(41).fill(2)),
    ]);
    expect(segments(multipart)).toBe(2);
  });
});
