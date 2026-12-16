import {
  ClassFile,
  ConstantPool,
  createRuntime,
  Interpreter,
  type MethodInfo,
  type Runtime,
} from "@gausszhou/j2me-cldc";
import type {
  BluetoothBackend,
  HostServices,
  MediaBackend,
  MessagingGateway,
  MessagingGatewayMessage,
  SensorProvider,
} from "@gausszhou/j2me-pal";
import { describe, expect, it } from "vitest";
import {
  DisplayHost,
  decodePng,
  installLcdui,
  readVirtualFile,
  type HostServices as ExportedHostServices,
} from "../src/index.ts";
import { writeVirtualFile } from "../src/FileSystem.ts";

const nativeMethod = (name: string, descriptor: string): MethodInfo => ({
  access: 0x0001 | 0x0100,
  name,
  descriptor,
  attributes: [],
  code: null,
});

function defineListener(
  runtime: Runtime,
  className: string,
  methods: ReadonlyArray<readonly [string, string]>,
  onCall: (runtime: Runtime, method: string, args: readonly number[], record: Record<string, unknown>) => void,
): number {
  runtime.defineCoreClass(
    new ClassFile(className, new Uint8Array(0), {
      minor: 0,
      major: 48,
      accessFlags: 0x0021,
      superName: "java/lang/Object",
      interfaces: [],
      fields: [],
      methods: methods.map(([name, descriptor]) => nativeMethod(name, descriptor)),
      attributes: [],
      constantPool: new ConstantPool([]),
    }),
  );
  for (const [name, descriptor] of methods) {
    runtime.registerNative(className, name, descriptor, (runtime_, args) => {
      const record = runtime_.hostAt<Record<string, unknown>>(args[0]!);
      onCall(runtime_, name, args, record);
      return undefined;
    });
  }
  const handle = runtime.allocateObject(className);
  runtime.setHost(handle, { events: [] as string[] });
  return handle;
}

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
  const caught = (run: () => unknown): string => {
    try {
      run();
      return "none";
    } catch (error) {
      const handle = (error as { handle?: number }).handle ?? 0;
      return handle ? runtime.classNameOf(handle) : String(error);
    }
  };
  return { runtime, host, interpreter, caught };
}

describe("JSR-82 蓝牙 PAL 注入后端", () => {
  it("本地设备、发现事件队列、服务记录与 btspp 流连接", () => {
    const written: number[][] = [];
    const registered: string[] = [];
    const backend: BluetoothBackend = {
      address: "AA:BB:CC:DD:EE:FF",
      friendlyName: "Test Phone",
      powerOn: true,
      deviceClass: { major: 0x0200, minor: 4, service: 1 },
      discoverable: 0x9e8b33,
      devices: [
        { address: "001122334455", friendlyName: "Headset", majorClass: 0x0400, trusted: true },
        { address: "66:77:88:99:AA:BB", friendlyName: "Printer" },
      ],
      services: [
        {
          url: "btspp://001122334455:1;name=SPP",
          deviceAddress: "001122334455",
          serviceClasses: 0x1,
          attributes: [
            { id: 0x0001, value: 0x1101 },
            { id: 0x0100, value: "Serial Port" },
          ],
        },
      ],
      registerService: (record) => registered.push(record.url),
      openConnection: (_url) => ({
        input: Uint8Array.from([0, 0, 0, 0x2a, 0x41]),
        onWrite: (bytes) => written.push([...bytes]),
      }),
      getProperty: (name) => (name === "bluetooth.api.version" ? "1.0" : undefined),
    };
    const { runtime, host, interpreter, caught } = setup({ bluetooth: backend });
    expect(
      interpreter.invokeStatic("javax/bluetooth/LocalDevice", "isPowerOn", "()Z", []),
    ).toBe(1);
    expect(
      interpreter.invokeStatic(
        "javax/bluetooth/LocalDevice",
        "getProperty",
        "(Ljava/lang/String;)Ljava/lang/String;",
        [runtime.internString("bluetooth.api.version")],
      ),
    ).not.toBe(0);
    const local = interpreter.invokeStatic(
      "javax/bluetooth/LocalDevice",
      "getLocalDevice",
      "()Ljavax/bluetooth/LocalDevice;",
      [],
    )!;
    expect(
      interpreter.invokeStatic(
        "javax/bluetooth/LocalDevice",
        "getLocalDevice",
        "()Ljavax/bluetooth/LocalDevice;",
        [],
      ),
    ).toBe(local);
    expect(
      runtime.stringAt(runtime.callVirtual(local, "getFriendlyName", "()Ljava/lang/String;")!),
    ).toBe("Test Phone");
    expect(
      runtime.stringAt(runtime.callVirtual(local, "getBluetoothAddress", "()Ljava/lang/String;")!),
    ).toBe("aabbccddeeff");
    const deviceClass = runtime.callVirtual(local, "getDeviceClass", "()Ljavax/bluetooth/DeviceClass;")!;
    expect(runtime.callVirtual(deviceClass, "getMajorDeviceClass", "()I")).toBe(0x0200);
    expect(runtime.callVirtual(local, "getMode", "()I")).toBe(0x9e8b33);
    expect(runtime.callVirtual(local, "setDiscoverable", "(I)Z", [0])).toBe(1);

    const agent = runtime.callVirtual(local, "getDiscoveryAgent", "()Ljavax/bluetooth/DiscoveryAgent;")!;
    const inquiryListener = defineListener(
      runtime,
      "test/InquiryListener",
      [
        ["deviceDiscovered", "(Ljavax/bluetooth/RemoteDevice;Ljavax/bluetooth/DeviceClass;)V"],
        ["servicesDiscovered", "(I[Ljavax/bluetooth/ServiceRecord;)V"],
        ["serviceSearchCompleted", "(II)V"],
        ["inquiryCompleted", "(I)V"],
      ],
      (runtime_, method, args, record) => {
        const events = record.events as string[];
        if (method === "deviceDiscovered") {
          const remote = args[1]!;
          const cls = args[2]!;
          events.push(
            `device:${runtime_.stringAt(runtime_.callVirtual(remote, "getBluetoothAddress", "()Ljava/lang/String;")!)}:` +
              `${runtime_.stringAt(runtime_.callVirtual(remote, "getFriendlyName", "(Z)Ljava/lang/String;", [1])!)}:` +
              `${runtime_.callVirtual(cls, "getMajorDeviceClass", "()I")}`,
          );
        } else if (method === "servicesDiscovered") {
          const records = runtime_.arrayAt(args[2]!).values;
          const first = records[0]!;
          events.push(
            `services:${args[1]}:${records.length}:` +
              runtime_.stringAt(runtime_.callVirtual(first, "getConnectionURL", "(I)Ljava/lang/String;", [1])!),
          );
          const ids = runtime_.arrayAt(runtime_.callVirtual(first, "getAttributeIDs", "()[I")!).values;
          events.push(`attrs:${ids.join(",")}`);
          const value = runtime_.callVirtual(first, "getAttributeValue", "(I)Ljavax/bluetooth/DataElement;", [0x0100])!;
          events.push(`name:${runtime_.stringAt(runtime_.callVirtual(value, "getValue", "()Ljava/lang/Object;")!)}`);
        } else if (method === "serviceSearchCompleted") {
          events.push(`searchDone:${args[1]}:${args[2]}`);
        } else if (method === "inquiryCompleted") {
          events.push(`inquiryDone:${args[1]}`);
        }
      },
    );
    expect(runtime.callVirtual(agent, "startInquiry", "(ILjavax/bluetooth/DiscoveryListener;)Z", [0x9e8b33, inquiryListener])).toBe(1);
    const inquiryRecord = runtime.hostAt<{ events: string[] }>(inquiryListener);
    expect(inquiryRecord.events).toEqual([]);
    host.dispatchEvents(interpreter);
    expect(inquiryRecord.events).toEqual([
      "device:001122334455:Headset:1024",
      "device:66778899aabb:Printer:0",
      "inquiryDone:0",
    ]);

    const remoteHandle = interpreter.newInstance(
      "javax/bluetooth/RemoteDevice",
      "(Ljava/lang/String;)V",
      [runtime.internString("001122334455")],
    );
    const searchId = runtime.callVirtual(
      agent,
      "searchServices",
      "([ILjavax/bluetooth/RemoteDevice;[Ljavax/bluetooth/UUID;Ljavax/bluetooth/DiscoveryListener;)I",
      [runtime.allocateArray("I", 0), remoteHandle, runtime.allocateArray("Ljavax/bluetooth/UUID;", 0), inquiryListener],
    )!;
    expect(searchId).toBeGreaterThan(0);
    host.dispatchEvents(interpreter);
    expect(inquiryRecord.events).toContain(`services:${searchId}:1:btspp://001122334455:1;name=SPP`);
    expect(inquiryRecord.events).toContain(`searchDone:${searchId}:1`);
    expect(inquiryRecord.events).toContain("attrs:1,256");
    expect(inquiryRecord.events).toContain("name:Serial Port");

    const serviceRecord = interpreter.newInstance(
      "javax/bluetooth/ServiceRecord",
      "(Ljava/lang/String;)V",
      [runtime.internString("btspp://aabbccddeeff:2;name=Local")],
    );
    runtime.callVirtual(local, "addRecord", "(Ljavax/bluetooth/ServiceRecord;)V", [serviceRecord]);
    const recordId = runtime.getField(serviceRecord, "__id");
    void recordId;
    expect(registered).toContain("btspp://aabbccddeeff:2;name=Local");

    const connection = interpreter.invokeStatic(
      "javax/microedition/io/Connector",
      "open",
      "(Ljava/lang/String;)Ljavax/microedition/io/Connection;",
      [runtime.internString("btspp://001122334455:1")],
    )!;
    expect(runtime.isAssignable(runtime.classNameOf(connection), "javax/microedition/io/StreamConnection")).toBe(true);
    const input = runtime.callVirtual(connection, "openInputStream", "()Ljava/io/InputStream;")!;
    expect(runtime.callVirtualValue(input, "read", "()I")).toBe(0);
    const dataInput = runtime.callVirtual(connection, "openDataInputStream", "()Ljava/io/DataInputStream;")!;
    expect(runtime.callVirtual(dataInput, "readInt", "()I")).toBe(0x2a);
    expect(runtime.callVirtual(dataInput, "read", "()I")).toBe(0x41);
    const output = runtime.callVirtual(connection, "openOutputStream", "()Ljava/io/OutputStream;")!;
    const writeBytes = runtime.allocateArray("B", 2);
    runtime.arrayAt(writeBytes).values.splice(0, 2, 0xde, 0xad);
    runtime.callVirtual(output, "write", "([BII)V", [writeBytes, 0, 2]);
    runtime.callVirtual(output, "flush", "()V");
    expect(written).toEqual([[0xde, 0xad]]);
    const dataOutput = runtime.callVirtual(connection, "openDataOutputStream", "()Ljava/io/DataOutputStream;")!;
    runtime.callVirtual(dataOutput, "writeInt", "(I)V", [0x10203040]);
    runtime.callVirtual(dataOutput, "flush", "()V");
    expect(written[written.length - 1]).toEqual([0x10, 0x20, 0x30, 0x40]);
    runtime.callVirtual(connection, "close", "()V");
    expect(caught(() => runtime.callVirtual(connection, "openInputStream", "()Ljava/io/InputStream;"))).toBe(
      "java/io/IOException",
    );
  });

  it("无后端时 btspp:// 抛 ConnectionNotFoundException", () => {
    const { interpreter, runtime, caught } = setup();
    expect(
      caught(() =>
        interpreter.invokeStatic(
          "javax/microedition/io/Connector",
          "open",
          "(Ljava/lang/String;)Ljavax/microedition/io/Connection;",
          [runtime.internString("btspp://001122334455:1")],
        ),
      ),
    ).toBe("javax/microedition/io/ConnectionNotFoundException");
  });
});

describe("JSR-256 传感器 PAL 注入后端", () => {
  it("发现/描述/通道/测量范围与 DataListener 事件队列采样", () => {
    let reading = 0;
    const provider: SensorProvider = {
      sensors: () => [
        {
          url: "sensor:acceleration;context=ambient",
          description: "Accelerometer",
          model: 1,
          quantity: "acceleration",
          context: 1,
          connectionType: 3,
          vendor: "TestVendor",
          latency: 10,
          maxRate: 60,
          channels: [
            {
              name: "axis_x",
              unit: "m/s^2",
              dataType: 1,
              scale: 1000,
              range: { smallest: -20, largest: 20, resolution: 0.01, largestExclusive: true },
            },
            { name: "axis_y", unit: "m/s^2", dataType: 1 },
            { name: "steps", unit: "count", dataType: 2 },
          ],
          poll: () => {
            reading += 1;
            return { timestamp: 1234 + reading, values: { axis_x: 1.5 * reading, axis_y: -2.5, steps: 7 + reading } };
          },
        },
      ],
    };
    const { runtime, host, interpreter, caught } = setup({ sensor: provider });
    const sensors = interpreter.invokeStatic(
      "javax/microedition/sensor/SensorManager",
      "findSensors",
      "(Ljava/lang/String;Ljava/lang/String;)[Ljavax/microedition/sensor/SensorInfo;",
      [runtime.internString("acceleration"), runtime.internString("ambient")],
    )!;
    const infoHandles = runtime.arrayAt(sensors).values;
    expect(infoHandles).toHaveLength(1);
    const info = infoHandles[0]!;
    expect(runtime.stringAt(runtime.callVirtual(info, "getUrl", "()Ljava/lang/String;")!)).toBe(
      "sensor:acceleration;context=ambient",
    );
    expect(runtime.stringAt(runtime.callVirtual(info, "getDescription", "()Ljava/lang/String;")!)).toBe("Accelerometer");
    expect(runtime.callVirtual(info, "getModel", "()I")).toBe(1);
    expect(runtime.stringAt(runtime.callVirtual(info, "getQuantity", "()Ljava/lang/String;")!)).toBe("acceleration");
    expect(runtime.callVirtual(info, "getContext", "()I")).toBe(1);
    expect(runtime.callVirtual(info, "getConnectionType", "()I")).toBe(3);
    expect(runtime.stringAt(runtime.callVirtual(info, "getProperty", "(I)Ljava/lang/String;", [4])!)).toBe("TestVendor");
    expect(runtime.callVirtual(info, "getProperty", "(I)Ljava/lang/String;", [1])).not.toBe(0);
    expect(runtime.callVirtual(info, "checkSensorChannel", "(I)Z", [2])).toBe(1);
    expect(runtime.callVirtual(info, "checkSensorChannel", "(I)Z", [3])).toBe(0);
    expect(
      interpreter.invokeStatic(
        "javax/microedition/sensor/SensorManager",
        "isSensorUrl",
        "(Ljava/lang/String;Ljavax/microedition/sensor/SensorInfo;)Z",
        [runtime.internString("sensor:acceleration;context=ambient"), info],
      ),
    ).toBe(1);
    expect(
      interpreter.invokeStatic(
        "javax/microedition/sensor/SensorManager",
        "isSensorUrl",
        "(Ljava/lang/String;Ljavax/microedition/sensor/SensorInfo;)Z",
        [runtime.internString("sensor:acceleration;context=user"), info],
      ),
    ).toBe(0);
    expect(
      runtime.arrayAt(runtime.callVirtual(info, "getChannelInfos", "()[Ljavax/microedition/sensor/ChannelInfo;")!).values,
    ).toHaveLength(3);

    const connection = interpreter.invokeStatic(
      "javax/microedition/sensor/SensorManager",
      "getSensor",
      "(Ljava/lang/String;)Ljavax/microedition/sensor/SensorConnection;",
      [runtime.internString("sensor:acceleration;context=ambient")],
    )!;
    expect(connection).not.toBe(0);
    expect(runtime.callVirtual(connection, "getChannelNames", "()[Ljava/lang/String;")!).not.toBe(0);
    const names = runtime.arrayAt(runtime.callVirtual(connection, "getChannelNames", "()[Ljava/lang/String;")!).values.map(
      (handle) => runtime.stringAt(handle),
    );
    expect(names).toEqual(["axis_x", "axis_y", "steps"]);
    const channels = runtime.arrayAt(runtime.callVirtual(connection, "getChannels", "()[Ljavax/microedition/sensor/ChannelInfo;")!).values;
    const firstChannel = channels[0]!;
    expect(runtime.stringAt(runtime.callVirtual(firstChannel, "getName", "()Ljava/lang/String;")!)).toBe("axis_x");
    expect(runtime.stringAt(runtime.callVirtual(firstChannel, "getUnit", "()Ljava/lang/String;")!)).toBe("m/s^2");
    expect(runtime.callVirtual(firstChannel, "getDataType", "()I")).toBe(1);
    expect(runtime.callVirtual(firstChannel, "getScale", "()I")).toBe(1000);
    expect(runtime.callVirtual(firstChannel, "getSensorInfo", "()Ljavax/microedition/sensor/SensorInfo;")).toBe(info);
    const ranges = runtime.arrayAt(
      runtime.callVirtual(firstChannel, "getMeasurementRanges", "()[Ljavax/microedition/sensor/MeasurementRange;")!,
    ).values;
    expect(ranges).toHaveLength(1);
    expect(runtime.callVirtual(ranges[0]!, "getSmallestValue", "()D")).toBe(-20);
    expect(runtime.callVirtual(ranges[0]!, "getLargestValue", "()D")).toBe(20);
    expect(runtime.callVirtual(ranges[0]!, "isLargestValueExclusive", "()Z")).toBe(1);
    expect(runtime.callVirtual(connection, "getChannel", "(Ljava/lang/String;)Ljavax/microedition/sensor/ChannelInfo;", [runtime.internString("steps")])).toBe(channels[2]);

    const listener = defineListener(
      runtime,
      "test/DataListenerImpl",
      [["dataReceived", "(Ljavax/microedition/sensor/SensorConnection;Ljavax/microedition/sensor/Data;Z)V"]],
      (runtime_, _method, args, record) => {
        const events = record.events as string[];
        const data = args[2]!;
        const axisX = runtime_.arrayAt(runtime_.callVirtual(data, "getDoubleValues", "(I)[D", [0])!).values[0];
        const steps = runtime_.arrayAt(runtime_.callVirtual(data, "getIntValues", "(I)[I", [2])!).values[0];
        events.push(
          `${runtime_.callVirtual(data, "getTimestamp", "()J")}:${axisX}:${steps}:` +
            `${runtime_.callVirtual(data, "getSequenceNumber", "()I")}:${runtime_.callVirtual(data, "isValid", "()Z")}:${args[3]}`,
        );
      },
    );
    runtime.callVirtual(connection, "setDataListener", "(Ljavax/microedition/sensor/DataListener;I)V", [listener, 8]);
    expect(runtime.callVirtual(connection, "getBufferSize", "()I")).toBe(8);
    runtime.callVirtual(connection, "start", "()V");
    const record = runtime.hostAt<{ events: string[] }>(listener);
    expect(record.events).toEqual([]);
    host.dispatchEvents(interpreter);
    expect(record.events).toEqual(["1235:1.5:8:1:1:1"]);
    runtime.callVirtual(connection, "stop", "()V");
    host.dispatchEvents(interpreter);
    expect(record.events).toHaveLength(1);
    runtime.callVirtual(connection, "start", "()V");
    host.dispatchEvents(interpreter);
    expect(record.events).toHaveLength(2);
    runtime.callVirtual(connection, "close", "()V");
    expect(caught(() => runtime.callVirtual(connection, "getBufferSize", "()I"))).toBe("java/io/IOException");
  });
});

describe("JSR-120/205 WMA 宿主消息网关", () => {
  it("发送/接收经 PAL MessagingGateway，监听器走事件队列", () => {
    const sent: MessagingGatewayMessage[] = [];
    const inbox: MessagingGatewayMessage[] = [];
    let failSend = false;
    const gateway: MessagingGateway = {
      send: (message) => {
        if (failSend) throw new Error("network down");
        sent.push(message);
      },
      receive: () => inbox.shift(),
    };
    const { runtime, host, interpreter, caught } = setup({ messaging: gateway });
    const conn = interpreter.invokeStatic(
      "javax/microedition/io/Connector",
      "open",
      "(Ljava/lang/String;)Ljavax/microedition/io/Connection;",
      [runtime.internString("sms://+12345")],
    )!;
    const listener = defineListener(
      runtime,
      "test/MessageListenerImpl",
      [["notifyIncomingMessage", "(Ljavax/wireless/messaging/MessageConnection;)V"]],
      (_runtime, _method, args, record) => {
        (record.events as string[]).push(`message:${args[1]}`);
      },
    );
    runtime.callVirtual(conn, "setMessageListener", "(Ljavax/wireless/messaging/MessageListener;)V", [listener]);
    const text = runtime.callVirtual(conn, "newMessage", "(Ljava/lang/String;)Ljavax/wireless/messaging/Message;", [runtime.internString("text")])!;
    runtime.callVirtual(text, "setPayloadText", "(Ljava/lang/String;)V", [runtime.internString("hello")]);
    runtime.callVirtual(conn, "send", "(Ljavax/wireless/messaging/Message;)V", [text]);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({ address: "sms://+12345", type: "text", text: "hello" });

    failSend = true;
    expect(caught(() => runtime.callVirtual(conn, "send", "(Ljavax/wireless/messaging/Message;)V", [text]))).toBe(
      "java/io/IOException",
    );
    failSend = false;

    inbox.push({ address: "sms://+12345", type: "text", text: "incoming", timestamp: 99 });
    host.dispatchEvents(interpreter);
    const record = runtime.hostAt<{ events: string[] }>(listener);
    expect(record.events).toEqual([`message:${conn}`]);
    const received = runtime.callVirtual(conn, "receive", "()Ljavax/wireless/messaging/Message;")!;
    expect(runtime.stringAt(runtime.callVirtual(received, "getPayloadText", "()Ljava/lang/String;")!)).toBe("incoming");
    expect(runtime.callVirtual(received, "getTimestamp", "()J")).toBe(99);

    inbox.push({ address: "sms://+12345", type: "binary", payload: Uint8Array.from([7, 8]) });
    const binary = runtime.callVirtual(conn, "receive", "()Ljavax/wireless/messaging/Message;")!;
    expect(runtime.arrayAt(runtime.callVirtual(binary, "getPayloadData", "()[B")!).values).toEqual([7, 8]);
    expect(
      interpreter.invokeStatic("java/lang/System", "getProperty", "(Ljava/lang/String;)Ljava/lang/String;", [
        runtime.internString("microedition.wireless.messaging.sms"),
      ]),
    ).not.toBe(0);
  });

  it("MultipartMessage 经 MessagingGateway 透传 parts/subject/header 并与 receive 还原", () => {
    const sent: MessagingGatewayMessage[] = [];
    const inbox: MessagingGatewayMessage[] = [];
    const gateway: MessagingGateway = {
      send: (message) => sent.push(message),
      receive: () => inbox.shift(),
    };
    const { runtime, interpreter } = setup({ messaging: gateway });
    const bytes = (values: number[]) => {
      const handle = runtime.allocateArray("B", values.length);
      runtime.arrayAt(handle).values.splice(0, values.length, ...values);
      return handle;
    };
    const conn = interpreter.invokeStatic(
      "javax/microedition/io/Connector",
      "open",
      "(Ljava/lang/String;)Ljavax/microedition/io/Connection;",
      [runtime.internString("sms://+12345")],
    )!;
    const multipart = runtime.callVirtual(
      conn,
      "newMessage",
      "(Ljava/lang/String;)Ljavax/wireless/messaging/Message;",
      [runtime.internString("multipart")],
    )!;
    expect(runtime.classNameOf(multipart)).toBe("javax/wireless/messaging/MultipartMessage");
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
        bytes([65, 66, 67]),
      ],
    );
    runtime.callVirtual(part, "addHeader", "(Ljava/lang/String;Ljava/lang/String;)V", [
      runtime.internString("X-Part"),
      runtime.internString("p"),
    ]);
    runtime.callVirtual(multipart, "addPart", "(Ljavax/wireless/messaging/MessagePart;)V", [part]);
    runtime.callVirtual(conn, "send", "(Ljavax/wireless/messaging/Message;)V", [multipart]);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      address: "sms://+12345",
      type: "multipart",
      subject: "Report",
      contentType: "multipart/mixed",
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

    inbox.push({
      address: "sms://+12345",
      type: "multipart",
      subject: "Incoming",
      contentType: "multipart/related",
      headers: { "X-From": "remote" },
      parts: [
        {
          contentID: "<in1>",
          contentLocation: "in/1",
          contentType: "image/png",
          data: Uint8Array.from([1, 2]),
          headers: { "X-Part-In": "q" },
        },
      ],
    });
    const received = runtime.callVirtual(conn, "receive", "()Ljavax/wireless/messaging/Message;")!;
    expect(runtime.classNameOf(received)).toBe("javax/wireless/messaging/MultipartMessage");
    expect(runtime.stringAt(runtime.callVirtual(received, "getSubject", "()Ljava/lang/String;")!)).toBe("Incoming");
    expect(runtime.stringAt(runtime.callVirtual(received, "getContentType", "()Ljava/lang/String;")!)).toBe(
      "multipart/related",
    );
    expect(
      runtime.stringAt(
        runtime.callVirtual(received, "getHeader", "(Ljava/lang/String;)Ljava/lang/String;", [
          runtime.internString("x-from"),
        ])!,
      ),
    ).toBe("remote");
    const parts = runtime.arrayAt(runtime.callVirtual(received, "getParts", "()[Ljavax/wireless/messaging/MessagePart;")!).values;
    expect(parts).toHaveLength(1);
    const receivedPart = parts[0]!;
    expect(
      runtime.stringAt(runtime.callVirtual(receivedPart, "getContentID", "()Ljava/lang/String;")!),
    ).toBe("<in1>");
    expect(
      runtime.stringAt(runtime.callVirtual(receivedPart, "getContentLocation", "()Ljava/lang/String;")!),
    ).toBe("in/1");
    expect(
      runtime.stringAt(runtime.callVirtual(receivedPart, "getContentType", "()Ljava/lang/String;")!),
    ).toBe("image/png");
    expect(runtime.arrayAt(runtime.callVirtual(receivedPart, "getContent", "()[B")!).values).toEqual([1, 2]);
    expect(
      runtime.stringAt(
        runtime.callVirtual(receivedPart, "getHeader", "(Ljava/lang/String;)Ljava/lang/String;", [
          runtime.internString("x-part-in"),
        ])!,
      ),
    ).toBe("q");
  });
});

describe("MMAPI 视频/录制宿主后端", () => {
  it("VideoControl 源尺寸与 PNG/宿主截图，RecordControl 写入流/虚拟盘", () => {
    const framePixels = new Uint8ClampedArray([
      255, 0, 0, 255, 0, 255, 0, 255,
      0, 0, 255, 255, 255, 255, 255, 255,
    ]);
    const recordedStarts: string[] = [];
    const recordedStops: string[] = [];
    let backendRecording = true;
    const media: MediaBackend = {
      videoFrame: (locator, type) =>
        locator.endsWith(".3gp") || type.startsWith("video/")
          ? { width: 2, height: 2, pixels: framePixels }
          : undefined,
      videoSnapshot: (_locator, _type, imageType) =>
        imageType === "jpeg" ? Uint8Array.from([0xff, 0xd8, 0xff, 0xd9]) : undefined,
      startRecording: (info) => recordedStarts.push(`${info.locator}:${info.contentType}`),
      stopRecording: (info) => {
        recordedStops.push(`${info.locator}:${info.sizeLimit}`);
        return backendRecording ? Uint8Array.from([9, 8, 7]) : undefined;
      },
    };
    const { runtime, interpreter, caught } = setup({ media });
    runtime.loadProgram({
      classes: { names: () => [], get: () => { throw new Error("no classes"); } },
      resources: {
        has: (path) => path === "clips/video.3gp",
        read: () => new Uint8Array([1, 2, 3]),
      },
    });
    const videoPlayer = interpreter.invokeStatic(
      "javax/microedition/media/Manager",
      "createPlayer",
      "(Ljava/lang/String;)Ljavax/microedition/media/Player;",
      [runtime.internString("resource://clips/video.3gp")],
    )!;
    expect(runtime.stringAt(runtime.callVirtual(videoPlayer, "getContentType", "()Ljava/lang/String;")!)).toBe("video/3gpp");
    const video = runtime.callVirtual(
      videoPlayer,
      "getControl",
      "(Ljava/lang/String;)Ljavax/microedition/media/Control;",
      [runtime.internString("VideoControl")],
    )!;
    expect(runtime.callVirtual(video, "getSourceWidth", "()I")).toBe(2);
    expect(runtime.callVirtual(video, "getSourceHeight", "()I")).toBe(2);
    const snapshot = runtime.arrayAt(
      runtime.callVirtual(video, "getSnapshot", "(Ljava/lang/String;)[B", [runtime.internString("png")])!,
    ).values;
    const png = decodePng(Uint8Array.from(snapshot, (value) => value & 0xff));
    expect([png.width, png.height]).toEqual([2, 2]);
    expect([...png.pixels.slice(0, 4)]).toEqual([255, 0, 0, 255]);
    expect([...png.pixels.slice(4, 8)]).toEqual([0, 255, 0, 255]);
    const jpeg = runtime.arrayAt(
      runtime.callVirtual(video, "getSnapshot", "(Ljava/lang/String;)[B", [runtime.internString("jpeg")])!,
    ).values;
    expect(jpeg).toEqual([0xff, 0xd8, 0xff, 0xd9]);
    expect(
      caught(() =>
        runtime.callVirtual(video, "getSnapshot", "(Ljava/lang/String;)[B", [runtime.internString("gif")]),
      ),
    ).toBe("javax/microedition/media/MediaException");

    // 录制：宿主后端返回的字节按 sizeLimit 截断并写入虚拟盘文件。
    const record = runtime.callVirtual(
      videoPlayer,
      "getControl",
      "(Ljava/lang/String;)Ljavax/microedition/media/Control;",
      [runtime.internString("RecordControl")],
    )!;
    runtime.callVirtual(record, "setRecordSizeLimit", "(I)I", [2]);
    runtime.callVirtual(record, "setRecordLocation", "(Ljava/lang/String;)V", [runtime.internString("file:///clip.dat")]);
    runtime.callVirtual(record, "startRecord", "()V");
    runtime.callVirtual(record, "stopRecord", "()V");
    runtime.callVirtual(record, "commit", "()V");
    expect(recordedStarts).toEqual(["resource://clips/video.3gp:video/3gpp"]);
    expect(recordedStops).toEqual(["resource://clips/video.3gp:2"]);
    expect([...readVirtualFile(runtime, "/clip.dat")!]).toEqual([9, 8]);

    // 没有视频帧时仍保留 WAV 源数据回退，并可通过 setRecordStream 写出。
    const wav = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4]);
    writeVirtualFile(runtime, "/source.wav", wav);
    const audioPlayer = interpreter.invokeStatic(
      "javax/microedition/media/Manager",
      "createPlayer",
      "(Ljava/lang/String;)Ljavax/microedition/media/Player;",
      [runtime.internString("file:///source.wav")],
    )!;
    const audioRecord = runtime.callVirtual(
      audioPlayer,
      "getControl",
      "(Ljava/lang/String;)Ljavax/microedition/media/Control;",
      [runtime.internString("RecordControl")],
    )!;
    backendRecording = false;
    const stream = interpreter.newInstance("java/io/ByteArrayOutputStream", "()V", []);
    runtime.callVirtual(audioRecord, "setRecordStream", "(Ljava/io/OutputStream;)V", [stream]);
    runtime.callVirtual(audioRecord, "startRecord", "()V");
    runtime.callVirtual(audioRecord, "stopRecord", "()V");
    runtime.callVirtual(audioRecord, "commit", "()V");
    const output = runtime.arrayAt(runtime.callVirtual(stream, "toByteArray", "()[B")!).values;
    expect(output).toEqual([...wav]);
  });

  it("MediaBackend.videoDurationMs 提供视频时长，并按 setLoopCount 发循环事件", () => {
    const framePixels = new Uint8ClampedArray([
      255, 0, 0, 255, 0, 255, 0, 255,
      0, 0, 255, 255, 255, 255, 255, 255,
    ]);
    const media: MediaBackend = {
      videoFrame: () => ({ width: 2, height: 2, pixels: framePixels }),
      videoDurationMs: (locator, type) =>
        locator.endsWith(".3gp") || type.startsWith("video/") ? 40 : undefined,
    };
    const { runtime, host, interpreter } = setup({ media });
    runtime.loadProgram({
      classes: { names: () => [], get: () => { throw new Error("no classes"); } },
      resources: {
        has: (path) => path === "clips/video.3gp",
        read: () => new Uint8Array([1, 2, 3]),
      },
    });
    const player = interpreter.invokeStatic(
      "javax/microedition/media/Manager",
      "createPlayer",
      "(Ljava/lang/String;)Ljavax/microedition/media/Player;",
      [runtime.internString("resource://clips/video.3gp")],
    )!;
    expect(runtime.callVirtual(player, "getDuration", "()J")).toBe(40);
    const listener = defineListener(
      runtime,
      "VideoLoopListener",
      [["playerUpdate", "(Ljavax/microedition/media/Player;Ljava/lang/String;Ljava/lang/Object;)V"]],
      (runtime_, _method, args, record) => {
        (record.events as string[]).push(runtime_.stringAt(args[2]!));
      },
    );
    runtime.callVirtual(
      player,
      "addPlayerListener",
      "(Ljavax/microedition/media/PlayerListener;)V",
      [listener],
    );
    runtime.callVirtual(player, "setLoopCount", "(I)V", [2]);
    const now = Date.now;
    let clock = 3_000;
    Date.now = () => clock;
    try {
      runtime.callVirtual(player, "start", "()V");
      host.dispatchEvents(interpreter);
      expect(runtime.hostAt<{ events: string[] }>(listener).events).toEqual(["started"]);
      clock = 3_041;
      host.dispatchEvents(interpreter);
      expect(runtime.hostAt<{ events: string[] }>(listener).events).toEqual([
        "started", "endOfMedia", "started",
      ]);
      expect(runtime.callVirtual(player, "getState", "()I")).toBe(400);
      clock = 3_081;
      host.dispatchEvents(interpreter);
      expect(runtime.hostAt<{ events: string[] }>(listener).events).toEqual([
        "started", "endOfMedia", "started", "endOfMedia",
      ]);
      expect(runtime.callVirtual(player, "getState", "()I")).toBe(300);
    } finally {
      Date.now = now;
    }
  });

  it("VideoControl USE_DIRECT_VIDEO 将宿主帧按位置/尺寸/全屏绘制到显示缓冲并持续重绘", () => {
    const framePixels = new Uint8ClampedArray([
      255, 0, 0, 255, 0, 255, 0, 255,
      0, 0, 255, 255, 255, 255, 255, 255,
    ]);
    const media: MediaBackend = {
      videoFrame: () => ({ width: 2, height: 2, pixels: framePixels }),
    };
    const { runtime, host, interpreter } = setup({ media });
    runtime.loadProgram({
      classes: { names: () => [], get: () => { throw new Error("no classes"); } },
      resources: {
        has: (path) => path === "clips/video.3gp",
        read: () => new Uint8Array([1, 2, 3]),
      },
    });
    const canvas = defineListener(
      runtime,
      "test/VideoCanvas",
      [["paint", "(Ljavax/microedition/lcdui/Graphics;)V"]],
      () => undefined,
    );
    host.current = canvas;
    const player = interpreter.invokeStatic(
      "javax/microedition/media/Manager",
      "createPlayer",
      "(Ljava/lang/String;)Ljavax/microedition/media/Player;",
      [runtime.internString("resource://clips/video.3gp")],
    )!;
    const video = runtime.callVirtual(
      player,
      "getControl",
      "(Ljava/lang/String;)Ljavax/microedition/media/Control;",
      [runtime.internString("VideoControl")],
    )!;
    runtime.callVirtual(video, "initDisplayMode", "(ILjava/lang/Object;)Ljava/lang/Object;", [1, canvas]);
    runtime.callVirtual(video, "setDisplayLocation", "(II)V", [4, 6]);
    runtime.callVirtual(video, "setDisplaySize", "(II)V", [8, 4]);
    runtime.callVirtual(video, "setVisible", "(Z)V", [1]);
    runtime.callVirtual(player, "start", "()V");
    const pixelAt = (x: number, y: number) => {
      const index = (y * host.surface.width + x) * 4;
      return [...host.surface.pixels.slice(index, index + 4)];
    };
    expect(host.render(interpreter)).toBe(true);
    expect(pixelAt(4, 6)).toEqual([255, 0, 0, 255]);
    expect(pixelAt(10, 6)).toEqual([0, 255, 0, 255]);
    expect(pixelAt(4, 8)).toEqual([0, 0, 255, 255]);
    expect(pixelAt(11, 9)).toEqual([255, 255, 255, 255]);
    expect(pixelAt(3, 6)).toEqual([0, 0, 0, 0]);
    // 播放器处于 STARTED 且视频可见时，宿主下一拍仍需继续重绘。
    expect(host.repaintRequested).toBe(true);

    runtime.callVirtual(video, "setDisplayFullScreen", "(Z)V", [1]);
    expect(host.render(interpreter)).toBe(true);
    expect(pixelAt(0, 0)).toEqual([255, 0, 0, 255]);
    expect(pixelAt(239, 0)).toEqual([0, 255, 0, 255]);
    expect(pixelAt(0, 319)).toEqual([0, 0, 255, 255]);

    runtime.callVirtual(player, "stop", "()V");
    expect(host.render(interpreter)).toBe(true);
    expect(host.repaintRequested).toBe(false);
  });
});

void (null as unknown as ExportedHostServices);
