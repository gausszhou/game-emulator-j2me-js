import {
  ClassFile,
  ConstantPool,
  JavaException,
  type MethodInfo,
  type Runtime,
} from "@gausszhou/j2me-cldc";

/**
 * JSR-256 Mobile Sensor API 最小实现。
 *
 * 没有真实传感器硬件时 `SensorManager.findSensors` 返回空数组，`isSensorUrl`
 * 返回 false，条件推送/可用性推送按规范不触发；类形状与常量完整保留，
 * MIDlet 可以安全做传感器能力探测后走无传感器分支。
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

export function installSensor(runtime: Runtime): void {
  if (runtime.getClass(SENSOR_MANAGER)) return;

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

  for (const descriptor of [
    "(Ljava/lang/String;)[Ljavax/microedition/sensor/SensorInfo;",
    "(Ljava/lang/String;Ljava/lang/String;)[Ljavax/microedition/sensor/SensorInfo;",
    "(Ljava/lang/String;Ljava/lang/String;I)[Ljavax/microedition/sensor/SensorInfo;",
  ]) {
    runtime.registerNative(SENSOR_MANAGER, "findSensors", descriptor, (runtime_) =>
      runtime_.allocateArray("Ljavax/microedition/sensor/SensorInfo;", 0),
    );
  }
  runtime.registerNative(
    SENSOR_MANAGER,
    "getSensor",
    "(Ljavax/microedition/sensor/SensorInfo;)Ljavax/microedition/sensor/SensorConnection;",
    () => 0,
  );
  runtime.registerNative(
    SENSOR_MANAGER,
    "getSensor",
    "(Ljava/lang/String;)Ljavax/microedition/sensor/SensorConnection;",
    () => 0,
  );
  runtime.registerNative(SENSOR_MANAGER, "isSensorUrl", "(Ljava/lang/String;Ljavax/microedition/sensor/SensorInfo;)Z", () => 0);
  runtime.registerNative(SENSOR_MANAGER, "addSensorListener", "(Ljavax/microedition/sensor/SensorListener;)V", () => undefined);
  runtime.registerNative(SENSOR_MANAGER, "removeSensorListener", "(Ljavax/microedition/sensor/SensorListener;)V", () => undefined);

  // 没有传感器硬件时的安全降级：所有条件相关操作均不可用。
  runtime.registerNative(SENSOR_CONNECTION, "isConditionPushSupported", "()Z", () => 0);
  runtime.registerNative(SENSOR_CONNECTION, "getConditions", "()[Ljavax/microedition/sensor/Condition;", (runtime_) =>
    runtime_.allocateArray("Ljavax/microedition/sensor/Condition;", 0),
  );
  runtime.registerNative(SENSOR_CONNECTION, "getConditionListener", "()Ljavax/microedition/sensor/ConditionListener;", () => 0);
  runtime.registerNative(SENSOR_CONNECTION, "setConditionListener", "(Ljavax/microedition/sensor/ConditionListener;)V", (runtime_) => {
    throwJava(runtime_, "java/lang/UnsupportedOperationException", "当前设备不支持传感器条件推送");
  });
  runtime.registerNative(SENSOR_CONNECTION, "removeConditionListener", "()V", () => undefined);
  for (const [method, descriptor] of [
    ["getSensorInfo", "()Ljavax/microedition/sensor/SensorInfo;"],
    ["getChannel", "(I)Ljavax/microedition/sensor/ChannelInfo;"],
    ["getChannel", "(Ljava/lang/String;)Ljavax/microedition/sensor/ChannelInfo;"],
    ["getChannels", "()[Ljavax/microedition/sensor/ChannelInfo;"],
    ["getChannelNames", "()[Ljava/lang/String;"],
    ["getMaxBufferSize", "()I"],
    ["getBufferSize", "()I"],
    ["setBufferSize", "(I)V"],
    ["start", "()V"],
    ["stop", "()V"],
    ["setDataListener", "(Ljavax/microedition/sensor/DataListener;I)V"],
    ["removeDataListener", "()V"],
    ["close", "()V"],
  ] as const) {
    runtime.registerNative(SENSOR_CONNECTION, method, descriptor, (runtime_) => {
      if (descriptor.startsWith("()[")) {
        const returnType = descriptor.slice(2, -1);
        return runtime_.allocateArray(returnType.startsWith("[") ? returnType.slice(1) : returnType.startsWith("L") ? returnType : returnType, 0);
      }
      if (descriptor.endsWith(")I")) return 0;
      if (descriptor.endsWith(")V")) return undefined;
      return 0;
    });
  }

  for (const [method, descriptor] of [
    ["getLargestValue", "()D"],
    ["getSmallestValue", "()D"],
    ["getResolution", "()D"],
    ["isLargestValueExclusive", "()Z"],
    ["isSmallestValueExclusive", "()Z"],
  ] as const) {
    runtime.registerNative(MEASUREMENT_RANGE, method, descriptor, () => 0);
  }
  for (const [method, descriptor] of [
    ["getTimestamp", "()J"],
    ["getIntValues", "(I)[I"],
    ["getDoubleValues", "(I)[D"],
    ["getObjectValues", "(I)[Ljava/lang/Object;"],
    ["getSequenceNumber", "()I"],
    ["isValid", "()Z"],
  ] as const) {
    runtime.registerNative(DATA, method, descriptor, (runtime_, args) => {
      if (descriptor === "(I)[I") return runtime_.allocateArray("I", 0);
      if (descriptor === "(I)[D") return runtime_.allocateArray("D", 0);
      if (descriptor === "(I)[Ljava/lang/Object;") return runtime_.allocateArray("Ljava/lang/Object;", 0);
      void args;
      return 0;
    });
  }
  for (const [method, descriptor] of [
    ["isMet", "()Z"],
    ["getChannelName", "()Ljava/lang/String;"],
    ["getOperator", "()I"],
  ] as const) {
    runtime.registerNative(CONDITION, method, descriptor, (runtime_) =>
      method === "getChannelName" ? runtime_.internString("") : 0,
    );
  }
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
