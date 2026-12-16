import {
  ClassFile,
  ConstantPool,
  JavaException,
  type MethodInfo,
  type Runtime,
} from "@gausszhou/j2me-cldc";
import { installFileConnection, openFileConnection } from "./FileConnection.ts";
import { attachVirtualFileStorage } from "./FileSystem.ts";
import { installWirelessMessaging, openMessageConnection } from "./WirelessMessaging.ts";
import { openBluetoothConnection } from "./Bluetooth.ts";
import type { FileStorage, MessagingGateway } from "@gausszhou/j2me-pal";

/**
 * `javax.microedition.io` 的最小实现。
 *
 * 按 ADR-0001 的决定，网络能力**只做形状**：接口类都存在、方法签名齐全，
 * 但 `Connector.open` 立即以 `ConnectionNotFoundException` 失败。
 *
 * 这样做的价值：大量 MIDlet 在 `static {}` 或启动时就会引用这些类/字段
 * （哪怕是 `if (false)` 分支），只要类不存在就直接「找不到类」崩掉；
 * 有形状之后它们能正常走到「连接失败」的分支里，游戏至少能继续跑单机部分。
 */

const CONNECTOR = "javax/microedition/io/Connector";

/** MIDP 里这些 Connection 子接口都只有方法、没有实现，先声明成抽象接口。 */
const INTERFACES: ReadonlyArray<[string, string, ReadonlyArray<[string, string]>]> = [
  ["javax/microedition/io/Connection", "java/lang/Object", [["close", "()V"]]],
  ["javax/microedition/io/InputConnection", "javax/microedition/io/Connection", [
    ["openInputStream", "()Ljava/io/InputStream;"],
    ["openDataInputStream", "()Ljava/io/DataInputStream;"],
  ]],
  ["javax/microedition/io/OutputConnection", "javax/microedition/io/Connection", [
    ["openOutputStream", "()Ljava/io/OutputStream;"],
    ["openDataOutputStream", "()Ljava/io/DataOutputStream;"],
  ]],
  ["javax/microedition/io/StreamConnection", "javax/microedition/io/InputConnection", []],
  ["javax/microedition/io/ContentConnection", "javax/microedition/io/StreamConnection", [
    ["getType", "()Ljava/lang/String;"],
    ["getEncoding", "()Ljava/lang/String;"],
    ["getLength", "()J"],
  ]],
  ["javax/microedition/io/HttpConnection", "javax/microedition/io/ContentConnection", [
    ["openOutputStream", "()Ljava/io/OutputStream;"],
    ["openInputStream", "()Ljava/io/InputStream;"],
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
    ["getDate", "()J"],
    ["getExpiration", "()J"],
    ["getLastModified", "()J"],
  ]],
  ["javax/microedition/io/DatagramConnection", "javax/microedition/io/Connection", [
    ["newDatagram", "([BI)Ljavax/microedition/io/Datagram;"],
    ["receive", "(Ljavax/microedition/io/Datagram;)V"],
    ["send", "(Ljavax/microedition/io/Datagram;)V"],
  ]],
  ["javax/microedition/io/Datagram", "java/lang/Object", [
    ["getAddress", "()Ljava/lang/String;"],
    ["getData", "()[B"],
    ["getLength", "()I"],
    ["getOffset", "()I"],
    ["setAddress", "(Ljava/lang/String;)V"],
    ["setData", "([BII)V"],
    ["setLength", "(I)V"],
  ]],
];

function abstractMethod(name: string, descriptor: string): MethodInfo {
  return { access: 0x0401, name, descriptor, attributes: [], code: null };
}

function interfaceClass(name: string, superName: string, methods: ReadonlyArray<[string, string]>): ClassFile {
  return new ClassFile(name, new Uint8Array(0), {
    minor: 0,
    major: 48,
    accessFlags: 0x0601, // PUBLIC | INTERFACE | ABSTRACT
    superName,
    interfaces: [],
    fields: [],
    methods: methods.map(([methodName, descriptor]) => abstractMethod(methodName, descriptor)),
    attributes: [],
    constantPool: new ConstantPool([]),
  });
}

export function installIo(
  runtime: Runtime,
  fileStorage?: FileStorage,
  fileStorageName?: string,
  messaging?: MessagingGateway,
): void {
  installFileConnection(runtime);
  if (fileStorage) attachVirtualFileStorage(runtime, fileStorage, fileStorageName);
  installWirelessMessaging(runtime, messaging);
  for (const [name, superName, methods] of INTERFACES) {
    if (runtime.getClass(name)) continue;
    runtime.defineCoreClass(interfaceClass(name, superName, methods));
  }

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
      return dispatch(2, true)(runtime_, args) ?? 0;
    },
  );
}
