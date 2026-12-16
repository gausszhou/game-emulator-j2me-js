import {
  ClassFile,
  ConstantPool,
  JavaException,
  type MethodInfo,
  type Runtime,
} from "@gausszhou/j2me-cldc";

/**
 * JSR-82（Bluetooth）最小实现。
 *
 * 模拟器默认没有蓝牙无线电：`LocalDevice.getLocalDevice()` 按规范抛
 * `BluetoothStateException`，依赖蓝牙探测的 MIDlet 可以走单人/离线分支。
 * 其余发现/服务类保留完整类形状，避免类加载阶段缺类崩溃。
 */
const PUBLIC = 0x0001;
const STATIC = 0x0008;
const FINAL = 0x0010;
const NATIVE = 0x0100;
const ABSTRACT = 0x0400;

const BT_STATE = "javax/bluetooth/BluetoothStateException";
const BT_CONN = "javax/bluetooth/BluetoothConnectionException";
const BT_REG = "javax/bluetooth/ServiceRegistrationException";
const LOCAL_DEVICE = "javax/bluetooth/LocalDevice";
const DISCOVERY_AGENT = "javax/bluetooth/DiscoveryAgent";
const DISCOVERY_LISTENER = "javax/bluetooth/DiscoveryListener";
const REMOTE_DEVICE = "javax/bluetooth/RemoteDevice";
const DEVICE_CLASS = "javax/bluetooth/DeviceClass";
const SERVICE_RECORD = "javax/bluetooth/ServiceRecord";
const UUID = "javax/bluetooth/UUID";
const DATA_ELEMENT = "javax/bluetooth/DataElement";
const CONNECTION = "javax/microedition/io/Connection";

function nativeMethod(name: string, descriptor: string, isStatic = false): MethodInfo {
  return {
    access: PUBLIC | NATIVE | (isStatic ? STATIC : 0),
    name,
    descriptor,
    attributes: [],
    code: null,
  };
}

function abstractMethod(name: string, descriptor: string): MethodInfo {
  return { access: PUBLIC | ABSTRACT, name, descriptor, attributes: [], code: null };
}

function classDef(
  name: string,
  superName: string,
  methods: MethodInfo[],
  fields: Record<string, number> = {},
): ClassFile {
  return new ClassFile(name, new Uint8Array(0), {
    minor: 0,
    major: 48,
    accessFlags: PUBLIC,
    superName,
    interfaces: [],
    fields: Object.keys(fields).map((name) => ({
      access: PUBLIC | STATIC | FINAL,
      name,
      descriptor: "I",
      attributes: [],
    })),
    methods,
    attributes: [],
    constantPool: new ConstantPool([]),
  });
}

function setInts(runtime: Runtime, className: string, values: Record<string, number>): void {
  for (const [name, value] of Object.entries(values)) {
    runtime.setStatic(runtime.staticKey(className, name, "I"), value);
  }
}

function throwJava(runtime: Runtime, className: string, message: string): never {
  const handle = runtime.allocateObject(className);
  runtime.setField(handle, "__message", runtime.internString(message));
  throw new JavaException(handle);
}

const UUID_SPECIAL = {
  BASE: "0000000000001000800000805f9b34fb",
} as const;

function normalizeUuid(text: string): string {
  const clean = text.trim().toLowerCase().replace(/-/g, "");
  if (!/^[0-9a-f]+$/.test(clean) || clean.length > 32) {
    throw new Error(`非法的 UUID：${text}`);
  }
  return clean.padStart(32, "0");
}

function uuidFromLong(value: number): string {
  const short = (value & 0xffffffff) >>> 0;
  return short.toString(16).padStart(8, "0") + UUID_SPECIAL.BASE.slice(8);
}

function uuidToString(uuid: string): string {
  return `${uuid.slice(0, 8)}-${uuid.slice(8, 12)}-${uuid.slice(12, 16)}-${uuid.slice(16, 20)}-${uuid.slice(20)}`;
}

const DISCOVERY_CONSTANTS = {
  NOT_DISCOVERABLE: 0,
  GIAC: 0x9e8b33,
  LIAC: 0x9e8b00,
  PREKNOWN: 1,
  CACHED: 2,
} as const;

const DEVICE_CLASS_CONSTANTS: Record<string, number> = {
  MAJOR_MISCELLANEOUS: 0x0000,
  MAJOR_COMPUTER: 0x0100,
  MAJOR_PHONE: 0x0200,
  MAJOR_LAN_ACCESS_POINT: 0x0300,
  MAJOR_AUDIO_VIDEO: 0x0400,
  MAJOR_PERIPHERAL: 0x0500,
  MAJOR_IMAGING: 0x0600,
  MAJOR_WEARABLE: 0x0700,
  MAJOR_TOY: 0x0800,
  MAJOR_HEALTH: 0x0900,
  MAJOR_UNCATEGORIZED: 0x1f00,
};

const DATA_ELEMENT_CONSTANTS: Record<string, number> = {
  NULL: 0,
  BOOLEAN: 1,
  UINT_1: 2,
  UINT_2: 3,
  UINT_4: 4,
  UINT_8: 5,
  UINT_16: 6,
  INT_1: 7,
  INT_2: 8,
  INT_4: 9,
  INT_8: 10,
  INT_16: 11,
  URL: 12,
  UUID: 13,
  DATSEQ: 14,
  DATALT: 15,
  STRING: 16,
};

export function installBluetooth(runtime: Runtime): void {
  if (runtime.getClass(LOCAL_DEVICE)) return;

  // BluetoothStateException 以 Io 层已定义的同名类为准（若未定义则补上）。
  if (!runtime.getClass(BT_STATE)) {
    runtime.defineCoreClass(
      classDef(BT_STATE, "java/io/IOException", [
        nativeMethod("<init>", "()V"),
        nativeMethod("<init>", "(Ljava/lang/String;)V"),
      ]),
    );
    runtime.registerNative(BT_STATE, "<init>", "()V", () => undefined);
    runtime.registerNative(BT_STATE, "<init>", "(Ljava/lang/String;)V", (runtime_, args) => {
      runtime_.setField(args[0], "__message", args[1]);
      return undefined;
    });
  }
  runtime.defineCoreClass(
    classDef(BT_CONN, "java/io/IOException", [
      nativeMethod("<init>", "(I)V"),
      nativeMethod("<init>", "(ILjava/lang/String;)V"),
      nativeMethod("getStatus", "()I"),
    ]),
  );
  runtime.registerNative(BT_CONN, "<init>", "(I)V", (runtime_, args) => {
    runtime_.setField(args[0], "__status", args[1]);
    return undefined;
  });
  runtime.registerNative(BT_CONN, "<init>", "(ILjava/lang/String;)V", (runtime_, args) => {
    runtime_.setField(args[0], "__status", args[1]);
    runtime_.setField(args[0], "__message", args[2]);
    return undefined;
  });
  runtime.registerNative(BT_CONN, "getStatus", "()I", (runtime_, args) => runtime_.getField(args[0], "__status"));
  runtime.defineCoreClass(
    classDef(BT_REG, BT_STATE, [
      nativeMethod("<init>", "(Ljava/lang/String;)V"),
    ]),
  );
  runtime.registerNative(BT_REG, "<init>", "(Ljava/lang/String;)V", (runtime_, args) => {
    runtime_.setField(args[0], "__message", args[1]);
    return undefined;
  });

  runtime.defineCoreClass(
    classDef(DISCOVERY_LISTENER, "java/lang/Object", [
      abstractMethod("deviceDiscovered", "(Ljavax/bluetooth/RemoteDevice;Ljavax/bluetooth/DeviceClass;)V"),
      abstractMethod("servicesDiscovered", "(I[Ljavax/bluetooth/ServiceRecord;)V"),
      abstractMethod("serviceSearchCompleted", "(II)V"),
      abstractMethod("inquiryCompleted", "(I)V"),
    ]),
  );

  runtime.defineCoreClass(
    classDef(DEVICE_CLASS, "java/lang/Object", [
      nativeMethod("<init>", "(III)V"),
      nativeMethod("getMajorDeviceClass", "()I"),
      nativeMethod("getMinorDeviceClass", "()I"),
      nativeMethod("getServiceClasses", "()I"),
      nativeMethod("toString", "()Ljava/lang/String;"),
    ], DEVICE_CLASS_CONSTANTS),
  );
  setInts(runtime, DEVICE_CLASS, DEVICE_CLASS_CONSTANTS);
  runtime.registerNative(DEVICE_CLASS, "<init>", "(III)V", (runtime_, args) => {
    runtime_.setField(args[0], "__major", args[1]);
    runtime_.setField(args[0], "__minor", args[2]);
    runtime_.setField(args[0], "__service", args[3]);
    return undefined;
  });
  runtime.registerNative(DEVICE_CLASS, "getMajorDeviceClass", "()I", (runtime_, args) => runtime_.getField(args[0], "__major"));
  runtime.registerNative(DEVICE_CLASS, "getMinorDeviceClass", "()I", (runtime_, args) => runtime_.getField(args[0], "__minor"));
  runtime.registerNative(DEVICE_CLASS, "getServiceClasses", "()I", (runtime_, args) => runtime_.getField(args[0], "__service"));
  runtime.registerNative(DEVICE_CLASS, "toString", "()Ljava/lang/String;", (runtime_, args) => {
    return runtime_.internString(
      `DeviceClass(0x${(runtime_.getField(args[0], "__major") >>> 0).toString(16)})`,
    );
  });

  runtime.defineCoreClass(
    classDef(DISCOVERY_AGENT, "java/lang/Object", [
      nativeMethod("<init>", "()V"),
      nativeMethod("startInquiry", "(ILjavax/bluetooth/DiscoveryListener;)Z"),
      nativeMethod("cancelInquiry", "(Ljavax/bluetooth/DiscoveryListener;)Z"),
      nativeMethod("retrieveDevices", "(I)[Ljavax/bluetooth/RemoteDevice;"),
      nativeMethod("searchServices", "([ILjavax/bluetooth/RemoteDevice;[Ljavax/bluetooth/UUID;Ljavax/bluetooth/DiscoveryListener;)I"),
      nativeMethod("cancelServiceSearch", "(I)Z"),
      nativeMethod("selectService", "(Ljavax/bluetooth/UUID;Ljavax/bluetooth/RemoteDevice;I)Ljavax/bluetooth/ServiceRecord;"),
      nativeMethod("getTransmitPower", "()I"),
    ], DISCOVERY_CONSTANTS),
  );
  setInts(runtime, DISCOVERY_AGENT, DISCOVERY_CONSTANTS);
  runtime.registerNative(DISCOVERY_AGENT, "<init>", "()V", () => undefined);
  const btUnavailable = (runtime_: Runtime): never =>
    throwJava(runtime_, BT_STATE, "蓝牙无线电不可用");
  for (const [method, descriptor, returnArray] of [
    ["startInquiry", "(ILjavax/bluetooth/DiscoveryListener;)Z", false],
    ["cancelInquiry", "(Ljavax/bluetooth/DiscoveryListener;)Z", false],
    ["retrieveDevices", "(I)[Ljavax/bluetooth/RemoteDevice;", true],
    ["searchServices", "([ILjavax/bluetooth/RemoteDevice;[Ljavax/bluetooth/UUID;Ljavax/bluetooth/DiscoveryListener;)I", false],
    ["cancelServiceSearch", "(I)Z", false],
    ["selectService", "(Ljavax/bluetooth/UUID;Ljavax/bluetooth/RemoteDevice;I)Ljavax/bluetooth/ServiceRecord;", false],
    ["getTransmitPower", "()I", false],
  ] as const) {
    runtime.registerNative(DISCOVERY_AGENT, method, descriptor, (runtime_) =>
      returnArray ? runtime_.allocateArray("Ljavax/bluetooth/RemoteDevice;", 0) : btUnavailable(runtime_),
    );
  }

  runtime.defineCoreClass(
    classDef(REMOTE_DEVICE, "java/lang/Object", [
      nativeMethod("<init>", "(Ljava/lang/String;)V"),
      nativeMethod("getBluetoothAddress", "()Ljava/lang/String;"),
      nativeMethod("getFriendlyName", "(Z)Ljava/lang/String;"),
      nativeMethod("getDeviceClass", "()Ljavax/bluetooth/DeviceClass;"),
      nativeMethod("isTrustedDevice", "()Z"),
      nativeMethod("isAuthenticated", "()Z"),
      nativeMethod("isEncrypted", "()Z"),
      nativeMethod("authenticate", "()Z"),
      nativeMethod("authorize", `(L${CONNECTION};)Z`),
      nativeMethod("encrypt", `(L${CONNECTION};Z)Z`),
      nativeMethod("equals", "(Ljava/lang/Object;)Z"),
      nativeMethod("hashCode", "()I"),
      nativeMethod("getRemoteDevice", `(L${CONNECTION};)L${REMOTE_DEVICE};`, true),
    ]),
  );
  runtime.registerNative(REMOTE_DEVICE, "<init>", "(Ljava/lang/String;)V", (runtime_, args) => {
    if (args[1] === 0) throwJava(runtime_, "java/lang/NullPointerException", "RemoteDevice 地址为 null");
    const address = runtime_.stringAt(args[1]);
    if (!/^[0-9a-fA-F]{12}$/.test(address)) {
      throwJava(runtime_, "java/lang/IllegalArgumentException", `非法蓝牙地址：${address}`);
    }
    runtime_.setField(args[0], "__address", args[1]);
    return undefined;
  });
  runtime.registerNative(REMOTE_DEVICE, "getBluetoothAddress", "()Ljava/lang/String;", (runtime_, args) =>
    runtime_.getField(args[0], "__address"),
  );
  runtime.registerNative(REMOTE_DEVICE, "getFriendlyName", "(Z)Ljava/lang/String;", (runtime_, args) => {
    const address = runtime_.stringAt(runtime_.getField(args[0], "__address"));
    return runtime_.internString(address);
  });
  runtime.registerNative(REMOTE_DEVICE, "getDeviceClass", "()Ljavax/bluetooth/DeviceClass;", (runtime_, args) => {
    const dc = runtime_.allocateObject(DEVICE_CLASS);
    runtime_.setField(dc, "__major", 0);
    runtime_.setField(dc, "__minor", 0);
    runtime_.setField(dc, "__service", 0);
    void args;
    return dc;
  });
  for (const method of ["isTrustedDevice", "authenticate"]) {
    runtime.registerNative(REMOTE_DEVICE, method, "()Z", () => 1);
  }
  for (const method of ["isAuthenticated", "isEncrypted"]) {
    runtime.registerNative(REMOTE_DEVICE, method, "()Z", () => 0);
  }
  runtime.registerNative(REMOTE_DEVICE, "authorize", `(L${CONNECTION};)Z`, () => 1);
  runtime.registerNative(REMOTE_DEVICE, "encrypt", `(L${CONNECTION};Z)Z`, (_runtime, args) => args[2] ?? 0);
  runtime.registerNative(REMOTE_DEVICE, "equals", "(Ljava/lang/Object;)Z", (runtime_, args) => {
    if (args[1] === 0 || runtime_.classNameOf(args[1]) !== REMOTE_DEVICE) return 0;
    return runtime_.getField(args[0], "__address") === runtime_.getField(args[1], "__address") ? 1 : 0;
  });
  runtime.registerNative(REMOTE_DEVICE, "hashCode", "()I", (runtime_, args) => {
    const address = runtime_.stringAt(runtime_.getField(args[0], "__address"));
    let hash = 0;
    for (let i = 0; i < address.length; i += 1) hash = (hash * 31 + address.charCodeAt(i)) | 0;
    return hash;
  });
  runtime.registerNative(REMOTE_DEVICE, "getRemoteDevice", `(L${CONNECTION};)L${REMOTE_DEVICE};`, () => 0);

  runtime.defineCoreClass(
    classDef(SERVICE_RECORD, "java/lang/Object", [
      nativeMethod("<init>", "(Ljava/lang/String;)V"),
      nativeMethod("getConnectionURL", "(I)Ljava/lang/String;"),
      nativeMethod("getAttributeIDs", "()[I"),
      nativeMethod("getAttributeValue", "(I)Ljavax/bluetooth/DataElement;"),
      nativeMethod("setAttributeValue", "(ILjavax/bluetooth/DataElement;)V"),
      nativeMethod("setDeviceServiceClasses", "(I)V"),
    ]),
  );
  runtime.registerNative(SERVICE_RECORD, "<init>", "(Ljava/lang/String;)V", (runtime_, args) => {
    runtime_.setField(args[0], "__url", args[1] ?? 0);
    return undefined;
  });
  runtime.registerNative(SERVICE_RECORD, "getConnectionURL", "(I)Ljava/lang/String;", (runtime_, args) =>
    runtime_.getField(args[0], "__url"),
  );
  runtime.registerNative(SERVICE_RECORD, "getAttributeIDs", "()[I", (runtime_) => runtime_.allocateArray("I", 0));
  runtime.registerNative(SERVICE_RECORD, "getAttributeValue", "(I)Ljavax/bluetooth/DataElement;", () => 0);
  runtime.registerNative(SERVICE_RECORD, "setAttributeValue", "(ILjavax/bluetooth/DataElement;)V", () => undefined);
  runtime.registerNative(SERVICE_RECORD, "setDeviceServiceClasses", "(I)V", () => undefined);

  runtime.defineCoreClass(
    classDef(UUID, "java/lang/Object", [
      nativeMethod("<init>", "(J)V"),
      nativeMethod("<init>", "(Ljava/lang/String;)V"),
      nativeMethod("equals", "(Ljava/lang/Object;)Z"),
      nativeMethod("hashCode", "()I"),
      nativeMethod("toString", "()Ljava/lang/String;"),
    ]),
  );
  runtime.registerNative(UUID, "<init>", "(J)V", (runtime_, args) => {
    const value = args[1] * 4294967296 + (args[2] >>> 0);
    runtime_.setField(args[0], "__uuid", runtime_.internString(uuidFromLong(value)));
    return undefined;
  });
  runtime.registerNative(UUID, "<init>", "(Ljava/lang/String;)V", (runtime_, args) => {
    if (args[1] === 0) {
      throwJava(runtime_, "java/lang/NullPointerException", "UUID 字符串为 null");
    }
    try {
      const uuid = normalizeUuid(runtime_.stringAt(args[1]));
      runtime_.setField(args[0], "__uuid", runtime_.internString(uuid));
    } catch (error) {
      throwJava(runtime_, "java/lang/IllegalArgumentException", error instanceof Error ? error.message : "非法 UUID");
    }
    return undefined;
  });
  runtime.registerNative(UUID, "equals", "(Ljava/lang/Object;)Z", (runtime_, args) => {
    if (args[1] === 0 || runtime_.classNameOf(args[1]) !== UUID) return 0;
    return runtime_.getField(args[0], "__uuid") === runtime_.getField(args[1], "__uuid") ? 1 : 0;
  });
  runtime.registerNative(UUID, "hashCode", "()I", (runtime_, args) => {
    const text = runtime_.stringAt(runtime_.getField(args[0], "__uuid"));
    let hash = 0;
    for (let i = 0; i < text.length; i += 1) hash = (hash * 31 + text.charCodeAt(i)) | 0;
    return hash;
  });
  runtime.registerNative(UUID, "toString", "()Ljava/lang/String;", (runtime_, args) =>
    runtime_.internString(uuidToString(runtime_.stringAt(runtime_.getField(args[0], "__uuid")))),
  );

  runtime.defineCoreClass(
    classDef(DATA_ELEMENT, "java/lang/Object", [
      nativeMethod("<init>", "(I)V"),
      nativeMethod("getDataType", "()I"),
      nativeMethod("getValue", "()Ljava/lang/Object;"),
      nativeMethod("getSize", "()I"),
      nativeMethod("isUrl", "()Z"),
      nativeMethod("equals", "(Ljava/lang/Object;)Z"),
      nativeMethod("toString", "()Ljava/lang/String;"),
      nativeMethod("getNull", "()Ljavax/bluetooth/DataElement;", true),
      nativeMethod("getBoolean", "(Z)Ljavax/bluetooth/DataElement;", true),
      nativeMethod("getUInt1", "(B)Ljavax/bluetooth/DataElement;", true),
      nativeMethod("getUInt2", "(S)Ljavax/bluetooth/DataElement;", true),
      nativeMethod("getUInt4", "(I)Ljavax/bluetooth/DataElement;", true),
      nativeMethod("getInt1", "(B)Ljavax/bluetooth/DataElement;", true),
      nativeMethod("getInt2", "(S)Ljavax/bluetooth/DataElement;", true),
      nativeMethod("getInt4", "(I)Ljavax/bluetooth/DataElement;", true),
      nativeMethod("getString", "(Ljava/lang/String;)Ljavax/bluetooth/DataElement;", true),
      nativeMethod("getUUID", "(Ljavax/bluetooth/UUID;)Ljavax/bluetooth/DataElement;", true),
    ], DATA_ELEMENT_CONSTANTS),
  );
  setInts(runtime, DATA_ELEMENT, DATA_ELEMENT_CONSTANTS);
  runtime.registerNative(DATA_ELEMENT, "<init>", "(I)V", (runtime_, args) => {
    runtime_.setField(args[0], "__type", args[1]);
    runtime_.setField(args[0], "__value", 0);
    return undefined;
  });
  runtime.registerNative(DATA_ELEMENT, "getDataType", "()I", (runtime_, args) => runtime_.getField(args[0], "__type"));
  runtime.registerNative(DATA_ELEMENT, "getValue", "()Ljava/lang/Object;", (runtime_, args) => runtime_.getField(args[0], "__value"));
  runtime.registerNative(DATA_ELEMENT, "getSize", "()I", (runtime_, args) => {
    const type = runtime_.getField(args[0], "__type");
    return type === 1 || type === 2 ? 1 : type === 3 ? 2 : type === 4 ? 4 : type === 5 ? 8 : 0;
  });
  runtime.registerNative(DATA_ELEMENT, "isUrl", "()Z", (runtime_, args) => runtime_.getField(args[0], "__type") === 12 ? 1 : 0);
  runtime.registerNative(DATA_ELEMENT, "equals", "(Ljava/lang/Object;)Z", (runtime_, args) => {
    if (args[1] === 0 || runtime_.classNameOf(args[1]) !== DATA_ELEMENT) return 0;
    return runtime_.getField(args[0], "__type") === runtime_.getField(args[1], "__type") &&
      runtime_.getField(args[0], "__value") === runtime_.getField(args[1], "__value")
      ? 1
      : 0;
  });
  runtime.registerNative(DATA_ELEMENT, "toString", "()Ljava/lang/String;", (runtime_, args) =>
    runtime_.internString(`DataElement(${runtime_.getField(args[0], "__type")})`),
  );
  const makeDataElement = (runtime_: Runtime, type: number, value: number): number => {
    const handle = runtime_.allocateObject(DATA_ELEMENT);
    runtime_.setField(handle, "__type", type);
    runtime_.setField(handle, "__value", value);
    return handle;
  };
  runtime.registerNative(DATA_ELEMENT, "getNull", "()Ljavax/bluetooth/DataElement;", (runtime_) =>
    makeDataElement(runtime_, 0, 0),
  );
  runtime.registerNative(DATA_ELEMENT, "getBoolean", "(Z)Ljavax/bluetooth/DataElement;", (runtime_, args) => {
    const value = runtime_.allocateObject("java/lang/Boolean");
    runtime_.setField(value, "__value", args[0] !== 0 ? 1 : 0);
    return makeDataElement(runtime_, 1, value);
  });
  for (const [method, descriptor, type] of [
    ["getUInt1", "(B)Ljavax/bluetooth/DataElement;", 2],
    ["getUInt2", "(S)Ljavax/bluetooth/DataElement;", 3],
    ["getUInt4", "(I)Ljavax/bluetooth/DataElement;", 4],
    ["getInt1", "(B)Ljavax/bluetooth/DataElement;", 7],
    ["getInt2", "(S)Ljavax/bluetooth/DataElement;", 8],
    ["getInt4", "(I)Ljavax/bluetooth/DataElement;", 9],
  ] as const) {
    runtime.registerNative(DATA_ELEMENT, method, descriptor, (runtime_, args) => {
      const boxed = runtime_.allocateObject("java/lang/Integer");
      runtime_.setField(boxed, "__value", args[0] ?? 0);
      return makeDataElement(runtime_, type, boxed);
    });
  }
  runtime.registerNative(DATA_ELEMENT, "getString", "(Ljava/lang/String;)Ljavax/bluetooth/DataElement;", (runtime_, args) =>
    makeDataElement(runtime_, 16, args[0] ?? 0),
  );
  runtime.registerNative(DATA_ELEMENT, "getUUID", "(Ljavax/bluetooth/UUID;)Ljavax/bluetooth/DataElement;", (runtime_, args) =>
    makeDataElement(runtime_, 13, args[0] ?? 0),
  );

  runtime.defineCoreClass(
    classDef(LOCAL_DEVICE, "java/lang/Object", [
      nativeMethod("getLocalDevice", "()Ljavax/bluetooth/LocalDevice;", true),
      nativeMethod("getProperty", "(Ljava/lang/String;)Ljava/lang/String;", true),
      nativeMethod("isPowerOn", "()Z", true),
      nativeMethod("getFriendlyName", "()Ljava/lang/String;"),
      nativeMethod("getBluetoothAddress", "()Ljava/lang/String;"),
      nativeMethod("getDeviceClass", "()Ljavax/bluetooth/DeviceClass;"),
      nativeMethod("getDiscoveryAgent", "()Ljavax/bluetooth/DiscoveryAgent;"),
      nativeMethod("getMode", "()I"),
      nativeMethod("setDiscoverable", "(I)Z"),
      nativeMethod("getDiscoverable", "()I"),
      nativeMethod("setRecord", "(Ljavax/bluetooth/ServiceRecord;)V"),
      nativeMethod("getRecord", "(I)Ljavax/bluetooth/ServiceRecord;"),
      nativeMethod("updateRecord", "(Ljavax/bluetooth/ServiceRecord;)V"),
      nativeMethod("addRecord", "(Ljavax/bluetooth/ServiceRecord;)V"),
      nativeMethod("removeRecord", "(Ljavax/bluetooth/ServiceRecord;)V"),
      nativeMethod("setProperty", "(Ljava/lang/String;Ljava/lang/String;)Z", true),
    ]),
  );
  runtime.registerNative(LOCAL_DEVICE, "getLocalDevice", "()Ljavax/bluetooth/LocalDevice;", (runtime_) => {
    throwJava(runtime_, BT_STATE, "蓝牙无线电不可用");
  });
  runtime.registerNative(LOCAL_DEVICE, "getProperty", "(Ljava/lang/String;)Ljava/lang/String;", () => 0);
  runtime.registerNative(LOCAL_DEVICE, "isPowerOn", "()Z", () => 0);
  runtime.registerNative(LOCAL_DEVICE, "setProperty", "(Ljava/lang/String;Ljava/lang/String;)Z", () => 0);
  for (const method of [
    "getFriendlyName",
    "getBluetoothAddress",
    "getDeviceClass",
    "getDiscoveryAgent",
    "getMode",
    "getDiscoverable",
    "getRecord",
  ]) {
    runtime.registerNative(LOCAL_DEVICE, method, method === "getFriendlyName" || method === "getBluetoothAddress"
      ? "()Ljava/lang/String;"
      : method === "getDeviceClass"
        ? "()Ljavax/bluetooth/DeviceClass;"
        : method === "getDiscoveryAgent"
          ? "()Ljavax/bluetooth/DiscoveryAgent;"
          : method === "getRecord"
            ? "(I)Ljavax/bluetooth/ServiceRecord;"
            : "()I", (runtime_) => throwJava(runtime_, BT_STATE, "蓝牙无线电不可用"));
  }
  for (const [method, descriptor] of [
    ["setDiscoverable", "(I)Z"],
    ["setRecord", "(Ljavax/bluetooth/ServiceRecord;)V"],
    ["updateRecord", "(Ljavax/bluetooth/ServiceRecord;)V"],
    ["addRecord", "(Ljavax/bluetooth/ServiceRecord;)V"],
    ["removeRecord", "(Ljavax/bluetooth/ServiceRecord;)V"],
  ] as const) {
    runtime.registerNative(LOCAL_DEVICE, method, descriptor, (runtime_) =>
      throwJava(runtime_, BT_STATE, "蓝牙无线电不可用"));
  }
}
