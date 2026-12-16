import {
  ClassFile,
  ConstantPool,
  JavaException,
  type Interpreter,
  type MethodInfo,
  type Runtime,
} from "@gausszhou/j2me-cldc";
import type {
  BluetoothBackend,
  BluetoothDeviceInfo,
  BluetoothServiceInfo,
  BluetoothStream,
} from "@gausszhou/j2me-pal";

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
const STREAM_CONNECTION = "javax/microedition/io/StreamConnection";
const BT_STREAM_CONNECTION = "javax/microedition/io/BluetoothStreamConnection";
const BT_OUTPUT = "javax/microedition/io/BluetoothOutputStream";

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
  INQUIRY_COMPLETED: 0,
  INQUIRY_TERMINATED: 2,
  INQUIRY_ERROR: 3,
  SERVICE_SEARCH_COMPLETED: 1,
  SERVICE_SEARCH_TERMINATED: 2,
  SERVICE_SEARCH_ERROR: 3,
  SERVICE_SEARCH_NO_RECORDS: 4,
  SERVICE_SEARCH_OVERFLOW: 5,
  SERVICE_SEARCH_DEVICE_NOT_REACHABLE: 6,
} as const;

interface PendingBluetoothEvent {
  readonly listener: number;
  readonly method: string;
  readonly descriptor: string;
  readonly args: number[];
}

interface ServiceRecordHost {
  url: string;
  attributes: Map<number, number>;
  serviceClasses: number;
  deviceAddress?: string;
}

interface BluetoothConnectionHost {
  readonly runtime: Runtime;
  readonly stream: BluetoothStream;
  readonly input: Uint8Array;
  inputPosition: number;
  readonly output: number[];
  readonly mode: number;
  readonly remoteAddress?: string;
  closed: boolean;
}

interface BluetoothOutputHost {
  readonly bytes: number[];
  readonly connection: BluetoothConnectionHost;
  readonly runtime: Runtime;
}

interface BluetoothRuntimeState {
  backend?: BluetoothBackend;
  localDevice?: number;
  discoveryAgent?: number;
  readonly localRecords: Map<number, number>;
  nextRecordId: number;
  readonly pending: PendingBluetoothEvent[];
  searchSerial: number;
  readonly connections: Map<number, BluetoothConnectionHost>;
}

const bluetoothStates = new WeakMap<Runtime, BluetoothRuntimeState>();

function bluetoothStateOf(runtime: Runtime): BluetoothRuntimeState {
  let state = bluetoothStates.get(runtime);
  if (!state) {
    state = {
      localRecords: new Map(),
      nextRecordId: 1,
      pending: [],
      searchSerial: 1,
      connections: new Map(),
    };
    bluetoothStates.set(runtime, state);
  }
  return state;
}

function normalizeBluetoothAddress(address: string): string {
  return address.replace(/[^0-9a-fA-F]/g, "").toLowerCase();
}

function formatBluetoothAddress(address: string): string {
  const normalized = normalizeBluetoothAddress(address);
  return /^[0-9a-f]{12}$/.test(normalized) ? normalized : address;
}

function deviceClassDef(runtime: Runtime, major: number, minor: number, service: number): number {
  const handle = runtime.allocateObject(DEVICE_CLASS);
  runtime.setField(handle, "__major", major);
  runtime.setField(handle, "__minor", minor);
  runtime.setField(handle, "__service", service);
  return handle;
}

function remoteDeviceHandle(runtime: Runtime, address: string): number {
  const handle = runtime.allocateObject(REMOTE_DEVICE);
  runtime.setField(handle, "__address", runtime.internString(formatBluetoothAddress(address)));
  return handle;
}

function serviceRecordHandle(runtime: Runtime, host: ServiceRecordHost): number {
  const handle = runtime.allocateObject(SERVICE_RECORD);
  runtime.setHost(handle, host);
  return handle;
}

function intArray(runtime: Runtime, values: readonly number[]): number {
  const array = runtime.allocateArray("I", values.length);
  runtime.arrayAt(array).values.splice(0, values.length, ...values);
  return array;
}

/** 由 DisplayHost 事件循环每拍调用；不重入正在执行的 MIDlet 原生方法。 */
export function dispatchBluetoothEvents(interpreter: Interpreter): number {
  const runtime = interpreter.runtime;
  const state = bluetoothStates.get(runtime);
  if (!state) return 0;
  let count = 0;
  while (state.pending.length > 0 && count < 64) {
    const event = state.pending.shift()!;
    if (event.listener === 0) continue;
    interpreter.invokeNested(event.listener, event.method, event.descriptor, event.args);
    count += 1;
  }
  return count;
}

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

export function installBluetooth(runtime: Runtime, backend?: BluetoothBackend): void {
  if (runtime.getClass(LOCAL_DEVICE)) return;
  const btState = bluetoothStateOf(runtime);
  btState.backend = backend;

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
  const requireBackend = (runtime_: Runtime): BluetoothBackend => {
    const backend_ = bluetoothStates.get(runtime_)?.backend;
    if (!backend_ || backend_.powerOn === false) throwJava(runtime_, BT_STATE, "蓝牙无线电不可用");
    return backend_;
  };
  const toServiceRecord = (runtime_: Runtime, service: BluetoothServiceInfo): number => {
    const attributes = new Map<number, number>();
    for (const attribute of service.attributes ?? []) {
      attributes.set(attribute.id, makeDataElementFromValue(runtime_, attribute.value));
    }
    return serviceRecordHandle(runtime_, {
      url: service.url,
      attributes,
      serviceClasses: service.serviceClasses ?? 0,
      deviceAddress: service.deviceAddress,
    });
  };
  runtime.registerNative(
    DISCOVERY_AGENT,
    "startInquiry",
    "(ILjavax/bluetooth/DiscoveryListener;)Z",
    (runtime_, args) => {
      const backend_ = requireBackend(runtime_);
      const listener = args[2];
      if (listener === 0) throwJava(runtime_, "java/lang/NullPointerException", "DiscoveryListener 为 null");
      const state = bluetoothStates.get(runtime_)!;
      for (const device of backend_.devices ?? []) {
        state.pending.push({
          listener,
          method: "deviceDiscovered",
          descriptor: "(Ljavax/bluetooth/RemoteDevice;Ljavax/bluetooth/DeviceClass;)V",
          args: [
            remoteDeviceHandle(runtime_, device.address),
            deviceClassDef(
              runtime_,
              device.majorClass ?? 0,
              device.minorClass ?? 0,
              device.serviceClasses ?? 0,
            ),
          ],
        });
      }
      state.pending.push({
        listener,
        method: "inquiryCompleted",
        descriptor: "(I)V",
        args: [DISCOVERY_CONSTANTS.INQUIRY_COMPLETED],
      });
      return 1;
    },
  );
  runtime.registerNative(DISCOVERY_AGENT, "cancelInquiry", "(Ljavax/bluetooth/DiscoveryListener;)Z", (runtime_, args) => {
    const state = bluetoothStates.get(runtime_);
    if (!state) return 0;
    const before = state.pending.length;
    for (let index = state.pending.length - 1; index >= 0; index -= 1) {
      if (state.pending[index]!.listener === args[1]) state.pending.splice(index, 1);
    }
    return state.pending.length !== before ? 1 : 0;
  });
  runtime.registerNative(DISCOVERY_AGENT, "retrieveDevices", "(I)[Ljavax/bluetooth/RemoteDevice;", (runtime_, args) => {
    const backend_ = requireBackend(runtime_);
    const devices = backend_.devices ?? [];
    const array = runtime_.allocateArray("Ljavax/bluetooth/RemoteDevice;", devices.length);
    const values = runtime_.arrayAt(array).values;
    for (let index = 0; index < devices.length; index += 1) {
      values[index] = remoteDeviceHandle(runtime_, devices[index]!.address);
    }
    void args;
    return array;
  });
  runtime.registerNative(
    DISCOVERY_AGENT,
    "searchServices",
    "([ILjavax/bluetooth/RemoteDevice;[Ljavax/bluetooth/UUID;Ljavax/bluetooth/DiscoveryListener;)I",
    (runtime_, args) => {
      const backend_ = requireBackend(runtime_);
      const remote = args[2];
      const listener = args[4];
      if (remote === 0) throwJava(runtime_, "java/lang/NullPointerException", "RemoteDevice 为 null");
      if (listener === 0) throwJava(runtime_, "java/lang/NullPointerException", "DiscoveryListener 为 null");
      const address = normalizeBluetoothAddress(runtime_.stringAt(runtime_.getField(remote, "__address")));
      const state = bluetoothStates.get(runtime_)!;
      const searchId = state.searchSerial++;
      const matching = (backend_.services ?? []).filter((service) => {
        if (service.deviceAddress && normalizeBluetoothAddress(service.deviceAddress) !== address) return false;
        return true;
      });
      const records = runtime_.allocateArray("Ljavax/bluetooth/ServiceRecord;", matching.length);
      const recordValues = runtime_.arrayAt(records).values;
      for (let index = 0; index < matching.length; index += 1) {
        recordValues[index] = toServiceRecord(runtime_, matching[index]!);
      }
      state.pending.push({
        listener,
        method: "servicesDiscovered",
        descriptor: "(I[Ljavax/bluetooth/ServiceRecord;)V",
        args: [searchId, records],
      });
      state.pending.push({
        listener,
        method: "serviceSearchCompleted",
        descriptor: "(II)V",
        args: [
          searchId,
          matching.length > 0
            ? DISCOVERY_CONSTANTS.SERVICE_SEARCH_COMPLETED
            : DISCOVERY_CONSTANTS.SERVICE_SEARCH_NO_RECORDS,
        ],
      });
      return searchId;
    },
  );
  runtime.registerNative(DISCOVERY_AGENT, "cancelServiceSearch", "(I)Z", () => 0);
  runtime.registerNative(
    DISCOVERY_AGENT,
    "selectService",
    "(Ljavax/bluetooth/UUID;Ljavax/bluetooth/RemoteDevice;I)Ljavax/bluetooth/ServiceRecord;",
    (runtime_, args) => {
      const backend_ = requireBackend(runtime_);
      const remote = args[2];
      if (remote === 0) return 0;
      const address = normalizeBluetoothAddress(runtime_.stringAt(runtime_.getField(remote, "__address")));
      const service = (backend_.services ?? []).find((candidate) => {
        if (candidate.deviceAddress && normalizeBluetoothAddress(candidate.deviceAddress) !== address) return false;
        return true;
      });
      return service ? toServiceRecord(runtime_, service) : 0;
    },
  );
  runtime.registerNative(DISCOVERY_AGENT, "getTransmitPower", "()I", (runtime_) => {
    requireBackend(runtime_);
    return 0;
  });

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
  const findDeviceInfo = (runtime_: Runtime, handle: number): BluetoothDeviceInfo | undefined => {
    const address = normalizeBluetoothAddress(runtime_.stringAt(runtime_.getField(handle, "__address")));
    return bluetoothStates
      .get(runtime_)
      ?.backend?.devices?.find((device) => normalizeBluetoothAddress(device.address) === address);
  };
  runtime.registerNative(REMOTE_DEVICE, "getFriendlyName", "(Z)Ljava/lang/String;", (runtime_, args) => {
    const address = runtime_.stringAt(runtime_.getField(args[0], "__address"));
    const info = findDeviceInfo(runtime_, args[0]);
    return runtime_.internString(info?.friendlyName ?? address);
  });
  runtime.registerNative(REMOTE_DEVICE, "getDeviceClass", "()Ljavax/bluetooth/DeviceClass;", (runtime_, args) => {
    const info = findDeviceInfo(runtime_, args[0]);
    return deviceClassDef(
      runtime_,
      info?.majorClass ?? 0,
      info?.minorClass ?? 0,
      info?.serviceClasses ?? 0,
    );
  });
  runtime.registerNative(REMOTE_DEVICE, "isTrustedDevice", "()Z", (runtime_, args) => {
    const info = findDeviceInfo(runtime_, args[0]);
    return info?.trusted === false ? 0 : 1;
  });
  runtime.registerNative(REMOTE_DEVICE, "authenticate", "()Z", () => 1);
  runtime.registerNative(REMOTE_DEVICE, "isAuthenticated", "()Z", (runtime_, args) => {
    const info = findDeviceInfo(runtime_, args[0]);
    return info?.authenticated ? 1 : 0;
  });
  runtime.registerNative(REMOTE_DEVICE, "isEncrypted", "()Z", (runtime_, args) => {
    const info = findDeviceInfo(runtime_, args[0]);
    return info?.encrypted ? 1 : 0;
  });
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
  runtime.registerNative(REMOTE_DEVICE, "getRemoteDevice", `(L${CONNECTION};)L${REMOTE_DEVICE};`, (runtime_, args) => {
    if (args[1] === 0) throwJava(runtime_, "java/lang/NullPointerException", "Connection 为 null");
    if (runtime_.classNameOf(args[1]) === BT_STREAM_CONNECTION) {
      const connection = bluetoothStates.get(runtime_)?.connections.get(args[1]);
      if (connection?.remoteAddress) return remoteDeviceHandle(runtime_, connection.remoteAddress);
    }
    return 0;
  });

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
  const serviceRecordOf = (runtime_: Runtime, handle: number): ServiceRecordHost => {
    let record: ServiceRecordHost | undefined;
    try {
      record = runtime_.hostAt<ServiceRecordHost>(handle);
    } catch {
      record = undefined;
    }
    if (!record) {
      const url = runtime_.getField(handle, "__url");
      record = {
        url: url ? runtime_.stringAt(url) : "",
        attributes: new Map(),
        serviceClasses: 0,
      };
      runtime_.setHost(handle, record);
    }
    return record;
  };
  runtime.registerNative(SERVICE_RECORD, "<init>", "(Ljava/lang/String;)V", (runtime_, args) => {
    runtime_.setHost(args[0], {
      url: args[1] === 0 ? "" : runtime_.stringAt(args[1]),
      attributes: new Map(),
      serviceClasses: 0,
    } satisfies ServiceRecordHost);
    return undefined;
  });
  runtime.registerNative(SERVICE_RECORD, "getConnectionURL", "(I)Ljava/lang/String;", (runtime_, args) => {
    const record = serviceRecordOf(runtime_, args[0]);
    return record.url.length > 0 ? runtime_.internString(record.url) : 0;
  });
  runtime.registerNative(SERVICE_RECORD, "getAttributeIDs", "()[I", (runtime_, args) => {
    const record = serviceRecordOf(runtime_, args[0]);
    return intArray(runtime_, [...record.attributes.keys()].sort((left, right) => left - right));
  });
  runtime.registerNative(SERVICE_RECORD, "getAttributeValue", "(I)Ljavax/bluetooth/DataElement;", (runtime_, args) =>
    serviceRecordOf(runtime_, args[0]).attributes.get(args[1]) ?? 0,
  );
  runtime.registerNative(SERVICE_RECORD, "setAttributeValue", "(ILjavax/bluetooth/DataElement;)V", (runtime_, args) => {
    const record = serviceRecordOf(runtime_, args[0]);
    if (args[2] === 0) record.attributes.delete(args[1]);
    else record.attributes.set(args[1], args[2]);
    return undefined;
  });
  runtime.registerNative(SERVICE_RECORD, "setDeviceServiceClasses", "(I)V", (runtime_, args) => {
    serviceRecordOf(runtime_, args[0]).serviceClasses = args[1] ?? 0;
    return undefined;
  });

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
  const makeDataElementFromValue = (runtime_: Runtime, value: string | number | boolean): number => {
    if (typeof value === "boolean") {
      return makeDataElement(runtime_, 1, makeDataElementValue(runtime_, value));
    }
    if (typeof value === "number") {
      return makeDataElement(runtime_, 9, makeDataElementValue(runtime_, value));
    }
    return makeDataElement(runtime_, 16, runtime_.internString(value));
  };
  const makeDataElementValue = (runtime_: Runtime, value: boolean | number): number => {
    if (typeof value === "boolean") {
      const boxed = runtime_.allocateObject("java/lang/Boolean");
      runtime_.setField(boxed, "__value", value ? 1 : 0);
      return boxed;
    }
    const boxed = runtime_.allocateObject("java/lang/Integer");
    runtime_.setField(boxed, "__value", value | 0);
    return boxed;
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
  const localDeviceState = (runtime_: Runtime, handle: number): void => {
    if (!runtime_.hasHost(handle) || !bluetoothStates.get(runtime_)?.backend) {
      throwJava(runtime_, BT_STATE, "蓝牙无线电不可用");
    }
  };
  const localBackend = (runtime_: Runtime, handle: number): BluetoothBackend => {
    const backend_ = bluetoothStates.get(runtime_)?.backend;
    if (!backend_ || !runtime_.hasHost(handle) || backend_.powerOn === false) {
      throwJava(runtime_, BT_STATE, "蓝牙无线电不可用");
    }
    return backend_;
  };
  runtime.registerNative(LOCAL_DEVICE, "getLocalDevice", "()Ljavax/bluetooth/LocalDevice;", (runtime_) => {
    const backend_ = requireBackend(runtime_);
    const state = bluetoothStates.get(runtime_)!;
    if (state.localDevice === undefined) {
      const handle = runtime_.allocateObject(LOCAL_DEVICE);
      runtime_.setHost(handle, { backend: backend_ });
      state.localDevice = handle;
    }
    return state.localDevice;
  });
  runtime.registerNative(LOCAL_DEVICE, "getProperty", "(Ljava/lang/String;)Ljava/lang/String;", (runtime_, args) => {
    const backend_ = bluetoothStates.get(runtime_)?.backend;
    if (!backend_ || backend_.powerOn === false || args[0] === 0) return 0;
    const value = backend_.getProperty?.(runtime_.stringAt(args[0]));
    return value === undefined ? 0 : runtime_.internString(value);
  });
  runtime.registerNative(LOCAL_DEVICE, "isPowerOn", "()Z", (runtime_) => {
    const backend_ = bluetoothStates.get(runtime_)?.backend;
    return backend_ && backend_.powerOn !== false ? 1 : 0;
  });
  runtime.registerNative(LOCAL_DEVICE, "setProperty", "(Ljava/lang/String;Ljava/lang/String;)Z", (runtime_, args) => {
    const backend_ = bluetoothStates.get(runtime_)?.backend;
    if (!backend_ || backend_.powerOn === false || args[0] === 0 || args[1] === 0) return 0;
    return backend_.setProperty?.(runtime_.stringAt(args[0]), runtime_.stringAt(args[1])) ? 1 : 0;
  });
  runtime.registerNative(LOCAL_DEVICE, "getFriendlyName", "()Ljava/lang/String;", (runtime_, args) => {
    const backend_ = localBackend(runtime_, args[0]);
    return runtime_.internString(backend_.friendlyName);
  });
  runtime.registerNative(LOCAL_DEVICE, "getBluetoothAddress", "()Ljava/lang/String;", (runtime_, args) => {
    const backend_ = localBackend(runtime_, args[0]);
    return runtime_.internString(formatBluetoothAddress(backend_.address));
  });
  runtime.registerNative(LOCAL_DEVICE, "getDeviceClass", "()Ljavax/bluetooth/DeviceClass;", (runtime_, args) => {
    const backend_ = localBackend(runtime_, args[0]);
    return deviceClassDef(
      runtime_,
      backend_.deviceClass?.major ?? 0x0200,
      backend_.deviceClass?.minor ?? 0,
      backend_.deviceClass?.service ?? 0,
    );
  });
  runtime.registerNative(LOCAL_DEVICE, "getDiscoveryAgent", "()Ljavax/bluetooth/DiscoveryAgent;", (runtime_, args) => {
    localBackend(runtime_, args[0]);
    const state = bluetoothStates.get(runtime_)!;
    if (state.discoveryAgent === undefined) {
      state.discoveryAgent = runtime_.allocateObject(DISCOVERY_AGENT);
    }
    return state.discoveryAgent;
  });
  runtime.registerNative(LOCAL_DEVICE, "getMode", "()I", (runtime_, args) => {
    const backend_ = localBackend(runtime_, args[0]);
    return backend_.discoverable ?? DISCOVERY_CONSTANTS.NOT_DISCOVERABLE;
  });
  runtime.registerNative(LOCAL_DEVICE, "getDiscoverable", "()I", (runtime_, args) => {
    const backend_ = localBackend(runtime_, args[0]);
    return backend_.discoverable ?? DISCOVERY_CONSTANTS.NOT_DISCOVERABLE;
  });
  runtime.registerNative(LOCAL_DEVICE, "setDiscoverable", "(I)Z", (runtime_, args) => {
    const backend_ = localBackend(runtime_, args[0]);
    return backend_.setDiscoverable ? (backend_.setDiscoverable(args[1] ?? 0) ? 1 : 0) : 1;
  });
  const registerRecord = (runtime_: Runtime, recordHandle: number): void => {
    const state = bluetoothStates.get(runtime_)!;
    const record = serviceRecordOf(runtime_, recordHandle);
    const id = state.nextRecordId++;
    state.localRecords.set(id, recordHandle);
    state.backend?.registerService?.(serviceInfoOf(runtime_, record));
  };
  const serviceInfoOf = (runtime_: Runtime, record: ServiceRecordHost): BluetoothServiceInfo => {
    const attributes: Array<{ id: number; value: string | number | boolean }> = [];
    for (const [id, handle] of record.attributes) {
      const type = runtime_.getField(handle, "__type");
      const valueHandle = runtime_.getField(handle, "__value");
      if (type === 16 && valueHandle !== 0) attributes.push({ id, value: runtime_.stringAt(valueHandle) });
      else if (type === 9 || type === 4) {
        try {
          attributes.push({ id, value: runtime_.hostAt<{ value: number }>(valueHandle).value });
        } catch {
          // 无法反解的 DataElement 不登记为属性
        }
      } else if (type === 1) {
        try {
          attributes.push({ id, value: Boolean(runtime_.hostAt<{ value: number }>(valueHandle).value) });
        } catch {
          // ignore
        }
      }
    }
    return {
      url: record.url,
      deviceAddress: record.deviceAddress,
      serviceClasses: record.serviceClasses,
      attributes,
    };
  };
  runtime.registerNative(LOCAL_DEVICE, "setRecord", "(Ljavax/bluetooth/ServiceRecord;)V", (runtime_, args) => {
    localBackend(runtime_, args[0]);
    if (args[1] === 0) throwJava(runtime_, "java/lang/NullPointerException", "ServiceRecord 为 null");
    serviceRecordOf(runtime_, args[1]);
    const state = bluetoothStates.get(runtime_)!;
    for (const [id, handle] of state.localRecords) {
      if (handle === args[1]) {
        state.localRecords.delete(id);
        break;
      }
    }
    registerRecord(runtime_, args[1]);
    return undefined;
  });
  runtime.registerNative(LOCAL_DEVICE, "addRecord", "(Ljavax/bluetooth/ServiceRecord;)V", (runtime_, args) => {
    localBackend(runtime_, args[0]);
    if (args[1] === 0) throwJava(runtime_, "java/lang/NullPointerException", "ServiceRecord 为 null");
    registerRecord(runtime_, args[1]);
    return undefined;
  });
  runtime.registerNative(LOCAL_DEVICE, "getRecord", "(I)Ljavax/bluetooth/ServiceRecord;", (runtime_, args) => {
    localBackend(runtime_, args[0]);
    return bluetoothStates.get(runtime_)?.localRecords.get(args[1]) ?? 0;
  });
  runtime.registerNative(LOCAL_DEVICE, "updateRecord", "(Ljavax/bluetooth/ServiceRecord;)V", (runtime_, args) => {
    localBackend(runtime_, args[0]);
    if (args[1] === 0) throwJava(runtime_, "java/lang/NullPointerException", "ServiceRecord 为 null");
    const state = bluetoothStates.get(runtime_)!;
    for (const handle of state.localRecords.values()) {
      if (handle === args[1]) {
        state.backend?.registerService?.(serviceInfoOf(runtime_, serviceRecordOf(runtime_, handle)));
        return undefined;
      }
    }
    throwJava(runtime_, BT_REG, "ServiceRecord 尚未注册");
  });
  runtime.registerNative(LOCAL_DEVICE, "removeRecord", "(Ljavax/bluetooth/ServiceRecord;)V", (runtime_, args) => {
    localBackend(runtime_, args[0]);
    if (args[1] === 0) throwJava(runtime_, "java/lang/NullPointerException", "ServiceRecord 为 null");
    const state = bluetoothStates.get(runtime_)!;
    for (const [id, handle] of state.localRecords) {
      if (handle === args[1]) {
        state.localRecords.delete(id);
        const record = serviceRecordOf(runtime_, handle);
        state.backend?.unregisterService?.(record.url);
        return undefined;
      }
    }
    throwJava(runtime_, BT_REG, "ServiceRecord 尚未注册");
  });
  void localDeviceState;

  // ---- Connector.open("btspp://...") 流连接 --------------------------------
  runtime.defineCoreClass(
    classDef(BT_STREAM_CONNECTION, STREAM_CONNECTION, [
      nativeMethod("openInputStream", "()Ljava/io/InputStream;"),
      nativeMethod("openDataInputStream", "()Ljava/io/DataInputStream;"),
      nativeMethod("openOutputStream", "()Ljava/io/OutputStream;"),
      nativeMethod("openDataOutputStream", "()Ljava/io/DataOutputStream;"),
      nativeMethod("close", "()V"),
    ]),
  );
  runtime.defineCoreClass(
    classDef(BT_OUTPUT, "java/io/OutputStream", [
      nativeMethod("write", "(I)V"),
      nativeMethod("write", "([BII)V"),
      nativeMethod("flush", "()V"),
      nativeMethod("close", "()V"),
    ]),
  );
  const connectionOf = (runtime_: Runtime, handle: number): BluetoothConnectionHost => {
    const connection = runtime_.hasHost(handle)
      ? runtime_.hostAt<BluetoothConnectionHost>(handle)
      : bluetoothStates.get(runtime_)?.connections.get(handle);
    if (!connection) throwJava(runtime_, "java/io/IOException", "无效的蓝牙连接");
    if (connection.closed) throwJava(runtime_, "java/io/IOException", "蓝牙连接已关闭");
    return connection;
  };
  const makeStreamInput = (runtime_: Runtime, bytes: Uint8Array, position: number): number => {
    const handle = runtime_.allocateObject("java/io/ByteArrayInputStream");
    const array = runtime_.allocateArray("B", bytes.length);
    runtime_.arrayAt(array).values.splice(0, bytes.length, ...bytes);
    runtime_.setField(handle, "__bytes", array);
    runtime_.setField(handle, "__offset", 0);
    runtime_.setField(handle, "__count", bytes.length);
    runtime_.setField(handle, "__position", position);
    return handle;
  };
  const openConnectionInput = (runtime_: Runtime, connectionHandle: number): number => {
    const connection = connectionOf(runtime_, connectionHandle);
    return makeStreamInput(runtime_, connection.input, connection.inputPosition);
  };
  runtime.registerNative(BT_STREAM_CONNECTION, "openInputStream", "()Ljava/io/InputStream;", (runtime_, args) =>
    openConnectionInput(runtime_, args[0]),
  );
  runtime.registerNative(BT_STREAM_CONNECTION, "openDataInputStream", "()Ljava/io/DataInputStream;", (runtime_, args) => {
    const stream = openConnectionInput(runtime_, args[0]);
    const data = runtime_.allocateObject("java/io/DataInputStream");
    runtime_.setField(data, "__in", stream);
    return data;
  });
  const openConnectionOutput = (runtime_: Runtime, connectionHandle: number): number => {
    const connection = connectionOf(runtime_, connectionHandle);
    return runtime_.allocateNative(BT_OUTPUT, {
      bytes: [],
      connection,
      runtime: runtime_,
    } satisfies BluetoothOutputHost);
  };
  runtime.registerNative(BT_STREAM_CONNECTION, "openOutputStream", "()Ljava/io/OutputStream;", (runtime_, args) =>
    openConnectionOutput(runtime_, args[0]),
  );
  runtime.registerNative(BT_STREAM_CONNECTION, "openDataOutputStream", "()Ljava/io/DataOutputStream;", (runtime_, args) => {
    const stream = openConnectionOutput(runtime_, args[0]);
    const data = runtime_.allocateObject("java/io/DataOutputStream");
    runtime_.setField(data, "__out", stream);
    return data;
  });
  runtime.registerNative(BT_STREAM_CONNECTION, "close", "()V", (runtime_, args) => {
    const connection = bluetoothStates.get(runtime_)?.connections.get(args[0]);
    if (connection) connection.closed = true;
    return undefined;
  });
  const writeOutputBytes = (runtime_: Runtime, output: BluetoothOutputHost, bytes: Uint8Array): void => {
    if (output.connection.closed) throwJava(runtime_, "java/io/IOException", "蓝牙连接已关闭");
    for (const byte of bytes) output.connection.output.push(byte & 0xff);
    try {
      output.connection.stream.onWrite?.(bytes);
    } catch {
      // 宿主写失败不能把 Java 侧卡死
    }
  };
  runtime.registerNative(BT_OUTPUT, "write", "(I)V", (runtime_, args) => {
    const output = runtime_.hostAt<BluetoothOutputHost>(args[0]);
    writeOutputBytes(runtime_, output, Uint8Array.of(args[1] & 0xff));
    return undefined;
  });
  runtime.registerNative(BT_OUTPUT, "write", "([BII)V", (runtime_, args) => {
    const output = runtime_.hostAt<BluetoothOutputHost>(args[0]);
    if (args[1] === 0) throwJava(runtime_, "java/lang/NullPointerException", "写入缓冲区为 null");
    const values = runtime_.arrayAt(args[1]).values;
    const offset = args[2] ?? 0;
    const length = args[3] ?? 0;
    if (offset < 0 || length < 0 || offset + length > values.length) {
      throwJava(runtime_, "java/lang/ArrayIndexOutOfBoundsException", "写入区间非法");
    }
    const bytes = new Uint8Array(length);
    for (let index = 0; index < length; index += 1) bytes[index] = values[offset + index]! & 0xff;
    writeOutputBytes(runtime_, output, bytes);
    return undefined;
  });
  const flushBluetoothOutput = (runtime_: Runtime, output: BluetoothOutputHost): void => {
    if (output.bytes.length > 0) {
      const bytes = Uint8Array.from(output.bytes, (value) => value & 0xff);
      output.bytes.length = 0;
      writeOutputBytes(runtime_, output, bytes);
    }
  };
  runtime.registerNative(BT_OUTPUT, "flush", "()V", (runtime_, args) => {
    flushBluetoothOutput(runtime_, runtime_.hostAt<BluetoothOutputHost>(args[0]));
    return undefined;
  });
  runtime.registerNative(BT_OUTPUT, "close", "()V", (runtime_, args) => {
    const output = runtime_.hostAt<BluetoothOutputHost>(args[0]);
    flushBluetoothOutput(runtime_, output);
    output.connection.closed = true;
    return undefined;
  });
}

/**
 * 供 Connector 分派 `btspp://`：无注入后端 / 后端拒绝连接时返回 null，
 * 由 Connector 统一抛 ConnectionNotFoundException。
 */
export function openBluetoothConnection(runtime: Runtime, url: string, mode = 3): number | null {
  const state = bluetoothStates.get(runtime);
  const backend = state?.backend;
  if (!state || !backend || backend.powerOn === false || !backend.openConnection) return null;
  let stream: BluetoothStream | undefined;
  try {
    stream = backend.openConnection(url, mode);
  } catch {
    stream = undefined;
  }
  if (!stream) return null;
  const handle = runtime.allocateNative(BT_STREAM_CONNECTION, {
    runtime,
    stream,
    input: stream.input ? stream.input.slice() : new Uint8Array(0),
    inputPosition: 0,
    output: [],
    mode,
    remoteAddress: url.match(/^btspp:\/\/([^/:;]+)/i)?.[1],
    closed: false,
  } satisfies BluetoothConnectionHost);
  state.connections.set(handle, runtime.hostAt<BluetoothConnectionHost>(handle));
  return handle;
}
