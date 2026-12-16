import {
  ClassFile,
  ConstantPool,
  JavaException,
  type Interpreter,
  type MethodInfo,
  type Runtime,
} from "@gausszhou/j2me-cldc";
import type { MessagingGateway, MessagingGatewayMessage } from "@gausszhou/j2me-pal";

/**
 * JSR-120 / JSR-205 Wireless Messaging API（WMA）最小实现。
 *
 * 不访问真实运营商网络：`Connector.open("sms://...")` 返回 MessageConnection，
 * 消息在同一 Runtime 的本地回环队列中收发；MessageListener 事件通过宿主
 * `DisplayHost.dispatchEvents` 队列派发，避免原生回调重入解释器。
 */
const PUBLIC = 0x0001;
const STATIC = 0x0008;
const FINAL = 0x0010;
const NATIVE = 0x0100;
const ABSTRACT = 0x0400;

const MESSAGE = "javax/wireless/messaging/Message";
const TEXT_MESSAGE = "javax/wireless/messaging/TextMessage";
const BINARY_MESSAGE = "javax/wireless/messaging/BinaryMessage";
const MULTIPART_MESSAGE = "javax/wireless/messaging/MultipartMessage";
const MESSAGE_PART = "javax/wireless/messaging/MessagePart";
const MESSAGE_CONNECTION = "javax/wireless/messaging/MessageConnection";
const MESSAGE_LISTENER = "javax/wireless/messaging/MessageListener";
const CONNECTION = "javax/microedition/io/Connection";
const CONNECTION_CLOSED = "javax/microedition/io/ConnectionClosedException";

interface MessageState {
  address: string;
  timestamp: number;
  kind: "text" | "binary" | "multipart";
  text: string;
  bytes: Uint8Array;
  parts: number[];
  headers: Map<string, string>;
  subject: string;
  contentType: string;
}

interface MessagePartState {
  contentID: string;
  contentLocation: string;
  contentType: string;
  data: Uint8Array;
  headers: Map<string, string>;
}

interface MessageConnectionState {
  readonly runtime: Runtime;
  readonly address: string;
  readonly url: string;
  handle: number;
  listener: number;
  closed: boolean;
}

interface PendingEvent {
  readonly listener: number;
  readonly connection: number;
}

interface WmaRuntimeState {
  readonly messages: Map<number, MessageState>;
  readonly parts: Map<number, MessagePartState>;
  readonly connections: Map<number, MessageConnectionState>;
  readonly queues: Map<string, number[]>;
  readonly events: PendingEvent[];
  gateway?: MessagingGateway;
}

const states = new WeakMap<Runtime, WmaRuntimeState>();

function wmaStateOf(runtime: Runtime): WmaRuntimeState {
  let state = states.get(runtime);
  if (!state) {
    state = {
      messages: new Map(),
      parts: new Map(),
      connections: new Map(),
      queues: new Map(),
      events: [],
    };
    states.set(runtime, state);
  }
  return state;
}

function nativeMethod(name: string, descriptor: string, isStatic = false): MethodInfo {
  return {
    access: PUBLIC | NATIVE | (isStatic ? STATIC : 0),
    name,
    descriptor,
    attributes: [],
    code: null,
  };
}

function classDef(
  name: string,
  superName: string,
  methods: MethodInfo[],
  stringConstants: Record<string, string> = {},
): ClassFile {
  return new ClassFile(name, new Uint8Array(0), {
    minor: 0,
    major: 48,
    accessFlags: PUBLIC,
    superName,
    interfaces: [],
    fields: Object.keys(stringConstants).map((name) => ({
      access: PUBLIC | STATIC | FINAL,
      name,
      descriptor: "Ljava/lang/String;",
      attributes: [],
    })),
    methods,
    attributes: [],
    constantPool: new ConstantPool([]),
  });
}

function throwJava(runtime: Runtime, className: string, message: string): never {
  const handle = runtime.allocateObject(className);
  runtime.setField(handle, "__message", runtime.internString(message));
  throw new JavaException(handle);
}

function bytesOf(runtime: Runtime, handle: number): Uint8Array {
  if (handle === 0) return new Uint8Array(0);
  const values = runtime.arrayAt(handle).values;
  return Uint8Array.from(values, (value) => value & 0xff);
}

function arrayOf(runtime: Runtime, bytes: Uint8Array): number {
  const handle = runtime.allocateArray("B", bytes.length);
  runtime.arrayAt(handle).values.splice(0, bytes.length, ...bytes);
  return handle;
}

function longAt(args: readonly number[], index: number): number {
  return (args[index] ?? 0) * 4294967296 + ((args[index + 1] ?? 0) >>> 0);
}

function normalizeAddress(address: string): string {
  const trimmed = address.trim();
  return trimmed.endsWith("/") ? trimmed.slice(0, -1) : trimmed;
}

function deliverInboundMessage(
  state: WmaRuntimeState,
  handle: number,
  message: MessageState,
): void {
  const key = normalizeAddress(message.address);
  if (!state.queues.has(key)) state.queues.set(key, []);
  state.queues.get(key)!.push(handle);
  for (const target of state.connections.values()) {
    if (target.closed || target.listener === 0) continue;
    if (!target.address || target.address === "*" || target.address === key) {
      state.events.push({ listener: target.listener, connection: target.handle });
    }
  }
}

function pollGateway(runtime: Runtime, state: WmaRuntimeState): void {
  const gateway = state.gateway;
  if (!gateway?.receive) return;
  let incoming: readonly MessagingGatewayMessage[] | MessagingGatewayMessage | undefined;
  try {
    incoming = gateway.receive();
  } catch {
    return;
  }
  if (!incoming) return;
  const list = Array.isArray(incoming) ? incoming : [incoming as MessagingGatewayMessage];
  for (const raw of list) {
    if (!raw || typeof raw.address !== "string") continue;
    const kind = raw.type === "binary" ? "binary" : raw.type === "multipart" ? "multipart" : "text";
    const className =
      kind === "text" ? TEXT_MESSAGE : kind === "binary" ? BINARY_MESSAGE : MULTIPART_MESSAGE;
    const handle = runtime.allocateObject(className);
    const headers = new Map<string, string>();
    for (const [key, value] of Object.entries(raw.headers ?? {})) {
      headers.set(key.toLowerCase(), String(value));
    }
    const partHandles: number[] = [];
    if (kind === "multipart") {
      for (const rawPart of raw.parts ?? []) {
        if (!rawPart || typeof rawPart !== "object") continue;
        const partHeaders = new Map<string, string>();
        for (const [key, value] of Object.entries(rawPart.headers ?? {})) {
          partHeaders.set(key.toLowerCase(), String(value));
        }
        const partState: MessagePartState = {
          contentID: rawPart.contentID ?? "",
          contentLocation: rawPart.contentLocation ?? "",
          contentType: rawPart.contentType ?? "",
          data: rawPart.data
            ? Uint8Array.from([...rawPart.data], (value) => value & 0xff)
            : new Uint8Array(0),
          headers: partHeaders,
        };
        const partHandle = runtime.allocateNative(MESSAGE_PART, partState);
        state.parts.set(partHandle, partState);
        partHandles.push(partHandle);
      }
    }
    const message: MessageState = {
      address: normalizeAddress(raw.address),
      timestamp: raw.timestamp ?? Date.now(),
      kind,
      text: raw.text ?? "",
      bytes: raw.payload ? raw.payload.slice() : new Uint8Array(0),
      parts: partHandles,
      headers,
      subject: raw.subject ?? "",
      contentType:
        raw.contentType ??
        (kind === "text" ? "text/plain" : kind === "binary" ? "application/octet-stream" : "multipart/mixed"),
    };
    state.messages.set(handle, message);
    deliverInboundMessage(state, handle, message);
  }
}

function openMessageConnection(runtime: Runtime, url: string): number {
  const state = wmaStateOf(runtime);
  const handle = runtime.allocateNative(MESSAGE_CONNECTION, {
    runtime,
    address: normalizeAddress(url),
    url,
    handle: 0,
    listener: 0,
    closed: false,
  } satisfies MessageConnectionState);
  const conn = runtime.hostAt<MessageConnectionState>(handle);
  conn.handle = handle;
  state.connections.set(handle, conn);
  return handle;
}

export function dispatchWirelessEvents(interpreter: Interpreter): number {
  const runtime = interpreter.runtime;
  const state = states.get(runtime);
  if (!state) return 0;
  pollGateway(runtime, state);
  let count = 0;
  while (state.events.length > 0 && count < 64) {
    const event = state.events.shift()!;
    const conn = state.connections.get(event.connection);
    if (!conn || conn.closed || conn.listener === 0) continue;
    const listener = conn.listener;
    interpreter.invokeNested(
      listener,
      "notifyIncomingMessage",
      "(Ljavax/wireless/messaging/MessageConnection;)V",
      [event.connection],
    );
    count += 1;
  }
  return count;
}

export function installWirelessMessaging(runtime: Runtime, gateway?: MessagingGateway): void {
  if (runtime.getClass(MESSAGE_CONNECTION)) return;
  wmaStateOf(runtime).gateway = gateway;
  runtime.setSystemProperty("microedition.wireless.messaging.sms", "true");
  runtime.setSystemProperty("microedition.wireless.messaging.mms", "true");
  runtime.setSystemProperty("microedition.wireless.messaging.cbs", "true");

  runtime.defineCoreClass(
    classDef(MESSAGE, "java/lang/Object", [
      nativeMethod("getAddress", "()Ljava/lang/String;"),
      nativeMethod("setAddress", "(Ljava/lang/String;)V"),
      nativeMethod("getTimestamp", "()J"),
      nativeMethod("setTimestamp", "(J)V"),
    ]),
  );
  runtime.defineCoreClass(
    classDef(TEXT_MESSAGE, MESSAGE, [
      nativeMethod("getPayloadText", "()Ljava/lang/String;"),
      nativeMethod("setPayloadText", "(Ljava/lang/String;)V"),
    ]),
  );
  runtime.defineCoreClass(
    classDef(BINARY_MESSAGE, MESSAGE, [
      nativeMethod("getPayloadData", "()[B"),
      nativeMethod("setPayloadData", "([B)V"),
    ]),
  );
  runtime.defineCoreClass(
    classDef(MULTIPART_MESSAGE, MESSAGE, [
      nativeMethod("<init>", "()V"),
      nativeMethod("<init>", "(Ljava/lang/String;)V"),
      nativeMethod("<init>", "(Ljava/lang/String;Ljava/lang/String;)V"),
      nativeMethod("addPart", "(Ljavax/wireless/messaging/MessagePart;)V"),
      nativeMethod("getParts", "()[Ljavax/wireless/messaging/MessagePart;"),
      nativeMethod("getPart", "(I)Ljavax/wireless/messaging/MessagePart;"),
      nativeMethod("removePart", "(Ljavax/wireless/messaging/MessagePart;)Z"),
      nativeMethod("getHeader", "(Ljava/lang/String;)Ljava/lang/String;"),
      nativeMethod("setHeader", "(Ljava/lang/String;Ljava/lang/String;)V"),
      nativeMethod("getHeaderNames", "()Ljava/util/Enumeration;"),
      nativeMethod("getSubject", "()Ljava/lang/String;"),
      nativeMethod("setSubject", "(Ljava/lang/String;)V"),
      nativeMethod("getContentType", "()Ljava/lang/String;"),
    ]),
  );
  runtime.defineCoreClass(
    classDef(MESSAGE_PART, "java/lang/Object", [
      nativeMethod("<init>", "(Ljava/lang/String;)V"),
      nativeMethod("<init>", "(Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;[B)V"),
      nativeMethod("getContent", "()[B"),
      nativeMethod("getContentID", "()Ljava/lang/String;"),
      nativeMethod("getContentLocation", "()Ljava/lang/String;"),
      nativeMethod("getContentType", "()Ljava/lang/String;"),
      nativeMethod("getHeader", "(Ljava/lang/String;)Ljava/lang/String;"),
      nativeMethod("getHeaderNames", "()Ljava/util/Enumeration;"),
      nativeMethod("setContent", "([B)V"),
      nativeMethod("setContentID", "(Ljava/lang/String;)V"),
      nativeMethod("setContentLocation", "(Ljava/lang/String;)V"),
      nativeMethod("setContentType", "(Ljava/lang/String;)V"),
      nativeMethod("addHeader", "(Ljava/lang/String;Ljava/lang/String;)V"),
      nativeMethod("removeHeader", "(Ljava/lang/String;)V"),
    ]),
  );

  runtime.defineCoreClass(
    classDef(MESSAGE_LISTENER, "java/lang/Object", [
      {
        access: PUBLIC | ABSTRACT,
        name: "notifyIncomingMessage",
        descriptor: "(Ljavax/wireless/messaging/MessageConnection;)V",
        attributes: [],
        code: null,
      },
    ]),
  );

  const messageConnectionConstants = {
    TEXT_MESSAGE: "text",
    BINARY_MESSAGE: "binary",
    MULTIPART_MESSAGE: "multipart",
  };
  runtime.defineCoreClass(
    classDef(
      MESSAGE_CONNECTION,
      CONNECTION,
      [
        nativeMethod("<init>", "()V"),
        nativeMethod("newMessage", "(Ljava/lang/String;)Ljavax/wireless/messaging/Message;"),
        nativeMethod("newMessage", "(Ljava/lang/String;Ljava/lang/String;)Ljavax/wireless/messaging/Message;"),
        nativeMethod("numberOfSegments", "(Ljavax/wireless/messaging/Message;)I"),
        nativeMethod("receive", "()Ljavax/wireless/messaging/Message;"),
        nativeMethod("send", "(Ljavax/wireless/messaging/Message;)V"),
        nativeMethod("setMessageListener", "(Ljavax/wireless/messaging/MessageListener;)V"),
        nativeMethod("close", "()V"),
      ],
      messageConnectionConstants,
    ),
  );
  for (const [name, value] of Object.entries(messageConnectionConstants)) {
    runtime.setStatic(
      runtime.staticKey(MESSAGE_CONNECTION, name, "Ljava/lang/String;"),
      runtime.internString(value),
    );
  }

  const stateOf = (runtime_: Runtime): WmaRuntimeState => wmaStateOf(runtime_);
  const messageOf = (runtime_: Runtime, handle: number): MessageState => {
    const state = stateOf(runtime_).messages.get(handle);
    if (!state) throwJava(runtime_, "java/lang/IllegalArgumentException", "不是有效的 Message 对象");
    return state;
  };
  const connOf = (runtime_: Runtime, handle: number): MessageConnectionState => {
    const conn = stateOf(runtime_).connections.get(handle);
    if (!conn) throwJava(runtime_, "java/io/IOException", "MessageConnection 无效");
    if (conn.closed) throwJava(runtime_, CONNECTION_CLOSED, "MessageConnection 已关闭");
    return conn;
  };

  const allocateMessage = (
    runtime_: Runtime,
    kind: "text" | "binary" | "multipart",
    className: string,
    address = "",
  ): number => {
    const handle = runtime_.allocateObject(className);
    stateOf(runtime_).messages.set(handle, {
      address,
      timestamp: Date.now(),
      kind,
      text: "",
      bytes: new Uint8Array(0),
      parts: [],
      headers: new Map(),
      subject: "",
      contentType: kind === "text" ? "text/plain" : kind === "binary" ? "application/octet-stream" : "multipart/mixed",
    } satisfies MessageState);
    return handle;
  };

  runtime.registerNative(MESSAGE_CONNECTION, "<init>", "()V", (runtime_, args) => {
    const state = stateOf(runtime_);
    const conn: MessageConnectionState = {
      runtime: runtime_,
      address: "",
      url: "",
      handle: args[0],
      listener: 0,
      closed: false,
    };
    state.connections.set(args[0], conn);
    return undefined;
  });
  runtime.registerNative(MESSAGE_CONNECTION, "newMessage", "(Ljava/lang/String;)Ljavax/wireless/messaging/Message;", (runtime_, args) => {
    const conn = connOf(runtime_, args[0]);
    return newMessageByType(runtime_, conn, args[1] === 0 ? "" : runtime_.stringAt(args[1]), "");
  });
  runtime.registerNative(MESSAGE_CONNECTION, "newMessage", "(Ljava/lang/String;Ljava/lang/String;)Ljavax/wireless/messaging/Message;", (runtime_, args) => {
    const conn = connOf(runtime_, args[0]);
    const type = args[1] === 0 ? "" : runtime_.stringAt(args[1]);
    const address = args[2] === 0 ? conn.address : runtime_.stringAt(args[2]);
    return newMessageByType(runtime_, conn, type, address);
  });
  runtime.registerNative(MESSAGE_CONNECTION, "numberOfSegments", "(Ljavax/wireless/messaging/Message;)I", (runtime_, args) => {
    if (args[1] === 0) throwJava(runtime_, "java/lang/IllegalArgumentException", "Message 为 null");
    const message = messageOf(runtime_, args[1]);
    if (message.kind === "text") return Math.max(1, Math.ceil(message.text.length / 160));
    if (message.kind === "binary") return Math.max(1, Math.ceil(message.bytes.length / 140));
    return 1;
  });
  runtime.registerNative(MESSAGE_CONNECTION, "send", "(Ljavax/wireless/messaging/Message;)V", (runtime_, args) => {
    const conn = connOf(runtime_, args[0]);
    if (args[1] === 0) throwJava(runtime_, "java/lang/IllegalArgumentException", "Message 为 null");
    const message = messageOf(runtime_, args[1]);
    if (!message.address) message.address = conn.address;
    if (!message.address) throwJava(runtime_, "java/lang/IllegalArgumentException", "消息没有目标地址");
    message.timestamp = Date.now();
    const state = stateOf(runtime_);
    if (state.gateway) {
      const gatewayMessage: MessagingGatewayMessage = {
        address: message.address,
        type: message.kind,
        text: message.text,
        payload: message.bytes.slice(),
        subject: message.subject,
        contentType: message.contentType,
        timestamp: message.timestamp,
        headers: Object.fromEntries(message.headers),
      };
      if (message.kind === "multipart") {
        gatewayMessage.parts = message.parts.flatMap((partHandle) => {
          const part = state.parts.get(partHandle);
          if (!part) return [];
          return [{
            contentID: part.contentID,
            contentLocation: part.contentLocation,
            contentType: part.contentType,
            data: part.data.slice(),
            headers: Object.fromEntries(part.headers),
          }];
        });
      }
      try {
        state.gateway.send(gatewayMessage);
      } catch (error) {
        if (error instanceof JavaException) throw error;
        throwJava(
          runtime_,
          "java/io/IOException",
          error instanceof Error ? error.message : "消息网关发送失败",
        );
      }
      return undefined;
    }
    deliverInboundMessage(state, args[1], message);
    return undefined;
  });
  runtime.registerNative(MESSAGE_CONNECTION, "receive", "()Ljavax/wireless/messaging/Message;", (runtime_, args) => {
    const conn = connOf(runtime_, args[0]);
    const state = stateOf(runtime_);
    pollGateway(runtime_, state);
    const key = normalizeAddress(conn.address);
    const keys = conn.address ? [key] : [...state.queues.keys()];
    for (const queueKey of keys) {
      const queue = state.queues.get(queueKey);
      if (queue && queue.length > 0) return queue.shift()!;
    }
    throwJava(runtime_, "java/io/IOException", "没有待接收的消息");
  });
  runtime.registerNative(MESSAGE_CONNECTION, "setMessageListener", "(Ljavax/wireless/messaging/MessageListener;)V", (runtime_, args) => {
    const conn = connOf(runtime_, args[0]);
    conn.listener = args[1] ?? 0;
    return undefined;
  });
  runtime.registerNative(MESSAGE_CONNECTION, "close", "()V", (runtime_, args) => {
    const conn = stateOf(runtime_).connections.get(args[0]);
    if (conn) conn.closed = true;
    return undefined;
  });

  function newMessageByType(
    runtime_: Runtime,
    conn: MessageConnectionState,
    type: string,
    address: string,
  ): number {
    const normalized = type.toLowerCase();
    const withAddress = address || conn.address;
    if (normalized === "text" || normalized === "text/plain") {
      return allocateMessage(runtime_, "text", TEXT_MESSAGE, withAddress);
    }
    if (normalized === "binary" || normalized === "application/octet-stream") {
      return allocateMessage(runtime_, "binary", BINARY_MESSAGE, withAddress);
    }
    if (normalized === "multipart" || normalized === "multipart/mixed") {
      return allocateMessage(runtime_, "multipart", MULTIPART_MESSAGE, withAddress);
    }
    throwJava(runtime_, "java/lang/IllegalArgumentException", `不支持的消息类型：${type}`);
  }

  runtime.registerNative(MESSAGE, "getAddress", "()Ljava/lang/String;", (runtime_, args) => {
    const message = messageOf(runtime_, args[0]);
    return message.address ? runtime_.internString(message.address) : 0;
  });
  runtime.registerNative(MESSAGE, "setAddress", "(Ljava/lang/String;)V", (runtime_, args) => {
    const message = messageOf(runtime_, args[0]);
    if (args[1] === 0) throwJava(runtime_, "java/lang/IllegalArgumentException", "消息地址为 null");
    message.address = runtime_.stringAt(args[1]);
    return undefined;
  });
  runtime.registerNative(MESSAGE, "getTimestamp", "()J", (runtime_, args) => messageOf(runtime_, args[0]).timestamp);
  runtime.registerNative(MESSAGE, "setTimestamp", "(J)V", (runtime_, args) => {
    messageOf(runtime_, args[0]).timestamp = longAt(args, 1);
    return undefined;
  });

  runtime.registerNative(TEXT_MESSAGE, "getPayloadText", "()Ljava/lang/String;", (runtime_, args) =>
    runtime_.internString(messageOf(runtime_, args[0]).text),
  );
  runtime.registerNative(TEXT_MESSAGE, "setPayloadText", "(Ljava/lang/String;)V", (runtime_, args) => {
    const message = messageOf(runtime_, args[0]);
    if (args[1] === 0) throwJava(runtime_, "java/lang/IllegalArgumentException", "TextMessage 文本为 null");
    message.text = runtime_.stringAt(args[1]);
    return undefined;
  });
  runtime.registerNative(BINARY_MESSAGE, "getPayloadData", "()[B", (runtime_, args) =>
    arrayOf(runtime_, messageOf(runtime_, args[0]).bytes),
  );
  runtime.registerNative(BINARY_MESSAGE, "setPayloadData", "([B)V", (runtime_, args) => {
    messageOf(runtime_, args[0]).bytes = bytesOf(runtime_, args[1]);
    return undefined;
  });

  const partOf = (runtime_: Runtime, handle: number): MessagePartState => {
    const part = stateOf(runtime_).parts.get(handle);
    if (!part) throwJava(runtime_, "java/lang/IllegalArgumentException", "不是有效的 MessagePart");
    return part;
  };
  runtime.registerNative(MESSAGE_PART, "<init>", "(Ljava/lang/String;)V", (runtime_, args) => {
    stateOf(runtime_).parts.set(args[0], {
      contentID: "",
      contentLocation: "",
      contentType: args[1] === 0 ? "" : runtime_.stringAt(args[1]),
      data: new Uint8Array(0),
      headers: new Map(),
    });
    return undefined;
  });
  runtime.registerNative(MESSAGE_PART, "<init>", "(Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;[B)V", (runtime_, args) => {
    stateOf(runtime_).parts.set(args[0], {
      contentID: args[2] === 0 ? "" : runtime_.stringAt(args[2]),
      contentLocation: args[3] === 0 ? "" : runtime_.stringAt(args[3]),
      contentType: args[1] === 0 ? "" : runtime_.stringAt(args[1]),
      data: bytesOf(runtime_, args[4]),
      headers: new Map(),
    });
    return undefined;
  });
  runtime.registerNative(MESSAGE_PART, "getContent", "()[B", (runtime_, args) => arrayOf(runtime_, partOf(runtime_, args[0]).data));
  runtime.registerNative(MESSAGE_PART, "setContent", "([B)V", (runtime_, args) => {
    partOf(runtime_, args[0]).data = bytesOf(runtime_, args[1]);
    return undefined;
  });
  for (const [method, field] of [
    ["getContentID", "contentID"],
    ["getContentLocation", "contentLocation"],
    ["getContentType", "contentType"],
  ] as const) {
    runtime.registerNative(MESSAGE_PART, method, "()Ljava/lang/String;", (runtime_, args) =>
      runtime_.internString((partOf(runtime_, args[0])[field] as string) ?? ""),
    );
  }
  for (const [method, field] of [
    ["setContentID", "contentID"],
    ["setContentLocation", "contentLocation"],
    ["setContentType", "contentType"],
  ] as const) {
    runtime.registerNative(MESSAGE_PART, method, "(Ljava/lang/String;)V", (runtime_, args) => {
      (partOf(runtime_, args[0]) as unknown as Record<string, string>)[field] =
        args[1] === 0 ? "" : runtime_.stringAt(args[1]);
      return undefined;
    });
  }
  const partHeaders = (runtime_: Runtime, args: readonly number[], part: boolean): Map<string, string> => {
    if (part) return partOf(runtime_, args[0]).headers;
    return messageOf(runtime_, args[0]).headers;
  };
  for (const className of [MESSAGE_PART, MULTIPART_MESSAGE]) {
    const isPart = className === MESSAGE_PART;
    runtime.registerNative(className, "getHeader", "(Ljava/lang/String;)Ljava/lang/String;", (runtime_, args) => {
      const headers = partHeaders(runtime_, args, isPart);
      const key = args[1] === 0 ? "" : runtime_.stringAt(args[1]).toLowerCase();
      const value = headers.get(key);
      return value === undefined ? 0 : runtime_.internString(value);
    });
    runtime.registerNative(className, "setHeader", "(Ljava/lang/String;Ljava/lang/String;)V", (runtime_, args) => {
      const headers = partHeaders(runtime_, args, isPart);
      if (args[1] === 0 || args[2] === 0) throwJava(runtime_, "java/lang/IllegalArgumentException", "header 名/值为 null");
      headers.set(runtime_.stringAt(args[1]).toLowerCase(), runtime_.stringAt(args[2]));
      return undefined;
    });
    runtime.registerNative(className, "addHeader", "(Ljava/lang/String;Ljava/lang/String;)V", (runtime_, args) => {
      if (!isPart) throwJava(runtime_, "java/lang/UnsupportedOperationException", "addHeader 仅适用于 MessagePart");
      const headers = partHeaders(runtime_, args, true);
      if (args[1] === 0 || args[2] === 0) throwJava(runtime_, "java/lang/IllegalArgumentException", "header 名/值为 null");
      headers.set(runtime_.stringAt(args[1]).toLowerCase(), runtime_.stringAt(args[2]));
      return undefined;
    });
    runtime.registerNative(className, "removeHeader", "(Ljava/lang/String;)V", (runtime_, args) => {
      if (!isPart) throwJava(runtime_, "java/lang/UnsupportedOperationException", "removeHeader 仅适用于 MessagePart");
      partOf(runtime_, args[0]).headers.delete(runtime_.stringAt(args[1]).toLowerCase());
      return undefined;
    });
    runtime.registerNative(className, "getHeaderNames", "()Ljava/util/Enumeration;", (runtime_, args) => {
      const headers = partHeaders(runtime_, args, isPart);
      // MessagePart/Message 的轻量枚举器。
      return runtime_.allocateNative(HEADER_ENUMERATION, { names: [...headers.keys()], index: 0 });
    });
  }
  const HEADER_ENUMERATION = "javax/wireless/messaging/WmaEnumeration";
  runtime.defineCoreClass(
    classDef(HEADER_ENUMERATION, "java/util/Enumeration", [
      nativeMethod("hasMoreElements", "()Z"),
      nativeMethod("nextElement", "()Ljava/lang/Object;"),
    ]),
  );
  runtime.registerNative(HEADER_ENUMERATION, "hasMoreElements", "()Z", (runtime_, args) => {
    const state = runtime_.hostAt<{ names: string[]; index: number }>(args[0]);
    return state.index < state.names.length ? 1 : 0;
  });
  runtime.registerNative(HEADER_ENUMERATION, "nextElement", "()Ljava/lang/Object;", (runtime_, args) => {
    const state = runtime_.hostAt<{ names: string[]; index: number }>(args[0]);
    if (state.index >= state.names.length) {
      throwJava(runtime_, "java/util/NoSuchElementException", "没有更多 header");
    }
    return runtime_.internString(state.names[state.index++]!);
  });

  for (const descriptor of ["()V", "(Ljava/lang/String;)V", "(Ljava/lang/String;Ljava/lang/String;)V"] as const) {
    runtime.registerNative(MULTIPART_MESSAGE, "<init>", descriptor, (runtime_, args) => {
      stateOf(runtime_).messages.set(args[0], {
        address: "",
        timestamp: Date.now(),
        kind: "multipart",
        text: "",
        bytes: new Uint8Array(0),
        parts: [],
        headers: new Map(),
        subject: args[1] && args[1] !== 0 ? (descriptor.includes("String;Ljava/lang/String") ? runtime_.stringAt(args[1]) : runtime_.stringAt(args[1])) : "",
        contentType: descriptor === "(Ljava/lang/String;Ljava/lang/String;)V" && args[2] ? runtime_.stringAt(args[2]) : "multipart/mixed",
      } satisfies MessageState);
      return undefined;
    });
  }
  runtime.registerNative(MULTIPART_MESSAGE, "addPart", "(Ljavax/wireless/messaging/MessagePart;)V", (runtime_, args) => {
    if (!stateOf(runtime_).parts.has(args[1])) throwJava(runtime_, "java/lang/IllegalArgumentException", "无效 MessagePart");
    messageOf(runtime_, args[0]).parts.push(args[1]);
    return undefined;
  });
  runtime.registerNative(MULTIPART_MESSAGE, "getParts", "()[Ljavax/wireless/messaging/MessagePart;", (runtime_, args) => {
    const parts = messageOf(runtime_, args[0]).parts;
    const array = runtime_.allocateArray("Ljavax/wireless/messaging/MessagePart;", parts.length);
    runtime_.arrayAt(array).values.splice(0, parts.length, ...parts);
    return array;
  });
  runtime.registerNative(MULTIPART_MESSAGE, "getPart", "(I)Ljavax/wireless/messaging/MessagePart;", (runtime_, args) => {
    const index = args[1] ?? 0;
    return messageOf(runtime_, args[0]).parts[index] ?? 0;
  });
  runtime.registerNative(MULTIPART_MESSAGE, "removePart", "(Ljavax/wireless/messaging/MessagePart;)Z", (runtime_, args) => {
    const message = messageOf(runtime_, args[0]);
    const before = message.parts.length;
    message.parts = message.parts.filter((handle) => handle !== args[1]);
    return message.parts.length !== before ? 1 : 0;
  });
  runtime.registerNative(MULTIPART_MESSAGE, "getSubject", "()Ljava/lang/String;", (runtime_, args) =>
    runtime_.internString(messageOf(runtime_, args[0]).subject),
  );
  runtime.registerNative(MULTIPART_MESSAGE, "setSubject", "(Ljava/lang/String;)V", (runtime_, args) => {
    messageOf(runtime_, args[0]).subject = args[1] === 0 ? "" : runtime_.stringAt(args[1]);
    return undefined;
  });
  runtime.registerNative(MULTIPART_MESSAGE, "getContentType", "()Ljava/lang/String;", (runtime_, args) =>
    runtime_.internString(messageOf(runtime_, args[0]).contentType),
  );
}

export { openMessageConnection };
