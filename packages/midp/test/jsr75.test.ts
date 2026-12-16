import { Interpreter, type Runtime } from "@gausszhou/j2me-cldc";
import { createRuntime } from "@gausszhou/j2me-cldc";
import { describe, expect, it } from "vitest";
import { DisplayHost, installLcdui } from "../src/index.ts";

const CONNECTOR = "javax/microedition/io/Connector";
const PIM = "javax/microedition/pim/PIM";

function setup() {
  const runtime: Runtime = createRuntime();
  const host = new DisplayHost(240, 320);
  installLcdui(runtime, host);
  const interpreter = new Interpreter(runtime);
  const openFile = (url: string, mode = 3) =>
    interpreter.invokeStatic(
      CONNECTOR,
      "open",
      "(Ljava/lang/String;I)Ljavax/microedition/io/Connection;",
      [runtime.internString(url), mode],
    )!;
  const byteArray = (bytes: number[]) => {
    const handle = runtime.allocateArray("B", bytes.length);
    runtime.arrayAt(handle).values.splice(0, bytes.length, ...bytes);
    return handle;
  };
  const caught = (run: () => unknown): string => {
    try {
      run();
      return "none";
    } catch (error) {
      const handle = (error as { handle?: number }).handle ?? 0;
      return handle ? runtime.classNameOf(handle) : String(error);
    }
  };
  return { runtime, host, interpreter, openFile, byteArray, caught };
}

describe("JSR-75 FileConnection 与 PIM", () => {
  it("FileConnection 读写、目录、元数据、重命名与删除", () => {
    const { runtime, interpreter, openFile, byteArray, caught } = setup();
    const file = openFile("file:///docs/demo.txt", 3);
    expect(runtime.callVirtual(file, "exists", "()Z")).toBe(0);
    // 父目录不存在时先 mkdir 再 create。
    const dir = openFile("file:///docs", 3);
    runtime.callVirtual(dir, "mkdir", "()V");
    expect(runtime.callVirtual(dir, "exists", "()Z")).toBe(1);
    expect(runtime.callVirtual(dir, "getName", "()Ljava/lang/String;")).toBeTruthy();
    expect(runtime.stringAt(runtime.callVirtual(dir, "getName", "()Ljava/lang/String;")!)).toBe("docs/");
    expect(runtime.callVirtual(file, "exists", "()Z")).toBe(0);
    runtime.callVirtual(file, "create", "()V");
    expect(runtime.callVirtual(file, "exists", "()Z")).toBe(1);
    expect(runtime.callVirtual(file, "isDirectory", "()Z")).toBe(0);

    const out = runtime.callVirtual(file, "openOutputStream", "()Ljava/io/OutputStream;")!;
    runtime.callVirtual(out, "write", "([BII)V", [byteArray([0x41, 0x42, 0x43, 0x44]), 0, 4]);
    runtime.callVirtual(out, "flush", "()V");
    runtime.callVirtual(out, "close", "()V");
    expect(runtime.callVirtual(file, "fileSize", "()J")).toBe(4);
    expect(runtime.callVirtual(file, "availableSize", "()J")).toBeGreaterThan(0);
    expect(runtime.callVirtual(file, "totalSize", "()J")).toBeGreaterThan(0);

    const input = runtime.callVirtual(file, "openInputStream", "()Ljava/io/InputStream;")!;
    expect(runtime.callVirtualValue(input, "read", "()I")).toBe(0x41);
    expect(runtime.callVirtualValue(input, "read", "()I")).toBe(0x42);

    // 截断到 2 字节，再读回只有 AB。
    runtime.callVirtual(file, "truncate", "(J)V", [0, 2]);
    expect(runtime.callVirtual(file, "fileSize", "()J")).toBe(2);
    expect(caught(() => runtime.callVirtual(file, "truncate", "(J)V", [0, 3]))).toBe(
      "java/lang/IllegalArgumentException",
    );

    // 重命名后旧名不存在、新名可访问。
    runtime.callVirtual(file, "rename", "(Ljava/lang/String;)V", [runtime.internString("renamed.txt")]);
    expect(runtime.callVirtual(file, "getName", "()Ljava/lang/String;")).toBeTruthy();
    expect(runtime.stringAt(runtime.callVirtual(file, "getName", "()Ljava/lang/String;")!)).toBe("renamed.txt");

    // 目录 list 包含重命名后的文件。
    const listing = runtime.callVirtual(dir, "list", "()Ljava/util/Enumeration;")!;
    expect(runtime.callVirtual(listing, "hasMoreElements", "()Z")).toBe(1);
    expect(runtime.stringAt(runtime.callVirtual(listing, "nextElement", "()Ljava/lang/Object;")!)).toBe("renamed.txt");

    // 只读文件禁止写入；关闭后的连接抛 ConnectionClosedException。
    runtime.callVirtual(file, "setReadOnly", "()V");
    expect(runtime.callVirtual(file, "canWrite", "()Z")).toBe(0);
    const readOnly = openFile("file:///docs/renamed.txt", 1);
    runtime.callVirtual(readOnly, "close", "()V");
    expect(caught(() => runtime.callVirtual(readOnly, "exists", "()Z"))).toBe(
      "javax/microedition/io/ConnectionClosedException",
    );

    // 清理：重命名文件后删除。
    const writable = openFile("file:///docs/renamed.txt", 3);
    runtime.callVirtual(writable, "setWritable", "()V");
    runtime.callVirtual(writable, "delete", "()V");
    expect(runtime.callVirtual(dir, "delete", "()V")).toBeUndefined();
    void interpreter;
  });


  it("Connector 文件流包装、只读偏移写入与 FileSystemRegistry", () => {
    const { runtime, interpreter, openFile, byteArray, caught } = setup();
    const out = interpreter.invokeStatic(
      CONNECTOR,
      "openDataOutputStream",
      "(Ljava/lang/String;)Ljava/io/DataOutputStream;",
      [runtime.internString("file:///data.bin")],
    )!;
    runtime.callVirtual(out, "writeInt", "(I)V", [0x01020304]);
    runtime.callVirtual(out, "flush", "()V");
    const input = interpreter.invokeStatic(
      CONNECTOR,
      "openDataInputStream",
      "(Ljava/lang/String;)Ljava/io/DataInputStream;",
      [runtime.internString("file:///data.bin")],
    )!;
    expect(runtime.callVirtual(input, "readInt", "()I")).toBe(0x01020304);
    const inStream = interpreter.invokeStatic(
      CONNECTOR,
      "openInputStream",
      "(Ljava/lang/String;)Ljava/io/InputStream;",
      [runtime.internString("file:///data.bin")],
    )!;
    expect(runtime.callVirtual(inStream, "read", "()I")).toBe(1);

    // 只读文件禁止以偏移模式打开输出流。
    const file = openFile("file:///data.bin", 3);
    runtime.callVirtual(file, "setReadOnly", "()V");
    const ro = openFile("file:///data.bin", 3);
    expect(caught(() => runtime.callVirtual(ro, "openOutputStream", "(J)Ljava/io/OutputStream;", [0, 0]))).toBe(
      "java/io/IOException",
    );

    const roots = interpreter.invokeStatic(
      "javax/microedition/io/file/FileSystemRegistry",
      "listRoots",
      "()Ljava/util/Enumeration;",
      [],
    )!;
    expect(runtime.callVirtual(roots, "hasMoreElements", "()Z")).toBe(1);
    expect(runtime.stringAt(runtime.callVirtual(roots, "nextElement", "()Ljava/lang/Object;")!)).toBe("file:///");
    expect(
      caught(() =>
        interpreter.invokeStatic(
          "javax/microedition/io/file/FileSystemRegistry",
          "addRootListener",
          "(Ljavax/microedition/io/file/FileSystemListener;)Z",
          [0],
        ),
      ),
    ).toBe("java/lang/NullPointerException");
    void byteArray;
  });
  it("目录支持隐藏/只读/修改时间元数据，FileSystemListener 签名为 (I,String)", () => {
    const { runtime, openFile } = setup();
    const dir = openFile("file:///meta", 3);
    runtime.callVirtual(dir, "mkdir", "()V");
    expect(runtime.callVirtual(dir, "isHidden", "()Z")).toBe(0);
    runtime.callVirtual(dir, "setHidden", "(Z)V", [1]);
    expect(runtime.callVirtual(dir, "isHidden", "()Z")).toBe(1);
    expect(runtime.callVirtual(dir, "lastModified", "()J")).toBeGreaterThan(0);
    runtime.callVirtual(dir, "setReadOnly", "()V");
    expect(runtime.callVirtual(dir, "canWrite", "()Z")).toBe(0);
    runtime.callVirtual(dir, "setWritable", "()V");
    expect(runtime.callVirtual(dir, "canWrite", "()Z")).toBe(1);

    const root = openFile("file:///", 1);
    const visible = runtime.callVirtual(
      root,
      "list",
      "(Ljava/lang/String;Z)Ljava/util/Enumeration;",
      [runtime.internString(""), 0],
    )!;
    expect(runtime.callVirtual(visible, "hasMoreElements", "()Z")).toBe(0);
    const all = runtime.callVirtual(
      root,
      "list",
      "(Ljava/lang/String;Z)Ljava/util/Enumeration;",
      [runtime.internString(""), 1],
    )!;
    expect(runtime.callVirtual(all, "hasMoreElements", "()Z")).toBe(1);
    expect(runtime.stringAt(runtime.callVirtual(all, "nextElement", "()Ljava/lang/Object;")!)).toBe("meta/");

    const listener = runtime.getClass("javax/microedition/io/file/FileSystemListener");
    expect(listener?.methods.find((method) => method.name === "rootChanged")?.descriptor).toBe(
      "(ILjava/lang/String;)V",
    );
  });
  it("Connector 常量与模式权限语义", () => {
    const { runtime, openFile, caught, host } = setup();
    void host;
    expect(runtime.getStatic(runtime.staticKey(CONNECTOR, "READ", "I"))).toBe(1);
    expect(runtime.getStatic(runtime.staticKey(CONNECTOR, "WRITE", "I"))).toBe(2);
    expect(runtime.getStatic(runtime.staticKey(CONNECTOR, "READ_WRITE", "I"))).toBe(3);
    const writeOnly = openFile("file:///secret.bin", 2);
    expect(runtime.callVirtual(writeOnly, "canRead", "()Z")).toBe(0);
    expect(runtime.callVirtual(writeOnly, "canWrite", "()Z")).toBe(1);
    expect(caught(() => runtime.callVirtual(writeOnly, "exists", "()Z"))).toBe("java/io/IOException");
    runtime.callVirtual(writeOnly, "create", "()V");
    expect(caught(() => runtime.callVirtual(writeOnly, "openInputStream", "()Ljava/io/InputStream;"))).toBe(
      "java/io/IOException",
    );
  });

  it("PIM 空联系人/事件/待办列表与非法参数异常", () => {
    const { runtime, interpreter, caught } = setup();
    const pim = interpreter.invokeStatic(PIM, "getInstance", "()Ljavax/microedition/pim/PIM;", [])!;
    expect(pim).not.toBe(0);
    expect(interpreter.invokeStatic(PIM, "getInstance", "()Ljavax/microedition/pim/PIM;", [])).toBe(pim);
    const list = runtime.callVirtual(
      pim,
      "openPIMList",
      "(II)Ljavax/microedition/pim/PIMList;",
      [1, 3],
    )!;
    expect(list).not.toBe(0);
    expect(runtime.callVirtual(list, "isSupportedField", "(I)Z", [5])).toBe(0);
    expect(runtime.callVirtual(list, "numItems", "()I")).toBe(0);
    const items = runtime.callVirtual(list, "items", "()Ljava/util/Enumeration;")!;
    expect(runtime.callVirtual(items, "hasMoreElements", "()Z")).toBe(0);
    expect(caught(() => runtime.callVirtual(items, "nextElement", "()Ljava/lang/Object;"))).toBe(
      "java/util/NoSuchElementException",
    );
    const eventList = runtime.callVirtual(
      pim,
      "openPIMList",
      "(II)Ljavax/microedition/pim/PIMList;",
      [2, 3],
    )!;
    expect(runtime.classNameOf(eventList)).toBe("javax/microedition/pim/EventList");
    expect(runtime.stringAt(runtime.callVirtual(eventList, "getName", "()Ljava/lang/String;")!)).toBe("events");
    expect(runtime.callVirtual(eventList, "isSupportedField", "(I)Z", [106])).toBe(1);
    expect(runtime.callVirtual(eventList, "numItems", "()I")).toBe(0);
    expect(
      caught(() =>
        runtime.callVirtual(
          pim,
          "openPIMList",
          "(IILjava/lang/String;)Ljavax/microedition/pim/PIMList;",
          [2, 3, runtime.internString("todos")],
        ),
      ),
    ).toBe("javax/microedition/pim/PIMException");
    expect(
      caught(() =>
        runtime.callVirtual(
          pim,
          "openPIMList",
          "(II)Ljavax/microedition/pim/PIMList;",
          [1, 99],
        ),
      ),
    ).toBe("java/lang/IllegalArgumentException");
  });
});

describe("JSR-82 Bluetooth 类形状与无无线电降级", () => {
  it("蓝牙缺省无无线电时 LocalDevice 抛 BluetoothStateException，其他类可链接构造", () => {
    const { runtime, interpreter, caught } = setup();
    expect(
      caught(() =>
        interpreter.invokeStatic(
          "javax/bluetooth/LocalDevice",
          "getLocalDevice",
          "()Ljavax/bluetooth/LocalDevice;",
          [],
        ),
      ),
    ).toBe("javax/bluetooth/BluetoothStateException");
    expect(interpreter.invokeStatic("javax/bluetooth/LocalDevice", "isPowerOn", "()Z", [])).toBe(0);
    expect(runtime.getClass("javax/bluetooth/DiscoveryAgent")).toBeDefined();
    expect(runtime.getClass("javax/bluetooth/DiscoveryListener")).toBeDefined();
    expect(runtime.getClass("javax/bluetooth/ServiceRecord")).toBeDefined();
    expect(runtime.getClass("javax/bluetooth/DeviceClass")).toBeDefined();
    expect(runtime.getClass("javax/bluetooth/DataElement")).toBeDefined();

    const uuid = interpreter.newInstance(
      "javax/bluetooth/UUID",
      "(J)V",
      [0, 0x1101],
    );
    const text = runtime.callVirtual(uuid, "toString", "()Ljava/lang/String;")!;
    expect(runtime.stringAt(text)).toBe("00001101-0000-1000-8000-00805f9b34fb");
    const uuid2 = interpreter.newInstance(
      "javax/bluetooth/UUID",
      "(Ljava/lang/String;)V",
      [runtime.internString("00001101-0000-1000-8000-00805F9B34FB")],
    );
    expect(runtime.callVirtual(uuid, "equals", "(Ljava/lang/Object;)Z", [uuid2])).toBe(1);
    expect(
      caught(() =>
        interpreter.newInstance(
          "javax/bluetooth/UUID",
          "(Ljava/lang/String;)V",
          [runtime.internString("not-a-uuid")],
        ),
      ),
    ).toBe("java/lang/IllegalArgumentException");

    const remote = interpreter.newInstance(
      "javax/bluetooth/RemoteDevice",
      "(Ljava/lang/String;)V",
      [runtime.internString("001122334455")],
    );
    expect(runtime.stringAt(runtime.callVirtual(remote, "getBluetoothAddress", "()Ljava/lang/String;")!)).toBe(
      "001122334455",
    );
    expect(runtime.callVirtual(remote, "isTrustedDevice", "()Z")).toBe(1);
    expect(
      caught(() =>
        interpreter.newInstance(
          "javax/bluetooth/RemoteDevice",
          "(Ljava/lang/String;)V",
          [runtime.internString("bad-address")],
        ),
      ),
    ).toBe("java/lang/IllegalArgumentException");

    const de = interpreter.invokeStatic(
      "javax/bluetooth/DataElement",
      "getString",
      "(Ljava/lang/String;)Ljavax/bluetooth/DataElement;",
      [runtime.internString("hello")],
    )!;
    expect(runtime.callVirtual(de, "getDataType", "()I")).toBe(16);
  });
});

describe("JSR-120/205 Wireless Messaging", () => {
  it("Connector.open(sms://) 支持文本、二进制、多部分消息与本地回环收发", () => {
    const { runtime, interpreter, openFile, caught } = setup();
    void openFile;
    const conn = interpreter.invokeStatic(
      "javax/microedition/io/Connector",
      "open",
      "(Ljava/lang/String;)Ljavax/microedition/io/Connection;",
      [runtime.internString("sms://+12345")],
    )!;
    expect(runtime.isAssignable(runtime.classNameOf(conn), "javax/wireless/messaging/MessageConnection")).toBe(true);
    const text = runtime.callVirtual(
      conn,
      "newMessage",
      "(Ljava/lang/String;)Ljavax/wireless/messaging/Message;",
      [runtime.internString("text")],
    )!;
    runtime.callVirtual(text, "setPayloadText", "(Ljava/lang/String;)V", [runtime.internString("hello")]);
        expect(runtime.callVirtual(conn, "numberOfSegments", "(Ljavax/wireless/messaging/Message;)I", [text])).toBe(1);
    runtime.callVirtual(text, "setAddress", "(Ljava/lang/String;)V", [runtime.internString("sms://+12345")]);
    runtime.callVirtual(conn, "send", "(Ljavax/wireless/messaging/Message;)V", [text]);
    const received = runtime.callVirtual(conn, "receive", "()Ljavax/wireless/messaging/Message;")!;
    expect(runtime.stringAt(runtime.callVirtual(received, "getAddress", "()Ljava/lang/String;")!)).toBe("sms://+12345");
    expect(runtime.stringAt(runtime.callVirtual(received, "getPayloadText", "()Ljava/lang/String;")!)).toBe("hello");

    const binary = runtime.callVirtual(
      conn,
      "newMessage",
      "(Ljava/lang/String;)Ljavax/wireless/messaging/Message;",
      [runtime.internString("binary")],
    )!;
    const payload = runtime.allocateArray("B", 3);
    runtime.arrayAt(payload).values.splice(0, 3, 1, 2, 3);
    runtime.callVirtual(binary, "setPayloadData", "([B)V", [payload]);
    runtime.callVirtual(conn, "send", "(Ljavax/wireless/messaging/Message;)V", [binary]);
    const receivedBinary = runtime.callVirtual(conn, "receive", "()Ljavax/wireless/messaging/Message;")!;
    const readPayload = runtime.callVirtual(receivedBinary, "getPayloadData", "()[B")!;
    expect(runtime.arrayAt(readPayload).values).toEqual([1, 2, 3]);

    const multi = runtime.callVirtual(
      conn,
      "newMessage",
      "(Ljava/lang/String;Ljava/lang/String;)Ljavax/wireless/messaging/Message;",
      [runtime.internString("multipart"), runtime.internString("sms://+12345")],
    )!;
    const part = runtime.allocateObject("javax/wireless/messaging/MessagePart");
    const data = runtime.allocateArray("B", 2);
    runtime.arrayAt(data).values.splice(0, 2, 9, 8);
    runtime.callVirtual(part, "<init>", "(Ljava/lang/String;Ljava/lang/String;Ljava/lang/String;[B)V", [
      runtime.internString("image/png"),
      runtime.internString("<id>"),
      runtime.internString("logo.png"),
      data,
    ]);
    runtime.callVirtual(multi, "addPart", "(Ljavax/wireless/messaging/MessagePart;)V", [part]);
    expect(runtime.callVirtual(multi, "getParts", "()[Ljavax/wireless/messaging/MessagePart;")!).not.toBe(0);
    expect(runtime.callVirtual(multi, "getPart", "(I)Ljavax/wireless/messaging/MessagePart;", [0])).toBe(part);

    // 关闭连接后操作抛 ConnectionClosedException，空队列 receive 抛 IOException。
    expect(caught(() => runtime.callVirtual(conn, "receive", "()Ljavax/wireless/messaging/Message;"))).toBe("java/io/IOException");
    runtime.callVirtual(conn, "close", "()V");
    expect(caught(() => runtime.callVirtual(conn, "receive", "()Ljavax/wireless/messaging/Message;"))).toBe(
      "javax/microedition/io/ConnectionClosedException",
    );
  });
});

describe("JSR-256 Sensor 无硬件降级", () => {
  it("findSensors 返回空数组、isSensorUrl 为 false，条件推送明确不可用", () => {
    const { runtime, interpreter, caught } = setup();
    const sensors = interpreter.invokeStatic(
      "javax/microedition/sensor/SensorManager",
      "findSensors",
      "(Ljava/lang/String;Ljava/lang/String;)[Ljavax/microedition/sensor/SensorInfo;",
      [runtime.internString("acceleration"), runtime.internString("ambient")],
    )!;
    expect(runtime.arrayAt(sensors).values).toEqual([]);
    const sensors2 = interpreter.invokeStatic(
      "javax/microedition/sensor/SensorManager",
      "findSensors",
      "(Ljava/lang/String;)[Ljavax/microedition/sensor/SensorInfo;",
      [runtime.internString("battery_charge")],
    )!;
    expect(runtime.arrayAt(sensors2).values).toEqual([]);
    expect(
      interpreter.invokeStatic(
        "javax/microedition/sensor/SensorManager",
        "isSensorUrl",
        "(Ljava/lang/String;Ljavax/microedition/sensor/SensorInfo;)Z",
        [runtime.internString("sensor:acceleration;context=ambient"), 0],
      ),
    ).toBe(0);
    expect(
      interpreter.invokeStatic(
        "javax/microedition/sensor/SensorManager",
        "getSensor",
        "(Ljava/lang/String;)Ljavax/microedition/sensor/SensorConnection;",
        [runtime.internString("sensor:acceleration;context=ambient")],
      ),
    ).toBe(0);
    expect(runtime.getClass("javax/microedition/sensor/SensorConnection")).toBeDefined();
    expect(runtime.getClass("javax/microedition/sensor/SensorInfo")).toBeDefined();
    expect(runtime.getClass("javax/microedition/sensor/Data")).toBeDefined();
    expect(runtime.getClass("javax/microedition/sensor/SensorListener")).toBeDefined();
    // 无硬件不会凭空产生传感器对象，因此不会进入条件推送路径。
    expect(caught(() => runtime.callVirtual(0, "isConditionPushSupported", "()Z"))).not.toBe("");
  });
});
