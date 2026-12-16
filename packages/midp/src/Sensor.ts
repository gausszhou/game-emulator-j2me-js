import {
  ClassFile,
  ConstantPool,
  JavaException,
  type Interpreter,
  type MethodInfo,
  type Runtime,
} from "@gausszhou/j2me-cldc";
import type {
  SensorChannelDescriptor,
  SensorDescriptor,
  SensorProvider,
  SensorSample,
} from "@gausszhou/j2me-pal";

/**
 * JSR-256 Mobile Sensor API 最小实现。
 *
 * 没有真实传感器硬件时 `SensorManager.findSensors` 返回空数组，`isSensorUrl`
 * 返回 false，条件推送/可用性推送按规范不触发；类形状与常量完整保留，
 * MIDlet 可以安全做传感器能力探测后走无传感器分支。
 *
 * 宿主可通过 PAL `SensorProvider` 注入传感器描述与采样函数；`SensorConnection.start`
 * 后由 `dispatchSensorEvents` 在宿主事件队列中周期采样并回调 `DataListener`。
 */
const PUBLIC = 0x0001;
const STATIC = 0x0008;
const FINAL = 0x0010;
const NATIVE = 0x0100;
const ABSTRACT = 0x0400;

const SENSOR_MANAGER = "javax/microedition/sensor/SensorManager";
const SENSOR_INFO = "javax/microedition/sensor/SensorInfo";
const SENSOR_CONNECTION = "javax/microedition/sensor/SensorConnection";
const CHANNEL_INFO = "javax/microedition/sensor/ChannelInfo";
const MEASUREMENT_RANGE = "javax/microedition/sensor/MeasurementRange";
const DATA = "javax/microedition/sensor/Data";
const DATA_LISTENER = "javax/microedition/sensor/DataListener";
const SENSOR_LISTENER = "javax/microedition/sensor/SensorListener";
const CONDITION = "javax/microedition/sensor/Condition";
const CONDITION_LISTENER = "javax/microedition/sensor/ConditionListener";
const LIMIT_CONDITION = "javax/microedition/sensor/LimitCondition";
const RANGE_CONDITION = "javax/microedition/sensor/RangeCondition";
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

const SENSOR_INFO_CONSTANTS: Record<string, number> = {
  CONTEXT_USER: 0,
  CONTEXT_AMBIENT: 1,
  CONTEXT_DEVICE: 2,
  CONTEXT_TYPE_USER: 0,
  CONTEXT_TYPE_AMBIENT: 1,
  CONTEXT_TYPE_DEVICE: 2,
  CONNECTION_SHORT_RANGE_WIRELESS: 1,
  CONNECTION_WIRED: 2,
  CONNECTION_WIRELESS: 3,
  CONNECTION_TYPE_SHORT_RANGE_WIRELESS: 1,
  CONNECTION_TYPE_WIRED: 2,
  CONNECTION_TYPE_WIRELESS: 3,
  MODEL_DEPRECATED: 0,
  MODEL_NEW: 1,
  MODEL_ANY: 2,
  PROP_LATENCY: 1,
  PROP_MAX_RATE: 2,
  PROP_MEASUREMENT_RANGE: 3,
  PROP_VENDOR: 4,
  PROP_DESCRIPTION: 5,
  PROP_CONNECTION_TYPE: 6,
  PROP_QUANTITY: 7,
  PROP_CONTEXT: 8,
  PROP_MODEL: 9,
};

const CHANNEL_INFO_CONSTANTS: Record<string, number> = {
  TYPE_DOUBLE: 1,
  TYPE_INT: 2,
  TYPE_OBJECT: 3,
};

const CONDITION_CONSTANTS: Record<string, number> = {
  OP_EQUALS: 0,
  OP_GREATER_THAN: 1,
  OP_GREATER_THAN_OR_EQUALS: 2,
  OP_LESS_THAN: 3,
  OP_LESS_THAN_OR_EQUALS: 4,
  OP_NOT_EQUALS: 5,
};

interface SensorInfoHost {
  descriptor: SensorDescriptor;
  channels?: number[];
}

interface ChannelInfoHost {
  descriptor: SensorDescriptor;
  channel: SensorChannelDescriptor;
  index: number;
  sensorInfo: number;
}

interface SensorConnectionHost {
  readonly runtime: Runtime;
  readonly descriptor: SensorDescriptor;
  readonly handle: number;
  readonly sensorInfo: number;
  readonly channels: number[];
  listener: number;
  maxBufferSize: number;
  bufferSize: number;
  active: boolean;
  closed: boolean;
  sequence: number;
}

interface SensorRuntimeState {
  provider?: SensorProvider;
  readonly infos: Map<string, number>;
  readonly connections: Map<number, SensorConnectionHost>;
  readonly listeners: number[];
}

const sensorStates = new WeakMap<Runtime, SensorRuntimeState>();

function sensorStateOf(runtime: Runtime): SensorRuntimeState {
  let state = sensorStates.get(runtime);
  if (!state) {
    state = { infos: new Map(), connections: new Map(), listeners: [] };
    sensorStates.set(runtime, state);
  }
  return state;
}

function findDescriptor(state: SensorRuntimeState, url: string): SensorDescriptor | undefined {
  const provider = state.provider;
  if (!provider) return undefined;
  const direct = provider.find?.(url);
  if (direct) return direct;
  const trimmed = url.trim();
  for (const sensor of provider.sensors()) {
    if (sensor.url === trimmed) return sensor;
  }
  // 支持 `sensor:quantity;context=ambient` 形式按 quantity/context 匹配。
  const parsed = parseSensorUrl(trimmed);
  if (!parsed) return undefined;
  return provider.sensors().find((sensor) => {
    const sensorParsed = parseSensorUrl(sensor.url);
    const quantity = sensor.quantity || sensorParsed?.quantity || "";
    if (parsed.quantity && parsed.quantity !== quantity) return false;
    const context = sensor.context ?? sensorParsed?.context;
    if (parsed.context !== undefined && context !== parsed.context) return false;
    return true;
  });
}

function parseSensorUrl(url: string): { quantity: string; context?: number } | undefined {
  const match = /^sensor:([^;?]+)(?:[;?](.*))?$/i.exec(url.trim());
  if (!match) return undefined;
  const quantity = match[1]!.trim();
  const rest = match[2] ?? "";
  let context: number | undefined;
  for (const part of rest.split(/[;&]/)) {
    const [rawKey, rawValue] = part.split("=");
    if (!rawKey) continue;
    const key = rawKey.trim().toLowerCase();
    const value = (rawValue ?? "").trim().toLowerCase();
    if (key === "context") {
      if (value === "user") context = SENSOR_INFO_CONSTANTS.CONTEXT_USER!;
      else if (value === "ambient") context = SENSOR_INFO_CONSTANTS.CONTEXT_AMBIENT!;
      else if (value === "device") context = SENSOR_INFO_CONSTANTS.CONTEXT_DEVICE!;
    }
  }
  return { quantity, context };
}

function contextNameToValue(value: string): number | undefined {
  switch (value.trim().toLowerCase()) {
    case "":
    case "any":
      return undefined;
    case "user":
      return SENSOR_INFO_CONSTANTS.CONTEXT_USER!;
    case "ambient":
      return SENSOR_INFO_CONSTANTS.CONTEXT_AMBIENT!;
    case "device":
      return SENSOR_INFO_CONSTANTS.CONTEXT_DEVICE!;
    default:
      return undefined;
  }
}

/** 由 DisplayHost 事件循环调用：给活动连接采样并回调 DataListener。 */
export function dispatchSensorEvents(interpreter: Interpreter): number {
  const runtime = interpreter.runtime;
  const state = sensorStates.get(runtime);
  if (!state) return 0;
  let count = 0;
  for (const connection of state.connections.values()) {
    if (!connection.active || connection.closed || connection.listener === 0) continue;
    let sample: SensorSample | undefined;
    try {
      sample = connection.descriptor.poll?.();
    } catch {
      sample = undefined;
    }
    if (!sample) continue;
    const dataHandle = runtime.allocateNative(DATA, {
      sample,
      sequence: ++connection.sequence,
      channels: connection.descriptor.channels,
    });
    interpreter.invokeNested(
      connection.listener,
      "dataReceived",
      "(Ljavax/microedition/sensor/SensorConnection;Ljavax/microedition/sensor/Data;Z)V",
      [connection.handle, dataHandle, 1],
    );
    count += 1;
    if (count >= 64) break;
  }
  return count;
}

function intArray(runtime: Runtime, values: readonly number[]): number {
  const array = runtime.allocateArray("I", values.length);
  runtime.arrayAt(array).values.splice(0, values.length, ...values);
  return array;
}

function stringArray(runtime: Runtime, values: readonly string[]): number {
  const array = runtime.allocateArray("Ljava/lang/String;", values.length);
  const target = runtime.arrayAt(array).values;
  for (let index = 0; index < values.length; index += 1) {
    target[index] = runtime.internString(values[index]!);
  }
  return array;
}

export function installSensor(runtime: Runtime, provider?: SensorProvider): void {
  if (runtime.getClass(SENSOR_MANAGER)) return;
  const sensorState = sensorStateOf(runtime);
  sensorState.provider = provider;

  runtime.defineCoreClass(
    classDef(
      SENSOR_INFO,
      "java/lang/Object",
      [
        nativeMethod("getUrl", "()Ljava/lang/String;"),
        nativeMethod("getDescription", "()Ljava/lang/String;"),
        nativeMethod("getModel", "()I"),
        nativeMethod("getQuantity", "()Ljava/lang/String;"),
        nativeMethod("getContext", "()I"),
        nativeMethod("getConnectionType", "()I"),
        nativeMethod("isAvailabilityPushSupported", "()Z"),
        nativeMethod("isConditionPushSupported", "()Z"),
        nativeMethod("getProperty", "(I)Ljava/lang/String;"),
        nativeMethod("getChannelInfos", "()[Ljavax/microedition/sensor/ChannelInfo;"),
        nativeMethod("checkSensorChannel", "(I)Z"),
      ],
      SENSOR_INFO_CONSTANTS,
    ),
  );
  setInts(runtime, SENSOR_INFO, SENSOR_INFO_CONSTANTS);

  runtime.defineCoreClass(
    classDef(
      CHANNEL_INFO,
      "java/lang/Object",
      [
        nativeMethod("getDataType", "()I"),
        nativeMethod("getMeasurementRanges", "()[Ljavax/microedition/sensor/MeasurementRange;"),
        nativeMethod("getName", "()Ljava/lang/String;"),
        nativeMethod("getUnit", "()Ljava/lang/String;"),
        nativeMethod("getScale", "()I"),
        nativeMethod("getSensorInfo", "()Ljavax/microedition/sensor/SensorInfo;"),
      ],
      CHANNEL_INFO_CONSTANTS,
    ),
  );
  setInts(runtime, CHANNEL_INFO, CHANNEL_INFO_CONSTANTS);

  runtime.defineCoreClass(
    classDef(MEASUREMENT_RANGE, "java/lang/Object", [
      nativeMethod("getLargestValue", "()D"),
      nativeMethod("getSmallestValue", "()D"),
      nativeMethod("getResolution", "()D"),
      nativeMethod("isLargestValueExclusive", "()Z"),
      nativeMethod("isSmallestValueExclusive", "()Z"),
    ]),
  );

  runtime.defineCoreClass(
    classDef(DATA, "java/lang/Object", [
      nativeMethod("getTimestamp", "()J"),
      nativeMethod("getIntValues", "(I)[I"),
      nativeMethod("getDoubleValues", "(I)[D"),
      nativeMethod("getObjectValues", "(I)[Ljava/lang/Object;"),
      nativeMethod("getSequenceNumber", "()I"),
      nativeMethod("isValid", "()Z"),
    ]),
  );

  runtime.defineCoreClass(
    classDef(DATA_LISTENER, "java/lang/Object", [
      abstractMethod("dataReceived", "(Ljavax/microedition/sensor/SensorConnection;Ljavax/microedition/sensor/Data;Z)V"),
    ]),
  );
  runtime.defineCoreClass(
    classDef(SENSOR_LISTENER, "java/lang/Object", [
      abstractMethod("sensorDetected", "(Ljavax/microedition/sensor/SensorInfo;)V"),
      abstractMethod("sensorRemoved", "(Ljavax/microedition/sensor/SensorInfo;)V"),
    ]),
  );
  runtime.defineCoreClass(
    classDef(CONDITION, "java/lang/Object", [
      nativeMethod("isMet", "()Z"),
      nativeMethod("getChannelName", "()Ljava/lang/String;"),
      nativeMethod("getOperator", "()I"),
    ], CONDITION_CONSTANTS),
  );
  setInts(runtime, CONDITION, CONDITION_CONSTANTS);
  runtime.defineCoreClass(
    classDef(LIMIT_CONDITION, CONDITION, [
      nativeMethod("getLimit", "()D"),
      nativeMethod("getInclusive", "()Z"),
    ]),
  );
  runtime.defineCoreClass(
    classDef(RANGE_CONDITION, CONDITION, [
      nativeMethod("getLowerLimit", "()D"),
      nativeMethod("getUpperLimit", "()D"),
      nativeMethod("getLowerInclusive", "()Z"),
      nativeMethod("getUpperInclusive", "()Z"),
    ]),
  );
  runtime.defineCoreClass(
    classDef(CONDITION_LISTENER, "java/lang/Object", [
      abstractMethod("conditionMet", "(Ljavax/microedition/sensor/Condition;)V"),
      abstractMethod("conditionNotMet", "(Ljavax/microedition/sensor/Condition;)V"),
    ]),
  );

  runtime.defineCoreClass(
    classDef(SENSOR_CONNECTION, CONNECTION, [
      nativeMethod("getSensorInfo", "()Ljavax/microedition/sensor/SensorInfo;"),
      nativeMethod("getChannel", "(I)Ljavax/microedition/sensor/ChannelInfo;"),
      nativeMethod("getChannel", "(Ljava/lang/String;)Ljavax/microedition/sensor/ChannelInfo;"),
      nativeMethod("getChannels", "()[Ljavax/microedition/sensor/ChannelInfo;"),
      nativeMethod("getChannelNames", "()[Ljava/lang/String;"),
      nativeMethod("getMaxBufferSize", "()I"),
      nativeMethod("getBufferSize", "()I"),
      nativeMethod("setBufferSize", "(I)V"),
      nativeMethod("start", "()V"),
      nativeMethod("stop", "()V"),
      nativeMethod("setDataListener", "(Ljavax/microedition/sensor/DataListener;I)V"),
      nativeMethod("removeDataListener", "()V"),
      nativeMethod("isConditionPushSupported", "()Z"),
      nativeMethod("getConditionListener", "()Ljavax/microedition/sensor/ConditionListener;"),
      nativeMethod("setConditionListener", "(Ljavax/microedition/sensor/ConditionListener;)V"),
      nativeMethod("removeConditionListener", "()V"),
      nativeMethod("getConditions", "()[Ljavax/microedition/sensor/Condition;"),
      nativeMethod("close", "()V"),
    ]),
  );

  runtime.defineCoreClass(
    classDef(SENSOR_MANAGER, "java/lang/Object", [
      nativeMethod("findSensors", "(Ljava/lang/String;)[Ljavax/microedition/sensor/SensorInfo;", true),
      nativeMethod("findSensors", "(Ljava/lang/String;Ljava/lang/String;)[Ljavax/microedition/sensor/SensorInfo;", true),
      nativeMethod("findSensors", "(Ljava/lang/String;Ljava/lang/String;I)[Ljavax/microedition/sensor/SensorInfo;", true),
      nativeMethod("getSensor", "(Ljavax/microedition/sensor/SensorInfo;)Ljavax/microedition/sensor/SensorConnection;", true),
      nativeMethod("getSensor", "(Ljava/lang/String;)Ljavax/microedition/sensor/SensorConnection;", true),
      nativeMethod("isSensorUrl", "(Ljava/lang/String;Ljavax/microedition/sensor/SensorInfo;)Z", true),
      nativeMethod("addSensorListener", "(Ljavax/microedition/sensor/SensorListener;)V", true),
      nativeMethod("removeSensorListener", "(Ljavax/microedition/sensor/SensorListener;)V", true),
    ]),
  );

  const sensorInfoOf = (runtime_: Runtime, descriptor: SensorDescriptor): number => {
    const state = sensorStateOf(runtime_);
    const existing = state.infos.get(descriptor.url);
    if (existing !== undefined) return existing;
    const handle = runtime_.allocateNative(SENSOR_INFO, { descriptor } satisfies SensorInfoHost);
    state.infos.set(descriptor.url, handle);
    return handle;
  };
  const channelInfoOf = (runtime_: Runtime, info: SensorInfoHost, index: number): number => {
    const channels = info.channels ?? (info.channels = []);
    if (channels[index] !== undefined) return channels[index]!;
    const sensorInfoHandle = sensorStateOf(runtime_).infos.get(info.descriptor.url)!;
    const channelHandle = runtime_.allocateNative(CHANNEL_INFO, {
      descriptor: info.descriptor,
      channel: info.descriptor.channels[index]!,
      index,
      sensorInfo: sensorInfoHandle,
    } satisfies ChannelInfoHost);
    channels[index] = channelHandle;
    return channelHandle;
  };
  const connectionOf = (runtime_: Runtime, handle: number): SensorConnectionHost => {
    if (handle === 0) throwJava(runtime_, "java/lang/NullPointerException", "SensorConnection 为 null");
    const connection = sensorStateOf(runtime_).connections.get(handle);
    if (!connection) throwJava(runtime_, "java/lang/IllegalArgumentException", "无效的 SensorConnection");
    if (connection.closed) throwJava(runtime_, "java/io/IOException", "SensorConnection 已关闭");
    return connection;
  };
  const openConnection = (runtime_: Runtime, descriptor: SensorDescriptor): number => {
    const state = sensorStateOf(runtime_);
    const sensorInfo = sensorInfoOf(runtime_, descriptor);
    const infoHost = runtime_.hostAt<SensorInfoHost>(sensorInfo);
    const channelHandles = descriptor.channels.map((_, index) => channelInfoOf(runtime_, infoHost, index));
    const handle = runtime_.allocateNative(SENSOR_CONNECTION, {
      runtime: runtime_,
      descriptor,
      handle: 0,
      sensorInfo,
      channels: channelHandles,
      listener: 0,
      maxBufferSize: 0,
      bufferSize: 0,
      active: false,
      closed: false,
      sequence: 0,
    } satisfies SensorConnectionHost);
    const connection = runtime_.hostAt<SensorConnectionHost>(handle);
    (connection as { handle: number }).handle = handle;
    state.connections.set(handle, connection);
    return handle;
  };

  const findSensors = (
    runtime_: Runtime,
    quantityArg: number,
    contextArg: number | undefined,
    modelArg: number | undefined,
  ): number[] => {
    const state = sensorStateOf(runtime_);
    const provider = state.provider;
    if (!provider) return [];
    const quantity = quantityArg === 0 ? "" : runtime_.stringAt(quantityArg);
    const parsed = parseSensorUrl(quantity);
    const wantedQuantity = parsed?.quantity ?? quantity;
    const wantedContext = parsed?.context ?? (contextArg === 0 || contextArg === undefined ? undefined : contextNameToValue(runtime_.stringAt(contextArg)));
    const wantedModel = modelArg ?? SENSOR_INFO_CONSTANTS.MODEL_ANY!;
    return provider
      .sensors()
      .filter((sensor) => {
        const sensorParsed = parseSensorUrl(sensor.url);
        const sensorQuantity = sensor.quantity || sensorParsed?.quantity || "";
        if (wantedQuantity && !sensorQuantity.toLowerCase().startsWith(wantedQuantity.toLowerCase())) return false;
        if (wantedContext !== undefined && (sensor.context ?? sensorParsed?.context) !== wantedContext) return false;
        const model = sensor.model ?? SENSOR_INFO_CONSTANTS.MODEL_NEW!;
        if (wantedModel !== SENSOR_INFO_CONSTANTS.MODEL_ANY && model !== wantedModel) return false;
        return true;
      })
      .map((sensor) => sensorInfoOf(runtime_, sensor));
  };

  for (const descriptor of [
    "(Ljava/lang/String;)[Ljavax/microedition/sensor/SensorInfo;",
    "(Ljava/lang/String;Ljava/lang/String;)[Ljavax/microedition/sensor/SensorInfo;",
    "(Ljava/lang/String;Ljava/lang/String;I)[Ljavax/microedition/sensor/SensorInfo;",
  ]) {
    runtime.registerNative(SENSOR_MANAGER, "findSensors", descriptor, (runtime_, args) => {
      const matches = findSensors(
        runtime_,
        args[0] ?? 0,
        descriptor.includes("Ljava/lang/String;L") ? args[1] : undefined,
        descriptor.endsWith(")I") ? args[2] : undefined,
      );
      const array = runtime_.allocateArray("Ljavax/microedition/sensor/SensorInfo;", matches.length);
      runtime_.arrayAt(array).values.splice(0, matches.length, ...matches);
      return array;
    });
  }
  runtime.registerNative(
    SENSOR_MANAGER,
    "getSensor",
    "(Ljavax/microedition/sensor/SensorInfo;)Ljavax/microedition/sensor/SensorConnection;",
    (runtime_, args) => {
      if (args[0] === 0) return 0;
      const info = runtime_.hostAt<SensorInfoHost>(args[0] as number);
      if (!info) return 0;
      return openConnection(runtime_, info.descriptor);
    },
  );
  runtime.registerNative(
    SENSOR_MANAGER,
    "getSensor",
    "(Ljava/lang/String;)Ljavax/microedition/sensor/SensorConnection;",
    (runtime_, args) => {
      if (args[0] === 0) return 0;
      const descriptor = findDescriptor(sensorStateOf(runtime_), runtime_.stringAt(args[0]));
      return descriptor ? openConnection(runtime_, descriptor) : 0;
    },
  );
  runtime.registerNative(SENSOR_MANAGER, "isSensorUrl", "(Ljava/lang/String;Ljavax/microedition/sensor/SensorInfo;)Z", (runtime_, args) => {
    if (args[0] === 0) return 0;
    const url = runtime_.stringAt(args[0]);
    const parsed = parseSensorUrl(url);
    if (!parsed) return 0;
    if (args[1] !== 0) {
      const info = runtime_.hostAt<SensorInfoHost>(args[1] as number);
      const descriptor = info?.descriptor;
      if (!descriptor) return 0;
      const sensorParsed = parseSensorUrl(descriptor.url);
      const quantity = descriptor.quantity || sensorParsed?.quantity || "";
      if (parsed.quantity && parsed.quantity !== quantity) return 0;
      const context = descriptor.context ?? sensorParsed?.context;
      if (parsed.context !== undefined && context !== parsed.context) return 0;
      return 1;
    }
    return findDescriptor(sensorStateOf(runtime_), url) ? 1 : 0;
  });
  runtime.registerNative(SENSOR_MANAGER, "addSensorListener", "(Ljavax/microedition/sensor/SensorListener;)V", (_runtime, args) => {
    const state = sensorStateOf(_runtime);
    if (args[0] !== 0 && !state.listeners.includes(args[0]!)) state.listeners.push(args[0]!);
    return undefined;
  });
  runtime.registerNative(SENSOR_MANAGER, "removeSensorListener", "(Ljavax/microedition/sensor/SensorListener;)V", (runtime_, args) => {
    const state = sensorStateOf(runtime_);
    state.listeners.splice(0, state.listeners.length, ...state.listeners.filter((listener) => listener !== args[0]));
    return undefined;
  });

  // ---- SensorInfo -----------------------------------------------------------
  const infoOf = (runtime_: Runtime, handle: number): SensorInfoHost => {
    if (handle === 0) throwJava(runtime_, "java/lang/NullPointerException", "SensorInfo 为 null");
    return runtime_.hostAt<SensorInfoHost>(handle);
  };
  runtime.registerNative(SENSOR_INFO, "getUrl", "()Ljava/lang/String;", (runtime_, args) =>
    runtime_.internString(infoOf(runtime_, args[0]!).descriptor.url),
  );
  runtime.registerNative(SENSOR_INFO, "getDescription", "()Ljava/lang/String;", (runtime_, args) =>
    runtime_.internString(infoOf(runtime_, args[0]!).descriptor.description),
  );
  runtime.registerNative(SENSOR_INFO, "getModel", "()I", (runtime_, args) =>
    infoOf(runtime_, args[0]!).descriptor.model ?? SENSOR_INFO_CONSTANTS.MODEL_NEW!,
  );
  runtime.registerNative(SENSOR_INFO, "getQuantity", "()Ljava/lang/String;", (runtime_, args) =>
    runtime_.internString(infoOf(runtime_, args[0]!).descriptor.quantity),
  );
  runtime.registerNative(SENSOR_INFO, "getContext", "()I", (runtime_, args) =>
    infoOf(runtime_, args[0]!).descriptor.context ?? SENSOR_INFO_CONSTANTS.CONTEXT_USER!,
  );
  runtime.registerNative(SENSOR_INFO, "getConnectionType", "()I", (runtime_, args) =>
    infoOf(runtime_, args[0]!).descriptor.connectionType ?? 0,
  );
  runtime.registerNative(SENSOR_INFO, "isAvailabilityPushSupported", "()Z", (runtime_, args) =>
    infoOf(runtime_, args[0]!).descriptor.availabilityPushSupported ? 1 : 0,
  );
  runtime.registerNative(SENSOR_INFO, "isConditionPushSupported", "()Z", (runtime_, args) =>
    infoOf(runtime_, args[0]!).descriptor.conditionPushSupported ? 1 : 0,
  );
  runtime.registerNative(SENSOR_INFO, "getProperty", "(I)Ljava/lang/String;", (runtime_, args) => {
    const descriptor = infoOf(runtime_, args[0]!).descriptor;
    let value: string | undefined;
    switch (args[1]) {
      case SENSOR_INFO_CONSTANTS.PROP_VENDOR:
        value = descriptor.vendor;
        break;
      case SENSOR_INFO_CONSTANTS.PROP_LATENCY:
        value = descriptor.latency === undefined ? undefined : String(descriptor.latency);
        break;
      case SENSOR_INFO_CONSTANTS.PROP_MAX_RATE:
        value = descriptor.maxRate === undefined ? undefined : String(descriptor.maxRate);
        break;
      case SENSOR_INFO_CONSTANTS.PROP_DESCRIPTION:
        value = descriptor.description;
        break;
      case SENSOR_INFO_CONSTANTS.PROP_CONNECTION_TYPE:
        value = String(descriptor.connectionType ?? 0);
        break;
      case SENSOR_INFO_CONSTANTS.PROP_QUANTITY:
        value = descriptor.quantity;
        break;
      case SENSOR_INFO_CONSTANTS.PROP_CONTEXT:
        value = String(descriptor.context ?? 0);
        break;
      case SENSOR_INFO_CONSTANTS.PROP_MODEL:
        value = String(descriptor.model ?? SENSOR_INFO_CONSTANTS.MODEL_NEW!);
        break;
      default:
        value = undefined;
    }
    return value === undefined ? 0 : runtime_.internString(value);
  });
  runtime.registerNative(SENSOR_INFO, "getChannelInfos", "()[Ljavax/microedition/sensor/ChannelInfo;", (runtime_, args) => {
    const info = infoOf(runtime_, args[0]!);
    const handles = info.descriptor.channels.map((_, index) => channelInfoOf(runtime_, info, index));
    const array = runtime_.allocateArray("Ljavax/microedition/sensor/ChannelInfo;", handles.length);
    runtime_.arrayAt(array).values.splice(0, handles.length, ...handles);
    return array;
  });
  runtime.registerNative(SENSOR_INFO, "checkSensorChannel", "(I)Z", (runtime_, args) => {
    const info = infoOf(runtime_, args[0]!);
    return args[1] >= 0 && args[1] < info.descriptor.channels.length ? 1 : 0;
  });

  // ---- ChannelInfo / MeasurementRange --------------------------------------
  const channelOf = (runtime_: Runtime, handle: number): ChannelInfoHost => {
    if (handle === 0) throwJava(runtime_, "java/lang/NullPointerException", "ChannelInfo 为 null");
    return runtime_.hostAt<ChannelInfoHost>(handle);
  };
  runtime.registerNative(CHANNEL_INFO, "getDataType", "()I", (runtime_, args) =>
    channelOf(runtime_, args[0]!).channel.dataType,
  );
  runtime.registerNative(CHANNEL_INFO, "getName", "()Ljava/lang/String;", (runtime_, args) =>
    runtime_.internString(channelOf(runtime_, args[0]!).channel.name),
  );
  runtime.registerNative(CHANNEL_INFO, "getUnit", "()Ljava/lang/String;", (runtime_, args) =>
    runtime_.internString(channelOf(runtime_, args[0]!).channel.unit),
  );
  runtime.registerNative(CHANNEL_INFO, "getScale", "()I", (runtime_, args) =>
    channelOf(runtime_, args[0]!).channel.scale ?? 0,
  );
  runtime.registerNative(CHANNEL_INFO, "getSensorInfo", "()Ljavax/microedition/sensor/SensorInfo;", (runtime_, args) =>
    channelOf(runtime_, args[0]!).sensorInfo,
  );
  runtime.registerNative(
    CHANNEL_INFO,
    "getMeasurementRanges",
    "()[Ljavax/microedition/sensor/MeasurementRange;",
    (runtime_, args) => {
      const range = channelOf(runtime_, args[0]!).channel.range;
      if (!range) return runtime_.allocateArray("Ljavax/microedition/sensor/MeasurementRange;", 0);
      const handle = runtime_.allocateNative(MEASUREMENT_RANGE, {
        smallest: range.smallest,
        largest: range.largest,
        resolution: range.resolution,
        smallestExclusive: Boolean(range.smallestExclusive),
        largestExclusive: Boolean(range.largestExclusive),
      });
      const array = runtime_.allocateArray("Ljavax/microedition/sensor/MeasurementRange;", 1);
      runtime_.arrayAt(array).values[0] = handle;
      return array;
    },
  );
  for (const [method, field] of [
    ["getLargestValue", "largest"],
    ["getSmallestValue", "smallest"],
    ["getResolution", "resolution"],
  ] as const) {
    runtime.registerNative(MEASUREMENT_RANGE, method, "()D", (runtime_, args) => {
      const range = runtime_.hostAt<Record<string, number>>(args[0]!);
      return range?.[field] ?? 0;
    });
  }
  for (const [method, field] of [
    ["isLargestValueExclusive", "largestExclusive"],
    ["isSmallestValueExclusive", "smallestExclusive"],
  ] as const) {
    runtime.registerNative(MEASUREMENT_RANGE, method, "()Z", (runtime_, args) => {
      const range = runtime_.hostAt<Record<string, boolean>>(args[0]!);
      return range?.[field] ? 1 : 0;
    });
  }

  // ---- SensorConnection ----------------------------------------------------
  runtime.registerNative(SENSOR_CONNECTION, "getSensorInfo", "()Ljavax/microedition/sensor/SensorInfo;", (runtime_, args) =>
    connectionOf(runtime_, args[0]!).sensorInfo,
  );
  runtime.registerNative(SENSOR_CONNECTION, "getChannel", "(I)Ljavax/microedition/sensor/ChannelInfo;", (runtime_, args) => {
    const connection = connectionOf(runtime_, args[0]!);
    if (args[1] < 0 || args[1] >= connection.channels.length) {
      throwJava(runtime_, "java/lang/IllegalArgumentException", `通道下标越界：${args[1]}`);
    }
    return connection.channels[args[1]]!;
  });
  runtime.registerNative(SENSOR_CONNECTION, "getChannel", "(Ljava/lang/String;)Ljavax/microedition/sensor/ChannelInfo;", (runtime_, args) => {
    const connection = connectionOf(runtime_, args[0]!);
    if (args[1] === 0) return 0;
    const name = runtime_.stringAt(args[1]);
    const index = connection.descriptor.channels.findIndex((channel) => channel.name === name);
    return index < 0 ? 0 : connection.channels[index]!;
  });
  runtime.registerNative(SENSOR_CONNECTION, "getChannels", "()[Ljavax/microedition/sensor/ChannelInfo;", (runtime_, args) => {
    const connection = connectionOf(runtime_, args[0]!);
    const array = runtime_.allocateArray("Ljavax/microedition/sensor/ChannelInfo;", connection.channels.length);
    runtime_.arrayAt(array).values.splice(0, connection.channels.length, ...connection.channels);
    return array;
  });
  runtime.registerNative(SENSOR_CONNECTION, "getChannelNames", "()[Ljava/lang/String;", (runtime_, args) =>
    stringArray(runtime_, connectionOf(runtime_, args[0]!).descriptor.channels.map((channel) => channel.name)),
  );
  runtime.registerNative(SENSOR_CONNECTION, "getMaxBufferSize", "()I", (runtime_, args) =>
    connectionOf(runtime_, args[0]!).maxBufferSize,
  );
  runtime.registerNative(SENSOR_CONNECTION, "getBufferSize", "()I", (runtime_, args) =>
    connectionOf(runtime_, args[0]!).bufferSize,
  );
  runtime.registerNative(SENSOR_CONNECTION, "setBufferSize", "(I)V", (runtime_, args) => {
    const connection = connectionOf(runtime_, args[0]!);
    if ((args[1] ?? 0) < 1) throwJava(runtime_, "java/lang/IllegalArgumentException", "缓冲区大小必须大于 0");
    connection.bufferSize = args[1]!;
    if (connection.maxBufferSize < connection.bufferSize) connection.maxBufferSize = connection.bufferSize;
    return undefined;
  });
  runtime.registerNative(SENSOR_CONNECTION, "start", "()V", (runtime_, args) => {
    connectionOf(runtime_, args[0]!).active = true;
    return undefined;
  });
  runtime.registerNative(SENSOR_CONNECTION, "stop", "()V", (runtime_, args) => {
    connectionOf(runtime_, args[0]!).active = false;
    return undefined;
  });
  runtime.registerNative(SENSOR_CONNECTION, "setDataListener", "(Ljavax/microedition/sensor/DataListener;I)V", (runtime_, args) => {
    const connection = connectionOf(runtime_, args[0]!);
    if ((args[2] ?? 0) < 1) throwJava(runtime_, "java/lang/IllegalArgumentException", "maxBufferSize 必须大于 0");
    connection.listener = args[1] ?? 0;
    connection.maxBufferSize = args[2]!;
    if (connection.bufferSize < 1) connection.bufferSize = args[2]!;
    return undefined;
  });
  runtime.registerNative(SENSOR_CONNECTION, "removeDataListener", "()V", (runtime_, args) => {
    connectionOf(runtime_, args[0]!).listener = 0;
    return undefined;
  });
  runtime.registerNative(SENSOR_CONNECTION, "isConditionPushSupported", "()Z", (runtime_, args) =>
    connectionOf(runtime_, args[0]!).descriptor.conditionPushSupported ? 1 : 0,
  );
  runtime.registerNative(SENSOR_CONNECTION, "getConditions", "()[Ljavax/microedition/sensor/Condition;", (runtime_) =>
    runtime_.allocateArray("Ljavax/microedition/sensor/Condition;", 0),
  );
  runtime.registerNative(SENSOR_CONNECTION, "getConditionListener", "()Ljavax/microedition/sensor/ConditionListener;", () => 0);
  runtime.registerNative(SENSOR_CONNECTION, "setConditionListener", "(Ljavax/microedition/sensor/ConditionListener;)V", (runtime_) => {
    throwJava(runtime_, "java/lang/UnsupportedOperationException", "当前设备不支持传感器条件推送");
  });
  runtime.registerNative(SENSOR_CONNECTION, "removeConditionListener", "()V", () => undefined);
  runtime.registerNative(SENSOR_CONNECTION, "close", "()V", (runtime_, args) => {
    const state = sensorStateOf(runtime_);
    const connection = state.connections.get(args[0]!);
    if (connection) {
      connection.closed = true;
      connection.active = false;
      connection.listener = 0;
    }
    return undefined;
  });

  // ---- Data ----------------------------------------------------------------
  interface SensorDataHost {
    sample: SensorSample;
    sequence: number;
    channels: readonly SensorChannelDescriptor[];
  }
  const dataOf = (runtime_: Runtime, handle: number): SensorDataHost => {
    if (handle === 0) throwJava(runtime_, "java/lang/NullPointerException", "Data 为 null");
    return runtime_.hostAt<SensorDataHost>(handle);
  };
  runtime.registerNative(DATA, "getTimestamp", "()J", (runtime_, args) => dataOf(runtime_, args[0]!).sample.timestamp ?? Date.now());
  runtime.registerNative(DATA, "getSequenceNumber", "()I", (runtime_, args) => dataOf(runtime_, args[0]!).sequence);
  runtime.registerNative(DATA, "isValid", "()Z", (runtime_, args) => (dataOf(runtime_, args[0]!).sample.valid === false ? 0 : 1));
  runtime.registerNative(DATA, "getIntValues", "(I)[I", (runtime_, args) => {
    const data = dataOf(runtime_, args[0]!);
    const index = args[1] ?? 0;
    if (index < 0 || index >= data.channels.length) {
      throwJava(runtime_, "java/lang/IllegalArgumentException", `通道下标越界：${index}`);
    }
    const name = data.channels[index]!.name;
    return intArray(runtime_, [Math.trunc(data.sample.values[name] ?? 0) | 0]);
  });
  runtime.registerNative(DATA, "getDoubleValues", "(I)[D", (runtime_, args) => {
    const data = dataOf(runtime_, args[0]!);
    const index = args[1] ?? 0;
    if (index < 0 || index >= data.channels.length) {
      throwJava(runtime_, "java/lang/IllegalArgumentException", `通道下标越界：${index}`);
    }
    const name = data.channels[index]!.name;
    const array = runtime_.allocateArray("D", 1);
    runtime_.arrayAt(array).values[0] = data.sample.values[name] ?? 0;
    return array;
  });
  runtime.registerNative(DATA, "getObjectValues", "(I)[Ljava/lang/Object;", (runtime_, args) => {
    const data = dataOf(runtime_, args[0]!);
    const index = args[1] ?? 0;
    if (index < 0 || index >= data.channels.length) {
      throwJava(runtime_, "java/lang/IllegalArgumentException", `通道下标越界：${index}`);
    }
    const name = data.channels[index]!.name;
    const value = data.sample.values[name] ?? 0;
    const boxed = runtime_.allocateObject("java/lang/Double");
    runtime_.setField(boxed, "__value", value);
    const array = runtime_.allocateArray("Ljava/lang/Object;", 1);
    runtime_.arrayAt(array).values[0] = boxed;
    return array;
  });

  // ---- 条件对象（无 provider 条件定义时保持安全默认） -----------------------
  runtime.registerNative(CONDITION, "isMet", "()Z", () => 0);
  runtime.registerNative(CONDITION, "getChannelName", "()Ljava/lang/String;", (runtime_) => runtime_.internString(""));
  runtime.registerNative(CONDITION, "getOperator", "()I", () => 0);
  for (const [className, methods] of [
    [LIMIT_CONDITION, [
      ["getLimit", "()D"],
      ["getInclusive", "()Z"],
    ]],
    [RANGE_CONDITION, [
      ["getLowerLimit", "()D"],
      ["getUpperLimit", "()D"],
      ["getLowerInclusive", "()Z"],
      ["getUpperInclusive", "()Z"],
    ]],
  ] as const) {
    for (const [method, descriptor] of methods) {
      runtime.registerNative(className, method, descriptor, () => 0);
    }
  }
}
