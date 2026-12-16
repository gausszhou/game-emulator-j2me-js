import {
  ClassFile,
  ConstantPool,
  JavaException,
  type MethodInfo,
  type Runtime,
} from "@gausszhou/j2me-cldc";

/**
 * JSR-75 Personal Information Management（PIM）最小实现。
 *
 * 默认与空联系人设备一致：只提供 CONTACT_LIST 的默认空列表，EVENT/TODO 列表
 * 无存储时按规范抛 PIMException；同时保留完整类形状与 FieldInfo 常量，
 * 让依赖 PIM 的 MIDlet 能完成能力探测而不缺类。
 */
const PUBLIC = 0x0001;
const STATIC = 0x0008;
const FINAL = 0x0010;
const NATIVE = 0x0100;
const ABSTRACT = 0x0400;

const PIM = "javax/microedition/pim/PIM";
const PIM_EXCEPTION = "javax/microedition/pim/PIMException";
const PIM_ITEM = "javax/microedition/pim/PIMItem";
const PIM_LIST = "javax/microedition/pim/PIMList";
const CONTACT = "javax/microedition/pim/Contact";
const CONTACT_LIST = "javax/microedition/pim/ContactList";
const CONTACT_LIST_LISTENER = "javax/microedition/pim/ContactListListener";
const EVENT = "javax/microedition/pim/Event";
const EVENT_LIST = "javax/microedition/pim/EventList";
const TODO = "javax/microedition/pim/Todo";
const TODO_LIST = "javax/microedition/pim/TodoList";
const FIELD_INFO = "javax/microedition/pim/FieldInfo";
const ENUMERATION = "java/util/Enumeration";

interface PimRuntimeState {
  readonly runtime: Runtime;
  pimHandle?: number;
  contactListHandle?: number;
}

const states = new WeakMap<Runtime, PimRuntimeState>();

function stateOf(runtime: Runtime): PimRuntimeState {
  let state = states.get(runtime);
  if (!state) {
    state = { runtime };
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

function abstractMethod(name: string, descriptor: string): MethodInfo {
  return { access: PUBLIC | ABSTRACT, name, descriptor, attributes: [], code: null };
}

function classDef(
  name: string,
  superName: string,
  methods: MethodInfo[],
  fields: Array<{ name: string; descriptor?: string; value?: number }> = [],
): ClassFile {
  return new ClassFile(name, new Uint8Array(0), {
    minor: 0,
    major: 48,
    accessFlags: PUBLIC,
    superName,
    interfaces: [],
    fields: fields.map((field) => ({
      access: PUBLIC | STATIC | FINAL,
      name: field.name,
      descriptor: field.descriptor ?? "I",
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

const PIM_CONSTANTS: Record<string, number> = {
  CONTACT_LIST: 1,
  EVENT_LIST: 2,
  TODO_LIST: 3,
  READ_ONLY: 1,
  WRITE_ONLY: 2,
  READ_WRITE: 3,
};

const PIM_ITEM_CONSTANTS: Record<string, number> = {
  FORMAT_BINARY: 1,
  FORMAT_BOOLEAN: 2,
  FORMAT_DATE: 3,
  FORMAT_INT: 4,
  FORMAT_STRING: 5,
  ATTR_NONE: 0,
  ATTR_AUTO_ADDED: 0x100000,
  ATTR_EXTENDED: 0x200000,
};

const CONTACT_CONSTANTS: Record<string, number> = {
  ADDR: 1,
  BIRTHDAY: 2,
  EMAIL: 3,
  FORMATTED_ADDR: 4,
  NAME: 5,
  NICKNAME: 6,
  NOTE: 7,
  PHOTO: 8,
  PUBLIC_KEY: 9,
  REVISION: 10,
  TEL: 11,
  TITLE: 12,
  UID: 13,
  URL: 14,
  ATTR_ASYNC: 0x100000,
  ATTR_PREF: 0x200000,
  ATTR_WORK: 0x400000,
  ATTR_HOME: 0x800000,
  ATTR_OTHER: 0x1000000,
  ATTR_FAX: 0x2000000,
  ATTR_PAGER: 0x4000000,
  ATTR_MOBILE: 0x8000000,
};

const CONTACT_LIST_CONSTANTS: Record<string, number> = {
  CONTACT_ADDED: 1,
  CONTACT_REMOVED: 2,
  CONTACT_UPDATED: 3,
  CONTACT_OVERWRITTEN: 4,
};

const EVENT_CONSTANTS: Record<string, number> = {
  ALARM: 1,
  REPEAT: 2,
  START: 3,
  END: 4,
  CLASS: 5,
  LOCATION: 6,
  SUMMARY: 7,
  NOTE: 8,
  UID: 9,
  REVISION: 10,
  CLASS_CONFIDENTIAL: 1,
  CLASS_PRIVATE: 2,
  CLASS_PUBLIC: 3,
};

const TODO_CONSTANTS: Record<string, number> = {
  PRIORITY: 1,
  COMPLETED: 2,
  DUE: 3,
  BODY: 4,
  NOTE: 5,
  SUMMARY: 6,
  UID: 7,
  REVISION: 8,
  CLASS: 9,
  CLASS_CONFIDENTIAL: 1,
  CLASS_PRIVATE: 2,
  CLASS_PUBLIC: 3,
};

const PIM_ITEM_METHODS = [
  nativeMethod("addBinary", "(I[B)V"),
  nativeMethod("addBoolean", "(IZ)V"),
  nativeMethod("addDate", "(IJ)V"),
  nativeMethod("addInt", "(II)V"),
  nativeMethod("addString", "(ILjava/lang/String;)V"),
  nativeMethod("commit", "()V"),
  nativeMethod("countValues", "(I)I"),
  nativeMethod("getAttributes", "(I)[I"),
  nativeMethod("getBinary", "(II)[B"),
  nativeMethod("getBoolean", "(II)Z"),
  nativeMethod("getDate", "(II)J"),
  nativeMethod("getEncoding", "(I)Ljava/lang/String;"),
  nativeMethod("getFields", "()[I"),
  nativeMethod("getInt", "(II)I"),
  nativeMethod("getPIMItem", "()Ljavax/microedition/pim/PIMItem;"),
  nativeMethod("getString", "(II)Ljava/lang/String;"),
  nativeMethod("getDataType", "(I)I"),
  nativeMethod("isModified", "()Z"),
  nativeMethod("removeValue", "(II)V"),
  nativeMethod("setAttributes", "(II[I)V"),
  nativeMethod("setBinary", "(II[B)V"),
  nativeMethod("setBoolean", "(IIZ)V"),
  nativeMethod("setDate", "(IIJ)V"),
  nativeMethod("setInt", "(III)V"),
  nativeMethod("setString", "(IILjava/lang/String;)V"),
] as const;

const PIM_LIST_METHODS = [
  nativeMethod("addCategory", "(Ljava/lang/String;)V"),
  nativeMethod("getCategories", "()[Ljava/lang/String;"),
  nativeMethod("getCategory", "(I)Ljava/lang/String;"),
  nativeMethod("getFieldDataType", "(I)I"),
  nativeMethod("getFieldLabel", "(I)Ljava/lang/String;"),
  nativeMethod("getFields", "()[I"),
  nativeMethod("getRequiredFields", "()[I"),
  nativeMethod("getSupportedAttributes", "(I)[I"),
  nativeMethod("getSupportedFields", "()[I"),
  nativeMethod("isSupportedAttribute", "(II)Z"),
  nativeMethod("isSupportedField", "(I)Z"),
  nativeMethod("items", "()Ljava/util/Enumeration;"),
  nativeMethod("items", "(Ljavax/microedition/pim/PIMItem;)Ljava/util/Enumeration;"),
  nativeMethod("maxCategories", "()I"),
  nativeMethod("numItems", "()I"),
  nativeMethod("removeCategory", "(Ljava/lang/String;)V"),
  nativeMethod("removeItem", "(Ljavax/microedition/pim/PIMItem;)V"),
  nativeMethod("renameCategory", "(Ljava/lang/String;Ljava/lang/String;)V"),
] as const;

const CONTACT_METHODS = [
  nativeMethod("getRevision", "()Ljava/lang/String;"),
  nativeMethod("setRevision", "(Ljava/lang/String;)V"),
  nativeMethod("getFormattedName", "()Ljava/lang/String;"),
  nativeMethod("setFormattedName", "(Ljava/lang/String;)V"),
] as const;

const CONTACT_LIST_METHODS = [
  nativeMethod("addContactListener", "(Ljavax/microedition/pim/ContactListListener;)V"),
  nativeMethod("removeContactListener", "(Ljavax/microedition/pim/ContactListListener;)V"),
  nativeMethod("createContact", "()Ljavax/microedition/pim/Contact;"),
  nativeMethod("importContact", "(Ljavax/microedition/pim/Contact;)Ljavax/microedition/pim/Contact;"),
  nativeMethod("removeContact", "(Ljavax/microedition/pim/Contact;)V"),
  nativeMethod("getSupportedAttributes", "(I)[I"),
  nativeMethod("getSupportedFields", "()[I"),
] as const;

const EVENT_LIST_METHODS = [
  nativeMethod("addEvent", "(Ljavax/microedition/pim/Event;)V"),
  nativeMethod("removeEvent", "(Ljavax/microedition/pim/Event;)V"),
  nativeMethod("getSupportedFields", "()[I"),
] as const;

const TODO_LIST_METHODS = [
  nativeMethod("addTodo", "(Ljavax/microedition/pim/Todo;)V"),
  nativeMethod("removeTodo", "(Ljavax/microedition/pim/Todo;)V"),
  nativeMethod("getSupportedFields", "()[I"),
] as const;

function emptyEnumeration(runtime: Runtime): number {
  // 复用 Vector 的枚举器实现较绕；直接返回一个最小 Enumeration 对象。
  const handle = runtime.allocateNative(EMPTY_ENUMERATION, { done: true });
  return handle;
}
const EMPTY_ENUMERATION = "javax/microedition/pim/EmptyEnumeration";

function intArray(runtime: Runtime, values: number[] = []): number {
  const array = runtime.allocateArray("I", values.length);
  runtime.arrayAt(array).values.splice(0, values.length, ...values);
  return array;
}

function stringArray(runtime: Runtime, values: string[] = []): number {
  const array = runtime.allocateArray("Ljava/lang/String;", values.length);
  const target = runtime.arrayAt(array).values;
  for (let i = 0; i < values.length; i += 1) target[i] = runtime.internString(values[i]!);
  return array;
}

export function installPim(runtime: Runtime): void {
  if (runtime.getClass(PIM)) return;

  runtime.defineCoreClass(
    classDef(PIM_EXCEPTION, "java/lang/Exception", [
      nativeMethod("<init>", "()V"),
      nativeMethod("<init>", "(Ljava/lang/String;)V"),
      nativeMethod("<init>", "(ILjava/lang/String;)V"),
      nativeMethod("getReason", "()I"),
    ]),
  );
  runtime.registerNative(PIM_EXCEPTION, "<init>", "()V", () => undefined);
  runtime.registerNative(PIM_EXCEPTION, "<init>", "(Ljava/lang/String;)V", (runtime_, args) => {
    runtime_.setField(args[0], "__message", args[1]);
    return undefined;
  });
  runtime.registerNative(PIM_EXCEPTION, "<init>", "(ILjava/lang/String;)V", (runtime_, args) => {
    runtime_.setField(args[0], "__reason", args[1]);
    runtime_.setField(args[0], "__message", args[2]);
    return undefined;
  });
  runtime.registerNative(PIM_EXCEPTION, "getReason", "()I", (runtime_, args) =>
    runtime_.getField(args[0], "__reason"),
  );

  const fields = (values: Record<string, number>) =>
    Object.keys(values).map((name) => ({ name, descriptor: "I" }));
  runtime.defineCoreClass(
    classDef(PIM, "java/lang/Object", [
      nativeMethod("getInstance", "()Ljavax/microedition/pim/PIM;", true),
      nativeMethod("openPIMList", "(II)Ljavax/microedition/pim/PIMList;"),
      nativeMethod("listPIMLists", "(I)[Ljava/lang/String;"),
      nativeMethod("getSupportedSerialFormats", "(I)[Ljava/lang/String;"),
      nativeMethod("fromSerialFormat", "(Ljava/io/InputStream;Ljava/lang/String;)Ljavax/microedition/pim/PIMItem;"),
      nativeMethod("fromSerialFormat", "(Ljava/io/InputStream;Ljava/lang/String;Ljava/lang/String;)Ljavax/microedition/pim/PIMItem;"),
      nativeMethod("toSerialFormat", "(Ljavax/microedition/pim/PIMItem;Ljava/io/OutputStream;Ljava/lang/String;)V"),
    ], fields(PIM_CONSTANTS)),
  );
  setInts(runtime, PIM, PIM_CONSTANTS);

  runtime.defineCoreClass(
    classDef(PIM_ITEM, "java/lang/Object", PIM_ITEM_METHODS.map((m) => ({ ...m })), fields(PIM_ITEM_CONSTANTS)),
  );
  setInts(runtime, PIM_ITEM, PIM_ITEM_CONSTANTS);

  runtime.defineCoreClass(
    classDef(CONTACT, PIM_ITEM, CONTACT_METHODS.map((m) => ({ ...m })), fields(CONTACT_CONSTANTS)),
  );
  setInts(runtime, CONTACT, CONTACT_CONSTANTS);

  runtime.defineCoreClass(
    classDef(PIM_LIST, "java/lang/Object", PIM_LIST_METHODS.map((m) => ({ ...m }))),
  );
  runtime.defineCoreClass(
    classDef(CONTACT_LIST, PIM_LIST, CONTACT_LIST_METHODS.map((m) => ({ ...m })), fields(CONTACT_LIST_CONSTANTS)),
  );
  setInts(runtime, CONTACT_LIST, CONTACT_LIST_CONSTANTS);
  runtime.defineCoreClass(
    classDef(CONTACT_LIST_LISTENER, "java/lang/Object", [
      { ...abstractMethod("contactChanged", "(Ljavax/microedition/pim/ContactList;Ljavax/microedition/pim/Contact;I)V") },
    ]),
  );
  runtime.defineCoreClass(
    classDef(EVENT, PIM_ITEM, [], fields(EVENT_CONSTANTS)),
  );
  setInts(runtime, EVENT, EVENT_CONSTANTS);
  runtime.defineCoreClass(
    classDef(EVENT_LIST, PIM_LIST, EVENT_LIST_METHODS.map((m) => ({ ...m }))),
  );
  runtime.defineCoreClass(
    classDef(TODO, PIM_ITEM, [], fields(TODO_CONSTANTS)),
  );
  setInts(runtime, TODO, TODO_CONSTANTS);
  runtime.defineCoreClass(
    classDef(TODO_LIST, PIM_LIST, TODO_LIST_METHODS.map((m) => ({ ...m }))),
  );
  runtime.defineCoreClass(
    classDef(FIELD_INFO, "java/lang/Object", [
      nativeMethod("<init>", "(ILjava/lang/String;IZ)V"),
      nativeMethod("getDataType", "()I"),
      nativeMethod("getLabel", "()Ljava/lang/String;"),
      nativeMethod("getField", "()I"),
      nativeMethod("isRequired", "()Z"),
    ], [
      { name: "INT", value: 1 },
      { name: "STRING", value: 2 },
      { name: "BOOLEAN", value: 3 },
      { name: "DATE", value: 4 },
      { name: "BINARY", value: 5 },
    ]),
  );
  setInts(runtime, FIELD_INFO, { INT: 1, STRING: 2, BOOLEAN: 3, DATE: 4, BINARY: 5 });
  runtime.registerNative(FIELD_INFO, "<init>", "(ILjava/lang/String;IZ)V", (runtime_, args) => {
    runtime_.setField(args[0], "__field", args[1]);
    runtime_.setField(args[0], "__label", args[2]);
    runtime_.setField(args[0], "__dataType", args[3]);
    runtime_.setField(args[0], "__required", args[4]);
    return undefined;
  });
  runtime.registerNative(FIELD_INFO, "getField", "()I", (runtime_, args) => runtime_.getField(args[0], "__field"));
  runtime.registerNative(FIELD_INFO, "getLabel", "()Ljava/lang/String;", (runtime_, args) => runtime_.getField(args[0], "__label"));
  runtime.registerNative(FIELD_INFO, "getDataType", "()I", (runtime_, args) => runtime_.getField(args[0], "__dataType"));
  runtime.registerNative(FIELD_INFO, "isRequired", "()Z", (runtime_, args) => runtime_.getField(args[0], "__required"));

  runtime.defineCoreClass(
    classDef(EMPTY_ENUMERATION, ENUMERATION, [
      nativeMethod("hasMoreElements", "()Z"),
      nativeMethod("nextElement", "()Ljava/lang/Object;"),
    ]),
  );
  runtime.registerNative(EMPTY_ENUMERATION, "hasMoreElements", "()Z", () => 0);
  runtime.registerNative(EMPTY_ENUMERATION, "nextElement", "()Ljava/lang/Object;", (runtime_) => {
    throwJava(runtime_, "java/util/NoSuchElementException", "PIM 枚举没有更多元素");
  });

  const pimOf = (runtime_: Runtime, handle: number): PimRuntimeState => {
    void handle;
    return stateOf(runtime_);
  };

  runtime.registerNative(PIM, "getInstance", "()Ljavax/microedition/pim/PIM;", (runtime_) => {
    const state = stateOf(runtime_);
    if (state.pimHandle === undefined) state.pimHandle = runtime_.allocateNative(PIM, state);
    return state.pimHandle;
  });
  runtime.registerNative(PIM, "openPIMList", "(II)Ljavax/microedition/pim/PIMList;", (runtime_, args) => {
    const listType = args[1];
    const mode = args[2];
    if (mode !== 1 && mode !== 2 && mode !== 3) {
      throwJava(runtime_, "java/lang/IllegalArgumentException", `非法的 PIMList 模式：${mode}`);
    }
    if (listType === 2 || listType === 3) {
      throwJava(runtime_, PIM_EXCEPTION, "该列表类型没有可用存储");
    }
    if (listType !== 1) {
      throwJava(runtime_, "java/lang/IllegalArgumentException", `非法的 PIMList 类型：${listType}`);
    }
    const state = pimOf(runtime_, args[0]);
    if (state.contactListHandle === undefined) {
      state.contactListHandle = runtime_.allocateNative(CONTACT_LIST, { listType, mode, state });
    }
    return state.contactListHandle;
  });
  runtime.registerNative(PIM, "listPIMLists", "(I)[Ljava/lang/String;", (runtime_, args) => {
    const listType = args[1];
    if (listType !== 1 && listType !== 2 && listType !== 3) {
      throwJava(runtime_, "java/lang/IllegalArgumentException", `非法的 PIMList 类型：${listType}`);
    }
    return stringArray(runtime_, []);
  });
  runtime.registerNative(PIM, "getSupportedSerialFormats", "(I)[Ljava/lang/String;", (runtime_) =>
    stringArray(runtime_, []),
  );
  runtime.registerNative(
    PIM,
    "fromSerialFormat",
    "(Ljava/io/InputStream;Ljava/lang/String;)Ljavax/microedition/pim/PIMItem;",
    () => 0,
  );
  runtime.registerNative(
    PIM,
    "fromSerialFormat",
    "(Ljava/io/InputStream;Ljava/lang/String;Ljava/lang/String;)Ljavax/microedition/pim/PIMItem;",
    () => 0,
  );
  runtime.registerNative(
    PIM,
    "toSerialFormat",
    "(Ljavax/microedition/pim/PIMItem;Ljava/io/OutputStream;Ljava/lang/String;)V",
    () => undefined,
  );

  // 空联系人列表查询：所有字段均不支持，items 为空枚举。
  for (const [listClass, method, descriptor, value] of [
    [CONTACT_LIST, "isSupportedField", "(I)Z", () => 0],
    [CONTACT_LIST, "isSupportedAttribute", "(II)Z", () => 0],
    [CONTACT_LIST, "getFieldDataType", "(I)I", () => -1],
    [CONTACT_LIST, "getFieldLabel", "(I)Ljava/lang/String;", (r: Runtime) => r.internString("")],
    [CONTACT_LIST, "numItems", "()I", () => 0],
    [CONTACT_LIST, "maxCategories", "()I", () => 0],
    [CONTACT_LIST, "getFields", "()[I", (r: Runtime) => intArray(r)],
    [CONTACT_LIST, "getSupportedFields", "()[I", (r: Runtime) => intArray(r)],
    [CONTACT_LIST, "getRequiredFields", "()[I", (r: Runtime) => intArray(r)],
    [CONTACT_LIST, "getSupportedAttributes", "(I)[I", (r: Runtime) => intArray(r)],
    [CONTACT_LIST, "getCategories", "()[Ljava/lang/String;", (r: Runtime) => stringArray(r)],
    [CONTACT_LIST, "getCategory", "(I)Ljava/lang/String;", (r: Runtime) => r.internString("")],
    [CONTACT_LIST, "items", "()Ljava/util/Enumeration;", (r: Runtime) => emptyEnumeration(r)],
    [CONTACT_LIST, "items", "(Ljavax/microedition/pim/PIMItem;)Ljava/util/Enumeration;", (r: Runtime) => emptyEnumeration(r)],
    [PIM_LIST, "isSupportedField", "(I)Z", () => 0],
    [PIM_LIST, "isSupportedAttribute", "(II)Z", () => 0],
    [PIM_LIST, "getFieldDataType", "(I)I", () => -1],
    [PIM_LIST, "getFieldLabel", "(I)Ljava/lang/String;", (r: Runtime) => r.internString("")],
    [PIM_LIST, "numItems", "()I", () => 0],
    [PIM_LIST, "maxCategories", "()I", () => 0],
    [PIM_LIST, "getFields", "()[I", (r: Runtime) => intArray(r)],
    [PIM_LIST, "getSupportedFields", "()[I", (r: Runtime) => intArray(r)],
    [PIM_LIST, "getRequiredFields", "()[I", (r: Runtime) => intArray(r)],
    [PIM_LIST, "getSupportedAttributes", "(I)[I", (r: Runtime) => intArray(r)],
    [PIM_LIST, "getCategories", "()[Ljava/lang/String;", (r: Runtime) => stringArray(r)],
    [PIM_LIST, "getCategory", "(I)Ljava/lang/String;", (r: Runtime) => r.internString("")],
    [PIM_LIST, "items", "()Ljava/util/Enumeration;", (r: Runtime) => emptyEnumeration(r)],
    [PIM_LIST, "items", "(Ljavax/microedition/pim/PIMItem;)Ljava/util/Enumeration;", (r: Runtime) => emptyEnumeration(r)],
    [EVENT_LIST, "getSupportedFields", "()[I", (r: Runtime) => intArray(r)],
    [TODO_LIST, "getSupportedFields", "()[I", (r: Runtime) => intArray(r)],
  ] as const) {
    runtime.registerNative(listClass, method, descriptor, value as never);
  }
  const pimExceptionNative = (runtime_: Runtime): never =>
    throwJava(runtime_, PIM_EXCEPTION, "PIM 操作不支持");
  for (const [listClass, method, descriptor] of [
    [CONTACT_LIST, "addCategory", "(Ljava/lang/String;)V"],
    [CONTACT_LIST, "removeCategory", "(Ljava/lang/String;)V"],
    [CONTACT_LIST, "renameCategory", "(Ljava/lang/String;Ljava/lang/String;)V"],
    [CONTACT_LIST, "removeItem", "(Ljavax/microedition/pim/PIMItem;)V"],
    [CONTACT_LIST, "removeContact", "(Ljavax/microedition/pim/Contact;)V"],
    [CONTACT_LIST, "createContact", "()Ljavax/microedition/pim/Contact;"],
    [CONTACT_LIST, "importContact", "(Ljavax/microedition/pim/Contact;)Ljavax/microedition/pim/Contact;"],
    [CONTACT_LIST, "addContactListener", "(Ljavax/microedition/pim/ContactListListener;)V"],
    [CONTACT_LIST, "removeContactListener", "(Ljavax/microedition/pim/ContactListListener;)V"],
    [EVENT_LIST, "addEvent", "(Ljavax/microedition/pim/Event;)V"],
    [EVENT_LIST, "removeEvent", "(Ljavax/microedition/pim/Event;)V"],
    [TODO_LIST, "addTodo", "(Ljavax/microedition/pim/Todo;)V"],
    [TODO_LIST, "removeTodo", "(Ljavax/microedition/pim/Todo;)V"],
  ] as const) {
    runtime.registerNative(listClass, method, descriptor, (runtime_) => pimExceptionNative(runtime_));
  }
  for (const m of PIM_ITEM_METHODS) {
    const returnType = m.descriptor.slice(m.descriptor.indexOf(")") + 1);
    const handler =
      returnType === "V"
        ? () => undefined
        : returnType === "[I" || returnType === "[B"
          ? (runtime_: Runtime) => runtime_.allocateArray(returnType.slice(1, 2), 0)
          : returnType === "Ljava/lang/String;"
            ? (runtime_: Runtime) => runtime_.internString("")
            : returnType === "Ljavax/microedition/pim/PIMItem;"
              ? (_runtime_: Runtime, args: readonly number[]) => args[0]
              : () => 0;
    runtime.registerNative(PIM_ITEM, m.name, m.descriptor, handler as never);
  }
  for (const m of CONTACT_METHODS) {
    const handler =
      m.name === "getRevision" || m.name === "getFormattedName"
        ? (runtime_: Runtime) => runtime_.internString("")
        : m.name === "setRevision" || m.name === "setFormattedName"
          ? () => undefined
          : () => undefined;
    runtime.registerNative(CONTACT, m.name, m.descriptor, handler as never);
  }
}
