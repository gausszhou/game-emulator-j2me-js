import {
  ClassFile,
  ConstantPool,
  JavaException,
  type FieldInfo,
  type MethodInfo,
  type Runtime,
} from "@gausszhou/j2me-cldc";
import { installFileConnection, openFileConnection } from "./FileConnection.ts";
import { attachVirtualFileStorage } from "./FileSystem.ts";
import { installHttp, openHttpConnection, openHttpStream } from "./Http.ts";
import { installPki } from "./Pki.ts";
import { installWirelessMessaging, openMessageConnection } from "./WirelessMessaging.ts";
import { openBluetoothConnection } from "./Bluetooth.ts";
import type { FileStorage, MessagingGateway, NetworkBackend } from "@gausszhou/j2me-pal";

/**
 * `javax.microedition.io` 的最小实现。
 *
 * 按 ADR-0001（由 ADR-0048 修订）的决定，当前阶段网络能力**只做形状**：
 * 接口类都存在、方法签名与常量齐全，但 `Connector.open` 仍立即以
 * `ConnectionNotFoundException` 失败。真实网络由后续阶段经 PAL 注入，
 * 默认关闭并按套件授权。
 *
 * 这样做的价值：大量 MIDlet 在 `static {}` 或启动时就会引用这些类/字段
 * （哪怕是 `if (false)` 分支），只要类不存在就直接「找不到类」崩掉；
 * 有形状之后它们能正常走到「连接失败」的分支里，游戏至少能继续跑单机部分。
 */

const CONNECTOR = "javax/microedition/io/Connector";

const HTTP_CONNECTION = "javax/microedition/io/HttpConnection";
const SOCKET_CONNECTION = "javax/microedition/io/SocketConnection";

/** MIDP 2.0 `HttpConnection` 的请求方法常量。 */
const HTTP_METHOD_CONSTANTS: ReadonlyArray<readonly [name: string, value: string]> = [
  ["GET", "GET"],
  ["POST", "POST"],
  ["HEAD", "HEAD"],
];

/** MIDP 2.0 `HttpConnection` 的状态码常量。 */
const HTTP_STATUS_CONSTANTS: ReadonlyArray<readonly [name: string, value: number]> = [
  ["HTTP_OK", 200],
  ["HTTP_CREATED", 201],
  ["HTTP_ACCEPTED", 202],
  ["HTTP_NOT_AUTHORITATIVE", 203],
  ["HTTP_NO_CONTENT", 204],
  ["HTTP_RESET", 205],
  ["HTTP_PARTIAL", 206],
  ["HTTP_MULT_CHOICE", 300],
  ["HTTP_MOVED_PERM", 301],
  ["HTTP_MOVED_TEMP", 302],
  ["HTTP_SEE_OTHER", 303],
  ["HTTP_NOT_MODIFIED", 304],
  ["HTTP_USE_PROXY", 305],
  ["HTTP_TEMP_REDIRECT", 307],
  ["HTTP_BAD_REQUEST", 400],
  ["HTTP_UNAUTHORIZED", 401],
  ["HTTP_PAYMENT_REQUIRED", 402],
  ["HTTP_FORBIDDEN", 403],
  ["HTTP_NOT_FOUND", 404],
  ["HTTP_BAD_METHOD", 405],
  ["HTTP_NOT_ACCEPTABLE", 406],
  ["HTTP_PROXY_AUTH", 407],
  ["HTTP_CLIENT_TIMEOUT", 408],
  ["HTTP_CONFLICT", 409],
  ["HTTP_GONE", 410],
  ["HTTP_LENGTH_REQUIRED", 411],
  ["HTTP_PRECON_FAILED", 412],
  ["HTTP_ENTITY_TOO_LARGE", 413],
  ["HTTP_REQ_TOO_LONG", 414],
  ["HTTP_UNSUPPORTED_TYPE", 415],
  ["HTTP_UNSUPPORTED_RANGE", 416],
  ["HTTP_EXPECT_FAILED", 417],
  ["HTTP_INTERNAL_ERROR", 500],
  ["HTTP_NOT_IMPLEMENTED", 501],
  ["HTTP_BAD_GATEWAY", 502],
  ["HTTP_UNAVAILABLE", 503],
  ["HTTP_GATEWAY_TIMEOUT", 504],
  ["HTTP_VERSION", 505],
];

/** MIDP 2.0 `SocketConnection` 选项常量（`byte`）。 */
const SOCKET_OPTION_CONSTANTS: ReadonlyArray<readonly [name: string, value: number]> = [
  ["DELAY", 0],
  ["LINGER", 1],
  ["KEEPALIVE", 2],
  ["RCVBUF", 3],
  ["SNDBUF", 4],
];

function interfaceConstant(name: string, descriptor: string): FieldInfo {
  return { access: 0x0019, name, descriptor, attributes: [] }; // PUBLIC | STATIC | FINAL
}

interface InterfaceSpec {
  readonly name: string;
  readonly superName: string;
  readonly methods: ReadonlyArray<readonly [name: string, descriptor: string]>;
  readonly interfaces?: readonly string[];
  readonly fields?: readonly FieldInfo[];
}

/**
 * MIDP 2.0 `javax.microedition.io` 的接口形状。
 *
 * 网络仍不访问真实设备：这些声明只保证类型关系、方法签名与常量存在，
 * 具体的打开与 I/O 行为由后续阶段的宿主网络后端接入。
 */
const INTERFACES: readonly InterfaceSpec[] = [
  {
    name: "javax/microedition/io/Connection",
    superName: "java/lang/Object",
    methods: [["close", "()V"]],
  },
  {
    name: "javax/microedition/io/InputConnection",
    superName: "javax/microedition/io/Connection",
    methods: [
      ["openInputStream", "()Ljava/io/InputStream;"],
      ["openDataInputStream", "()Ljava/io/DataInputStream;"],
    ],
  },
  {
    name: "javax/microedition/io/OutputConnection",
    superName: "javax/microedition/io/Connection",
    methods: [
      ["openOutputStream", "()Ljava/io/OutputStream;"],
      ["openDataOutputStream", "()Ljava/io/DataOutputStream;"],
    ],
  },
  {
    name: "javax/microedition/io/StreamConnection",
    superName: "javax/microedition/io/InputConnection",
    interfaces: ["javax/microedition/io/OutputConnection"],
    methods: [],
  },
  {
    name: "javax/microedition/io/ContentConnection",
    superName: "javax/microedition/io/StreamConnection",
    methods: [
      ["getType", "()Ljava/lang/String;"],
      ["getEncoding", "()Ljava/lang/String;"],
      ["getLength", "()J"],
    ],
  },
  {
    name: HTTP_CONNECTION,
    superName: "javax/microedition/io/ContentConnection",
    methods: [
      // 旧 MIDlet 的常量池常直接引用 HttpConnection.openInputStream/openOutputStream；
      // 即使规范把它们放在 Input/OutputConnection 上，也保留这两条转发方法。
      ["openInputStream", "()Ljava/io/InputStream;"],
      ["openOutputStream", "()Ljava/io/OutputStream;"],
      ["getURL", "()Ljava/lang/String;"],
      ["getProtocol", "()Ljava/lang/String;"],
      ["getHost", "()Ljava/lang/String;"],
      ["getFile", "()Ljava/lang/String;"],
      ["getRef", "()Ljava/lang/String;"],
      ["getQuery", "()Ljava/lang/String;"],
      ["getPort", "()I"],
      ["getRequestMethod", "()Ljava/lang/String;"],
      ["setRequestMethod", "(Ljava/lang/String;)V"],
      ["getRequestProperty", "(Ljava/lang/String;)Ljava/lang/String;"],
      ["setRequestProperty", "(Ljava/lang/String;Ljava/lang/String;)V"],
      ["getResponseCode", "()I"],
      ["getResponseMessage", "()Ljava/lang/String;"],
      ["getHeaderField", "(Ljava/lang/String;)Ljava/lang/String;"],
      ["getHeaderField", "(I)Ljava/lang/String;"],
      ["getHeaderFieldKey", "(I)Ljava/lang/String;"],
      ["getHeaderFieldDate", "(Ljava/lang/String;J)J"],
      ["getHeaderFieldInt", "(Ljava/lang/String;I)I"],
      ["getDate", "()J"],
      ["getExpiration", "()J"],
      ["getLastModified", "()J"],
    ],
    fields: [
      ...HTTP_METHOD_CONSTANTS.map(([name]) => interfaceConstant(name, "Ljava/lang/String;")),
      ...HTTP_STATUS_CONSTANTS.map(([name]) => interfaceConstant(name, "I")),
    ],
  },
  {
    name: "javax/microedition/io/SecurityInfo",
    superName: "java/lang/Object",
    methods: [
      ["getServerCertificate", "()Ljavax/microedition/pki/Certificate;"],
      ["getProtocolVersion", "()Ljava/lang/String;"],
      ["getProtocolName", "()Ljava/lang/String;"],
      ["getCipherSuite", "()Ljava/lang/String;"],
    ],
  },
  {
    name: "javax/microedition/io/HttpsConnection",
    superName: HTTP_CONNECTION,
    methods: [
      ["getPort", "()I"],
      ["getSecurityInfo", "()Ljavax/microedition/io/SecurityInfo;"],
    ],
  },
  {
    name: "javax/microedition/io/Datagram",
    superName: "java/lang/Object",
    interfaces: ["java/io/DataInput", "java/io/DataOutput"],
    methods: [
      ["getAddress", "()Ljava/lang/String;"],
      ["getData", "()[B"],
      ["getLength", "()I"],
      ["getOffset", "()I"],
      ["setAddress", "(Ljava/lang/String;)V"],
      ["setAddress", "(Ljavax/microedition/io/Datagram;)V"],
      ["setData", "([BII)V"],
      ["setLength", "(I)V"],
      ["reset", "()V"],
    ],
  },
  {
    name: "javax/microedition/io/DatagramConnection",
    superName: "javax/microedition/io/Connection",
    methods: [
      ["newDatagram", "(I)Ljavax/microedition/io/Datagram;"],
      ["newDatagram", "(ILjava/lang/String;)Ljavax/microedition/io/Datagram;"],
      ["newDatagram", "([BI)Ljavax/microedition/io/Datagram;"],
      ["newDatagram", "([BILjava/lang/String;)Ljavax/microedition/io/Datagram;"],
      ["receive", "(Ljavax/microedition/io/Datagram;)V"],
      ["send", "(Ljavax/microedition/io/Datagram;)V"],
      ["getMaximumLength", "()I"],
      ["getNominalLength", "()I"],
    ],
  },
  {
    name: "javax/microedition/io/UDPDatagramConnection",
    superName: "javax/microedition/io/DatagramConnection",
    methods: [
      ["getLocalAddress", "()Ljava/lang/String;"],
      ["getLocalPort", "()I"],
    ],
  },
  {
    name: "javax/microedition/io/StreamConnectionNotifier",
    superName: "javax/microedition/io/Connection",
    methods: [["acceptAndOpen", "()Ljavax/microedition/io/StreamConnection;"]],
  },
  {
    name: "javax/microedition/io/ServerSocketConnection",
    superName: "javax/microedition/io/StreamConnectionNotifier",
    methods: [
      ["getLocalAddress", "()Ljava/lang/String;"],
      ["getLocalPort", "()I"],
    ],
  },
  {
    name: "javax/microedition/io/SocketConnection",
    superName: "javax/microedition/io/StreamConnection",
    methods: [
      ["getAddress", "()Ljava/lang/String;"],
      ["getPort", "()I"],
      ["getLocalAddress", "()Ljava/lang/String;"],
      ["getLocalPort", "()I"],
      ["setSocketOption", "(BI)V"],
      ["getSocketOption", "(B)I"],
    ],
    fields: SOCKET_OPTION_CONSTANTS.map(([name]) => interfaceConstant(name, "B")),
  },
  {
    name: "javax/microedition/io/SecureConnection",
    superName: "javax/microedition/io/SocketConnection",
    methods: [["getSecurityInfo", "()Ljavax/microedition/io/SecurityInfo;"]],
  },
  {
    name: "javax/microedition/io/CommConnection",
    superName: "javax/microedition/io/StreamConnection",
    methods: [
      ["getBaudRate", "()I"],
      ["setBaudRate", "(I)I"],
    ],
  },
];

function abstractMethod(name: string, descriptor: string): MethodInfo {
  return { access: 0x0401, name, descriptor, attributes: [], code: null };
}

function interfaceClass(spec: InterfaceSpec): ClassFile {
  return new ClassFile(spec.name, new Uint8Array(0), {
    minor: 0,
    major: 48,
    accessFlags: 0x0601, // PUBLIC | INTERFACE | ABSTRACT
    superName: spec.superName,
    interfaces: spec.interfaces ?? [],
    fields: spec.fields ?? [],
    methods: spec.methods.map(([methodName, descriptor]) => abstractMethod(methodName, descriptor)),
    attributes: [],
    constantPool: new ConstantPool([]),
  });
}

export function installIo(
  runtime: Runtime,
  fileStorage?: FileStorage,
  fileStorageName?: string,
  messaging?: MessagingGateway,
  network?: NetworkBackend,
): void {
  installPki(runtime);
  installFileConnection(runtime);
  if (fileStorage) attachVirtualFileStorage(runtime, fileStorage, fileStorageName);
  installWirelessMessaging(runtime, messaging);
  for (const spec of INTERFACES) {
    if (runtime.getClass(spec.name)) continue;
    runtime.defineCoreClass(interfaceClass(spec));
  }
  for (const [name, value] of HTTP_METHOD_CONSTANTS) {
    runtime.setStatic(
      runtime.staticKey(HTTP_CONNECTION, name, "Ljava/lang/String;"),
      runtime.internString(value),
    );
  }
  for (const [name, value] of HTTP_STATUS_CONSTANTS) {
    runtime.setStatic(runtime.staticKey(HTTP_CONNECTION, name, "I"), value);
  }
  for (const [name, value] of SOCKET_OPTION_CONSTANTS) {
    runtime.setStatic(runtime.staticKey(SOCKET_CONNECTION, name, "B"), value);
  }
  installHttp(runtime, network);

  // ConnectionNotFoundException：Connector.open 失败时抛它。
  const notFound = "javax/microedition/io/ConnectionNotFoundException";
  if (!runtime.getClass(notFound)) {
    runtime.defineCoreClass(
      new ClassFile(notFound, new Uint8Array(0), {
        minor: 0,
        major: 48,
        accessFlags: 0x0001,
        superName: "java/io/IOException",
        interfaces: [],
        fields: [],
        methods: [
          { access: 0x0101, name: "<init>", descriptor: "()V", attributes: [], code: null },
          {
            access: 0x0101,
            name: "<init>",
            descriptor: "(Ljava/lang/String;)V",
            attributes: [],
            code: null,
          },
        ],
        attributes: [],
        constantPool: new ConstantPool([]),
      }),
    );
    runtime.registerNative(notFound, "<init>", "()V", () => undefined);
    runtime.registerNative(notFound, "<init>", "(Ljava/lang/String;)V", (runtime_, args) => {
      runtime_.setField(args[0], "__message", args[1]);
      return undefined;
    });
  }

  const connectorClass = new ClassFile(CONNECTOR, new Uint8Array(0), {
    minor: 0,
    major: 48,
    accessFlags: 0x0031, // PUBLIC | FINAL
    superName: "java/lang/Object",
    interfaces: [],
    fields: [
      { access: 0x0019, name: "READ", descriptor: "I", attributes: [] },
      { access: 0x0019, name: "WRITE", descriptor: "I", attributes: [] },
      { access: 0x0019, name: "READ_WRITE", descriptor: "I", attributes: [] },
    ],
    methods: [
      {
        access: 0x0109,
        name: "open",
        descriptor: "(Ljava/lang/String;)Ljavax/microedition/io/Connection;",
        attributes: [],
        code: null,
      },
      {
        access: 0x0109,
        name: "open",
        descriptor: "(Ljava/lang/String;I)Ljavax/microedition/io/Connection;",
        attributes: [],
        code: null,
      },
      {
        access: 0x0109,
        name: "open",
        descriptor: "(Ljava/lang/String;IZ)Ljavax/microedition/io/Connection;",
        attributes: [],
        code: null,
      },
      {
        access: 0x0109,
        name: "openDataInputStream",
        descriptor: "(Ljava/lang/String;)Ljava/io/DataInputStream;",
        attributes: [],
        code: null,
      },
      {
        access: 0x0109,
        name: "openDataOutputStream",
        descriptor: "(Ljava/lang/String;)Ljava/io/DataOutputStream;",
        attributes: [],
        code: null,
      },
      {
        access: 0x0109,
        name: "openInputStream",
        descriptor: "(Ljava/lang/String;)Ljava/io/InputStream;",
        attributes: [],
        code: null,
      },
      {
        access: 0x0109,
        name: "openOutputStream",
        descriptor: "(Ljava/lang/String;)Ljava/io/OutputStream;",
        attributes: [],
        code: null,
      },
    ],
    attributes: [],
    constantPool: new ConstantPool([]),
  });
  if (!runtime.getClass(CONNECTOR)) runtime.defineCoreClass(connectorClass);
  runtime.setStatic(runtime.staticKey(CONNECTOR, "READ", "I"), 1);
  runtime.setStatic(runtime.staticKey(CONNECTOR, "WRITE", "I"), 2);
  runtime.setStatic(runtime.staticKey(CONNECTOR, "READ_WRITE", "I"), 3);

  /** 统一失败：抛 ConnectionNotFoundException，让 MIDlet 自己的 catch 生效。 */
  const fail = (runtime_: Runtime, args: readonly number[]): never => {
    const url = args[0] === 0 ? "" : (() => {
      try {
        return runtime_.stringAt(args[0]);
      } catch {
        return "";
      }
    })();
    const handle = runtime_.allocateObject(notFound);
    runtime_.setField(handle, "__message", runtime_.internString(`连接不可用：${url}`));
    throw new JavaException(handle);
  };

  const dispatch = (mode: number, fallbackMode = false) =>
    (runtime_: Runtime, args: readonly number[]): number | undefined => {
      const url = args[0] === 0 ? "" : runtime_.stringAt(args[0]);
      const timeouts = !fallbackMode && args.length >= 3 && args[2] !== 0;
      const actualMode = fallbackMode
        ? mode
        : args[1] === 1 || args[1] === 2 || args[1] === 3
          ? args[1]
          : mode;
      if (/^file:\/\//i.test(url)) {
        if (!fallbackMode) return openFileConnection(runtime_, url, actualMode);
        const connection = openFileConnection(runtime_, url, actualMode);
        if (mode === 1) {
          return runtime_.callVirtual(connection, "openInputStream", "(J)Ljava/io/InputStream;", [0, 0]) ?? 0;
        }
        return runtime_.callVirtual(connection, "openOutputStream", "(J)Ljava/io/OutputStream;", [0, 0]) ?? 0;
      }
      if (/^(sms|mms|cbs):\/\//i.test(url)) {
        return openMessageConnection(runtime_, url);
      }
      if (/^btspp:\/\//i.test(url)) {
        const connection = openBluetoothConnection(runtime_, url, actualMode);
        if (connection !== null) return connection;
      }
      if (/^https?:\/\//i.test(url)) {
        if (!network) return fail(runtime_, args);
        if (fallbackMode) {
          return openHttpStream(runtime_, url, mode, timeouts, network, false) ?? 0;
        }
        return openHttpConnection(runtime_, url, actualMode, timeouts, network);
      }
      return fail(runtime_, args);
    };
  runtime.registerNative(
    CONNECTOR,
    "open",
    "(Ljava/lang/String;)Ljavax/microedition/io/Connection;",
    dispatch(3),
  );
  runtime.registerNative(
    CONNECTOR,
    "open",
    "(Ljava/lang/String;I)Ljavax/microedition/io/Connection;",
    dispatch(3),
  );
  runtime.registerNative(
    CONNECTOR,
    "open",
    "(Ljava/lang/String;IZ)Ljavax/microedition/io/Connection;",
    dispatch(3),
  );
  const openFileDataInputStream = (runtime_: Runtime, args: readonly number[]): number => {
    const url = args[0] === 0 ? "" : runtime_.stringAt(args[0]);
    if (/^file:\/\//i.test(url)) {
      const connection = openFileConnection(runtime_, url, 1);
      const stream = runtime_.callVirtual(connection, "openInputStream", "(J)Ljava/io/InputStream;", [0, 0]) ?? 0;
      const data = runtime_.allocateObject("java/io/DataInputStream");
      runtime_.setField(data, "__in", stream);
      return data;
    }
    if (network && /^https?:\/\//i.test(url)) {
      return openHttpStream(runtime_, url, 1, false, network, true) ?? 0;
    }
    return dispatch(1, true)(runtime_, args) ?? 0;
  };
  const openFileDataOutputStream = (runtime_: Runtime, args: readonly number[]): number => {
    const url = args[0] === 0 ? "" : runtime_.stringAt(args[0]);
    if (/^file:\/\//i.test(url)) {
      const connection = openFileConnection(runtime_, url, 2);
      const stream = runtime_.callVirtual(connection, "openOutputStream", "(J)Ljava/io/OutputStream;", [0, 0]) ?? 0;
      const data = runtime_.allocateObject("java/io/DataOutputStream");
      runtime_.setField(data, "__out", stream);
      return data;
    }
    if (network && /^https?:\/\//i.test(url)) {
      return openHttpStream(runtime_, url, 2, false, network, true) ?? 0;
    }
    return dispatch(2, true)(runtime_, args) ?? 0;
  };
  runtime.registerNative(
    CONNECTOR,
    "openDataInputStream",
    "(Ljava/lang/String;)Ljava/io/DataInputStream;",
    openFileDataInputStream,
  );
  runtime.registerNative(
    CONNECTOR,
    "openDataOutputStream",
    "(Ljava/lang/String;)Ljava/io/DataOutputStream;",
    openFileDataOutputStream,
  );
  runtime.registerNative(
    CONNECTOR,
    "openInputStream",
    "(Ljava/lang/String;)Ljava/io/InputStream;",
    (runtime_, args) => {
      const url = args[0] === 0 ? "" : runtime_.stringAt(args[0]);
      if (/^file:\/\//i.test(url)) {
        const connection = openFileConnection(runtime_, url, 1);
        return runtime_.callVirtual(connection, "openInputStream", "(J)Ljava/io/InputStream;", [0, 0]) ?? 0;
      }
      if (network && /^https?:\/\//i.test(url)) {
        return openHttpStream(runtime_, url, 1, false, network, false) ?? 0;
      }
      return dispatch(1, true)(runtime_, args) ?? 0;
    },
  );
  runtime.registerNative(
    CONNECTOR,
    "openOutputStream",
    "(Ljava/lang/String;)Ljava/io/OutputStream;",
    (runtime_, args) => {
      const url = args[0] === 0 ? "" : runtime_.stringAt(args[0]);
      if (/^file:\/\//i.test(url)) {
        const connection = openFileConnection(runtime_, url, 2);
        return runtime_.callVirtual(connection, "openOutputStream", "(J)Ljava/io/OutputStream;", [0, 0]) ?? 0;
      }
      if (network && /^https?:\/\//i.test(url)) {
        return openHttpStream(runtime_, url, 2, false, network, false) ?? 0;
      }
      return dispatch(2, true)(runtime_, args) ?? 0;
    },
  );
}
