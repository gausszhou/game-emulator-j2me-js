import {
  ClassFile,
  ConstantPool,
  JavaException,
  type MethodInfo,
  type Runtime,
} from "@gausszhou/j2me-cldc";
import type {
  PersistedPimList,
  PersistedPimItem,
  PersistedPimStore,
  PersistedPimValue,
  PimStorage,
} from "@gausszhou/j2me-pal";

/**
 * JSR-75 Personal Information Management（PIM）最小可用实现。
 *
 * 提供 CONTACT_LIST / EVENT_LIST / TODO_LIST 的有值存储、类别与枚举。
 * 联系人支持属性与 vCard，事件/待办支持 vCalendar（VEVENT / VTODO）往返；
 * 三类列表均可通过 `PimStorage` 按命名空间保存与恢复快照。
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
const UNSUPPORTED_FIELD_EXCEPTION = "javax/microedition/pim/UnsupportedFieldException";
const FIELD_EMPTY_EXCEPTION = "javax/microedition/pim/FieldEmptyException";
const FIELD_FULL_EXCEPTION = "javax/microedition/pim/FieldFullException";
const ENUMERATION = "java/util/Enumeration";
const PIM_ENUMERATION = "javax/microedition/pim/PimEnumeration";

const ATTR_NONE = 0;
const BINARY = 0;
const BOOLEAN = 1;
const DATE = 2;
const INT = 3;
const STRING = 4;
const STRING_ARRAY = 5;
const EXTENDED_MIN = 0x01000000;

const CONTACT_ADDED = 1;
const CONTACT_REMOVED = 2;
const CONTACT_UPDATED = 3;
const CONTACT_OVERWRITTEN = 4;

const PIM_CONSTANTS: Record<string, number> = {
  CONTACT_LIST: 1,
  EVENT_LIST: 2,
  TODO_LIST: 3,
  READ_ONLY: 1,
  WRITE_ONLY: 2,
  READ_WRITE: 3,
};

const PIM_EXCEPTION_CONSTANTS: Record<string, number> = {
  FEATURE_NOT_SUPPORTED: 0,
  GENERAL_ERROR: 1,
  LIST_CLOSED: 2,
  LIST_NOT_ACCESSIBLE: 3,
  MAX_CATEGORIES_EXCEEDED: 4,
  UNSUPPORTED_VERSION: 5,
  UPDATE_ERROR: 6,
};

const CONTACT_CONSTANTS: Record<string, number> = {
  ADDR: 100,
  ADDR_COUNTRY: 6,
  ADDR_EXTRA: 1,
  ADDR_LOCALITY: 3,
  ADDR_POBOX: 0,
  ADDR_POSTALCODE: 5,
  ADDR_REGION: 4,
  ADDR_STREET: 2,
  ATTR_ASST: 1,
  ATTR_AUTO: 2,
  ATTR_FAX: 4,
  ATTR_HOME: 8,
  ATTR_MOBILE: 16,
  ATTR_OTHER: 32,
  ATTR_PAGER: 64,
  ATTR_PREFERRED: 128,
  ATTR_SMS: 256,
  ATTR_WORK: 512,
  BIRTHDAY: 101,
  CLASS: 102,
  CLASS_CONFIDENTIAL: 200,
  CLASS_PRIVATE: 201,
  CLASS_PUBLIC: 202,
  EMAIL: 103,
  FORMATTED_ADDR: 104,
  FORMATTED_NAME: 105,
  NAME: 106,
  NAME_FAMILY: 0,
  NAME_GIVEN: 1,
  NAME_OTHER: 2,
  NAME_PREFIX: 3,
  NAME_SUFFIX: 4,
  NICKNAME: 107,
  NOTE: 108,
  ORG: 109,
  PHOTO: 110,
  PHOTO_URL: 111,
  PUBLIC_KEY: 112,
  PUBLIC_KEY_STRING: 113,
  REVISION: 114,
  TEL: 115,
  TITLE: 116,
  UID: 117,
  URL: 118,
};

const CONTACT_LIST_CONSTANTS: Record<string, number> = {
  CONTACT_ADDED,
  CONTACT_REMOVED,
  CONTACT_UPDATED,
  CONTACT_OVERWRITTEN,
};

const EVENT_CONSTANTS: Record<string, number> = {
  ALARM: 100,
  CLASS: 101,
  CLASS_CONFIDENTIAL: 200,
  CLASS_PRIVATE: 201,
  CLASS_PUBLIC: 202,
  END: 102,
  LOCATION: 103,
  NOTE: 104,
  REVISION: 105,
  START: 106,
  SUMMARY: 107,
  UID: 108,
};

const TODO_CONSTANTS: Record<string, number> = {
  PRIORITY: 100,
  COMPLETED: 101,
  DUE: 102,
  BODY: 103,
  NOTE: 104,
  SUMMARY: 105,
  UID: 106,
  REVISION: 107,
  CLASS: 108,
  CLASS_CONFIDENTIAL: 200,
  CLASS_PRIVATE: 201,
  CLASS_PUBLIC: 202,
};

const PIM_ITEM_CONSTANTS: Record<string, number> = {
  ATTR_NONE,
  BINARY,
  BOOLEAN,
  DATE,
  INT,
  STRING,
  STRING_ARRAY,
  EXTENDED_ATTRIBUTE_MIN_VALUE: EXTENDED_MIN,
  EXTENDED_FIELD_MIN_VALUE: EXTENDED_MIN,
};

const PIM_ITEM_METHODS = [
  nativeMethod("addBinary", "(II[BII)V"),
  nativeMethod("addBoolean", "(IIZ)V"),
  nativeMethod("addDate", "(IIJ)V"),
  nativeMethod("addInt", "(III)V"),
  nativeMethod("addString", "(IILjava/lang/String;)V"),
  nativeMethod("addStringArray", "(II[Ljava/lang/String;)V"),
  nativeMethod("addToCategory", "(Ljava/lang/String;)V"),
  nativeMethod("commit", "()V"),
  nativeMethod("countValues", "(I)I"),
  nativeMethod("getAttributes", "(II)I"),
  nativeMethod("getBinary", "(II)[B"),
  nativeMethod("getBoolean", "(II)Z"),
  nativeMethod("getCategories", "()[Ljava/lang/String;"),
  nativeMethod("getDate", "(II)J"),
  nativeMethod("getFields", "()[I"),
  nativeMethod("getInt", "(II)I"),
  nativeMethod("getPIMList", "()Ljavax/microedition/pim/PIMList;"),
  nativeMethod("getString", "(II)Ljava/lang/String;"),
  nativeMethod("getStringArray", "(II)[Ljava/lang/String;"),
  nativeMethod("isModified", "()Z"),
  nativeMethod("maxCategories", "()I"),
  nativeMethod("removeFromCategory", "(Ljava/lang/String;)V"),
  nativeMethod("removeValue", "(II)V"),
  nativeMethod("setBinary", "(III[BII)V"),
  nativeMethod("setBoolean", "(IIIZ)V"),
  nativeMethod("setDate", "(IIIJ)V"),
  nativeMethod("setInt", "(IIII)V"),
  nativeMethod("setString", "(IIILjava/lang/String;)V"),
  nativeMethod("setStringArray", "(III[Ljava/lang/String;)V"),
] as const;

const PIM_LIST_METHODS = [
  nativeMethod("addCategory", "(Ljava/lang/String;)V"),
  nativeMethod("close", "()V"),
  nativeMethod("deleteCategory", "(Ljava/lang/String;Z)V"),
  nativeMethod("getArrayElementLabel", "(II)Ljava/lang/String;"),
  nativeMethod("getAttributeLabel", "(I)Ljava/lang/String;"),
  nativeMethod("getCategories", "()[Ljava/lang/String;"),
  nativeMethod("getCategory", "(I)Ljava/lang/String;"),
  nativeMethod("getFieldDataType", "(I)I"),
  nativeMethod("getFieldLabel", "(I)Ljava/lang/String;"),
  nativeMethod("getName", "()Ljava/lang/String;"),
  nativeMethod("getSupportedArrayElements", "(I)[I"),
  nativeMethod("getSupportedAttributes", "(I)[I"),
  nativeMethod("getSupportedFields", "()[I"),
  nativeMethod("isCategory", "(Ljava/lang/String;)Z"),
  nativeMethod("isSupportedArrayElement", "(II)Z"),
  nativeMethod("isSupportedAttribute", "(II)Z"),
  nativeMethod("isSupportedField", "(I)Z"),
  nativeMethod("items", "()Ljava/util/Enumeration;"),
  nativeMethod("items", "(Ljavax/microedition/pim/PIMItem;)Ljava/util/Enumeration;"),
  nativeMethod("items", "(Ljava/lang/String;)Ljava/util/Enumeration;"),
  nativeMethod("itemsByCategory", "(Ljava/lang/String;)Ljava/util/Enumeration;"),
  nativeMethod("maxCategories", "()I"),
  nativeMethod("maxValues", "(I)I"),
  nativeMethod("numItems", "()I"),
  nativeMethod("removeCategory", "(Ljava/lang/String;)V"),
  nativeMethod("removeItem", "(Ljavax/microedition/pim/PIMItem;)V"),
  nativeMethod("renameCategory", "(Ljava/lang/String;Ljava/lang/String;)V"),
  nativeMethod("stringArraySize", "(I)I"),
] as const;

const CONTACT_METHODS = [
  nativeMethod("getPreferredIndex", "(I)I"),
  // 兼容旧桩已经暴露的便捷方法（官方 Contact 用字段访问）。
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
  nativeMethod("getSupportedAttributes", "(I)[I"),
] as const;

const TODO_LIST_METHODS = [
  nativeMethod("addTodo", "(Ljavax/microedition/pim/Todo;)V"),
  nativeMethod("removeTodo", "(Ljavax/microedition/pim/Todo;)V"),
  nativeMethod("getSupportedFields", "()[I"),
  nativeMethod("getSupportedAttributes", "(I)[I"),
] as const;

interface FieldDef {
  readonly type: number;
  readonly label: string;
  readonly maxValues: number;
  readonly arraySize?: number;
  readonly arrayLabels?: readonly string[];
}

/** 联系人字段定义（官方 Contact 字段编号）。 */
const CONTACT_FIELDS: ReadonlyMap<number, FieldDef> = new Map<number, FieldDef>([
  [CONTACT_CONSTANTS.ADDR!, { type: STRING_ARRAY, label: "Address", maxValues: 3, arraySize: 7, arrayLabels: ["P.O. Box", "Extra", "Street", "Locality", "Region", "Postal Code", "Country"] }],
  [CONTACT_CONSTANTS.BIRTHDAY!, { type: DATE, label: "Birthday", maxValues: 1 }],
  [CONTACT_CONSTANTS.CLASS!, { type: INT, label: "Class", maxValues: 1 }],
  [CONTACT_CONSTANTS.EMAIL!, { type: STRING, label: "Email", maxValues: 5 }],
  [CONTACT_CONSTANTS.FORMATTED_ADDR!, { type: STRING, label: "Formatted Address", maxValues: 3 }],
  [CONTACT_CONSTANTS.FORMATTED_NAME!, { type: STRING, label: "Formatted Name", maxValues: 1 }],
  [CONTACT_CONSTANTS.NAME!, { type: STRING_ARRAY, label: "Name", maxValues: 3, arraySize: 5, arrayLabels: ["Family", "Given", "Other", "Prefix", "Suffix"] }],
  [CONTACT_CONSTANTS.NICKNAME!, { type: STRING, label: "Nickname", maxValues: 1 }],
  [CONTACT_CONSTANTS.NOTE!, { type: STRING, label: "Note", maxValues: 1 }],
  [CONTACT_CONSTANTS.ORG!, { type: STRING, label: "Organization", maxValues: 1 }],
  [CONTACT_CONSTANTS.PHOTO!, { type: BINARY, label: "Photo", maxValues: 1 }],
  [CONTACT_CONSTANTS.PHOTO_URL!, { type: STRING, label: "Photo URL", maxValues: 1 }],
  [CONTACT_CONSTANTS.PUBLIC_KEY!, { type: BINARY, label: "Public Key", maxValues: 1 }],
  [CONTACT_CONSTANTS.PUBLIC_KEY_STRING!, { type: STRING, label: "Public Key String", maxValues: 1 }],
  [CONTACT_CONSTANTS.REVISION!, { type: DATE, label: "Revision", maxValues: 1 }],
  [CONTACT_CONSTANTS.TEL!, { type: STRING, label: "Telephone", maxValues: 5 }],
  [CONTACT_CONSTANTS.TITLE!, { type: STRING, label: "Title", maxValues: 1 }],
  [CONTACT_CONSTANTS.UID!, { type: STRING, label: "UID", maxValues: 1 }],
  [CONTACT_CONSTANTS.URL!, { type: STRING, label: "URL", maxValues: 3 }],
]);

const ATTRIBUTE_BITS: readonly (readonly [number, string])[] = [
  [CONTACT_CONSTANTS.ATTR_ASST!, "Assistant"],
  [CONTACT_CONSTANTS.ATTR_AUTO!, "Auto"],
  [CONTACT_CONSTANTS.ATTR_FAX!, "Fax"],
  [CONTACT_CONSTANTS.ATTR_HOME!, "Home"],
  [CONTACT_CONSTANTS.ATTR_MOBILE!, "Mobile"],
  [CONTACT_CONSTANTS.ATTR_OTHER!, "Other"],
  [CONTACT_CONSTANTS.ATTR_PAGER!, "Pager"],
  [CONTACT_CONSTANTS.ATTR_PREFERRED!, "Preferred"],
  [CONTACT_CONSTANTS.ATTR_SMS!, "SMS"],
  [CONTACT_CONSTANTS.ATTR_WORK!, "Work"],
];
const ATTR_MASK = ATTRIBUTE_BITS.reduce((mask, [bit]) => mask | bit, 0);

const EVENT_FIELDS: ReadonlyMap<number, FieldDef> = new Map<number, FieldDef>([
  [EVENT_CONSTANTS.ALARM!, { type: INT, label: "Alarm", maxValues: 1 }],
  [EVENT_CONSTANTS.CLASS!, { type: INT, label: "Class", maxValues: 1 }],
  [EVENT_CONSTANTS.END!, { type: DATE, label: "End", maxValues: 1 }],
  [EVENT_CONSTANTS.LOCATION!, { type: STRING, label: "Location", maxValues: 1 }],
  [EVENT_CONSTANTS.NOTE!, { type: STRING, label: "Note", maxValues: 1 }],
  [EVENT_CONSTANTS.REVISION!, { type: DATE, label: "Revision", maxValues: 1 }],
  [EVENT_CONSTANTS.START!, { type: DATE, label: "Start", maxValues: 1 }],
  [EVENT_CONSTANTS.SUMMARY!, { type: STRING, label: "Summary", maxValues: 1 }],
  [EVENT_CONSTANTS.UID!, { type: STRING, label: "UID", maxValues: 1 }],
]);

const TODO_FIELDS: ReadonlyMap<number, FieldDef> = new Map<number, FieldDef>([
  [TODO_CONSTANTS.PRIORITY!, { type: INT, label: "Priority", maxValues: 1 }],
  [TODO_CONSTANTS.COMPLETED!, { type: BOOLEAN, label: "Completed", maxValues: 1 }],
  [TODO_CONSTANTS.DUE!, { type: DATE, label: "Due", maxValues: 1 }],
  [TODO_CONSTANTS.BODY!, { type: STRING, label: "Body", maxValues: 1 }],
  [TODO_CONSTANTS.NOTE!, { type: STRING, label: "Note", maxValues: 1 }],
  [TODO_CONSTANTS.SUMMARY!, { type: STRING, label: "Summary", maxValues: 1 }],
  [TODO_CONSTANTS.UID!, { type: STRING, label: "UID", maxValues: 1 }],
  [TODO_CONSTANTS.REVISION!, { type: DATE, label: "Revision", maxValues: 1 }],
  [TODO_CONSTANTS.CLASS!, { type: INT, label: "Class", maxValues: 1 }],
]);

function fieldsForListType(type: number): ReadonlyMap<number, FieldDef> {
  if (type === PIM_CONSTANTS.EVENT_LIST) return EVENT_FIELDS;
  if (type === PIM_CONSTANTS.TODO_LIST) return TODO_FIELDS;
  return CONTACT_FIELDS;
}

function listNameForType(type: number): string {
  if (type === PIM_CONSTANTS.EVENT_LIST) return "events";
  if (type === PIM_CONSTANTS.TODO_LIST) return "todos";
  return "contacts";
}

function listClassForType(type: number): string {
  if (type === PIM_CONSTANTS.EVENT_LIST) return EVENT_LIST;
  if (type === PIM_CONSTANTS.TODO_LIST) return TODO_LIST;
  return CONTACT_LIST;
}

function itemClassForListType(type: number): string {
  if (type === PIM_CONSTANTS.EVENT_LIST) return EVENT;
  if (type === PIM_CONSTANTS.TODO_LIST) return TODO;
  return CONTACT;
}

type PimScalar = number | string | Uint8Array | Array<string | null>;
interface PimValue {
  value: PimScalar;
  attributes: number;
}

interface PimItemState {
  readonly runtime: Runtime;
  list: PimListState;
  handle: number;
  committed: boolean;
  modified: boolean;
  readonly fields: Map<number, PimValue[]>;
  readonly categories: Set<string>;
}

interface PimListState {
  readonly runtime: Runtime;
  readonly type: number;
  mode: number;
  handle: number;
  closed: boolean;
  readonly items: PimItemState[];
  readonly categories: Set<string>;
  listeners: number[];
}

interface PimRuntimeState {
  readonly runtime: Runtime;
  pimHandle?: number;
  contactList?: PimListState;
  eventList?: PimListState;
  todoList?: PimListState;
  itemSerial: number;
  storageLoaded: boolean;
}

const states = new WeakMap<Runtime, PimRuntimeState>();

function stateOf(runtime: Runtime): PimRuntimeState {
  let state = states.get(runtime);
  if (!state) {
    state = { runtime, itemSerial: 0, storageLoaded: false };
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

function intArray(runtime: Runtime, values: readonly number[] = []): number {
  const array = runtime.allocateArray("I", values.length);
  runtime.arrayAt(array).values.splice(0, values.length, ...values);
  return array;
}

function stringArray(runtime: Runtime, values: readonly (string | null)[] = []): number {
  const array = runtime.allocateArray("Ljava/lang/String;", values.length);
  const target = runtime.arrayAt(array).values;
  for (let i = 0; i < values.length; i += 1) {
    const value = values[i]!;
    target[i] = value === null ? 0 : runtime.internString(value);
  }
  return array;
}

function longAt(args: readonly number[], index: number): number {
  return (args[index] ?? 0) * 4294967296 + ((args[index + 1] ?? 0) >>> 0);
}

function stringArg(runtime: Runtime, handle: number, what: string): string {
  if (handle === 0) throwJava(runtime, "java/lang/NullPointerException", `${what} 为 null`);
  return runtime.stringAt(handle);
}

function bytesArg(
  runtime: Runtime,
  arrayHandle: number,
  offset: number,
  length: number,
  what: string,
): Uint8Array {
  if (arrayHandle === 0) throwJava(runtime, "java/lang/NullPointerException", `${what} 为 null`);
  const values = runtime.arrayAt(arrayHandle).values;
  if (offset < 0 || length < 0 || offset + length > values.length) {
    throwJava(runtime, "java/lang/ArrayIndexOutOfBoundsException", `${what} 区间非法`);
  }
  return Uint8Array.from(values.slice(offset, offset + length), (value) => value & 0xff);
}

function byteArray(runtime: Runtime, bytes: Uint8Array): number {
  const array = runtime.allocateArray("B", bytes.length);
  const target = runtime.arrayAt(array).values;
  for (let i = 0; i < bytes.length; i += 1) target[i] = bytes[i]!;
  return array;
}

function stringArrayArg(runtime: Runtime, arrayHandle: number, what: string): Array<string | null> {
  if (arrayHandle === 0) throwJava(runtime, "java/lang/NullPointerException", `${what} 为 null`);
  const values = runtime.arrayAt(arrayHandle).values;
  let nonNull = 0;
  const out: Array<string | null> = [];
  for (const value of values) {
    if (value === 0) {
      out.push(null);
    } else {
      out.push(runtime.stringAt(value));
      nonNull += 1;
    }
  }
  if (nonNull === 0) {
    throwJava(runtime, "java/lang/IllegalArgumentException", `${what} 至少需要一个非 null 元素`);
  }
  return out;
}

function normalizeAttributes(attributes: number): number {
  return attributes === 0 ? ATTR_NONE : attributes & ATTR_MASK;
}

const pimStorageBindings = new WeakMap<Runtime, { storage: PimStorage; name: string }>();
const pimAttachHooks = new WeakMap<Runtime, () => void>();

/**
 * 把宿主 PIM 存储适配器接到该 Runtime 并恢复上次保存的联系人库。
 *
 * 命名空间语义与 `FileStorage` / `RecordStorage` 一致：浏览器直接模式用
 * `direct`，OS 模式按应用 uid 隔离；未注入时保持纯内存存储。
 */
export function attachPimStorage(
  runtime: Runtime,
  storage: PimStorage,
  name = "default",
): void {
  pimStorageBindings.set(runtime, { storage, name });
  pimAttachHooks.get(runtime)?.();
}

export function installPim(runtime: Runtime): void {
  if (runtime.getClass(PIM)) return;

  const exceptionClasses: Array<[string, string, boolean]> = [
    [UNSUPPORTED_FIELD_EXCEPTION, "java/lang/RuntimeException", false],
    [FIELD_EMPTY_EXCEPTION, "java/lang/RuntimeException", false],
    [FIELD_FULL_EXCEPTION, "java/lang/RuntimeException", false],
  ];
  for (const [name, superName] of exceptionClasses) {
    runtime.defineCoreClass(
      classDef(name, superName, [
        nativeMethod("<init>", "()V"),
        nativeMethod("<init>", "(Ljava/lang/String;)V"),
      ]),
    );
    runtime.registerNative(name, "<init>", "()V", () => undefined);
    runtime.registerNative(name, "<init>", "(Ljava/lang/String;)V", (runtime_, args) => {
      runtime_.setField(args[0], "__message", args[1]);
      return undefined;
    });
  }
  // PIMException 额外接受 (int reason, String message) 且带 getReason()。
  runtime.defineCoreClass(
    classDef(PIM_EXCEPTION, "java/lang/Exception", [
      nativeMethod("<init>", "()V"),
      nativeMethod("<init>", "(Ljava/lang/String;)V"),
      nativeMethod("<init>", "(ILjava/lang/String;)V"),
      nativeMethod("getReason", "()I"),
    ], Object.keys(PIM_EXCEPTION_CONSTANTS).map((name) => ({ name }))),
  );
  setInts(runtime, PIM_EXCEPTION, PIM_EXCEPTION_CONSTANTS);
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

  const fieldsOf = (values: Record<string, number>) =>
    Object.keys(values).map((name) => ({ name }));
  runtime.defineCoreClass(
    classDef(PIM, "java/lang/Object", [
      nativeMethod("getInstance", "()Ljavax/microedition/pim/PIM;", true),
      nativeMethod("openPIMList", "(II)Ljavax/microedition/pim/PIMList;"),
      nativeMethod("openPIMList", "(IILjava/lang/String;)Ljavax/microedition/pim/PIMList;"),
      nativeMethod("listPIMLists", "(I)[Ljava/lang/String;"),
      nativeMethod("supportedSerialFormats", "(I)[Ljava/lang/String;"),
      nativeMethod("fromSerialFormat", "(Ljava/io/InputStream;Ljava/lang/String;)[Ljavax/microedition/pim/PIMItem;"),
      nativeMethod("toSerialFormat", "(Ljavax/microedition/pim/PIMItem;Ljava/io/OutputStream;Ljava/lang/String;Ljava/lang/String;)V"),
    ], fieldsOf(PIM_CONSTANTS)),
  );
  setInts(runtime, PIM, PIM_CONSTANTS);

  runtime.defineCoreClass(
    classDef(PIM_ITEM, "java/lang/Object", PIM_ITEM_METHODS.map((m) => ({ ...m })), fieldsOf(PIM_ITEM_CONSTANTS)),
  );
  setInts(runtime, PIM_ITEM, PIM_ITEM_CONSTANTS);

  runtime.defineCoreClass(
    classDef(CONTACT, PIM_ITEM, CONTACT_METHODS.map((m) => ({ ...m })), fieldsOf(CONTACT_CONSTANTS)),
  );
  setInts(runtime, CONTACT, CONTACT_CONSTANTS);

  runtime.defineCoreClass(classDef(PIM_LIST, "java/lang/Object", PIM_LIST_METHODS.map((m) => ({ ...m }))));
  runtime.defineCoreClass(
    classDef(CONTACT_LIST, PIM_LIST, CONTACT_LIST_METHODS.map((m) => ({ ...m })), fieldsOf(CONTACT_LIST_CONSTANTS)),
  );
  setInts(runtime, CONTACT_LIST, CONTACT_LIST_CONSTANTS);
  runtime.defineCoreClass(
    classDef(CONTACT_LIST_LISTENER, "java/lang/Object", [
      { ...nativeMethod("contactChanged", "(Ljavax/microedition/pim/ContactList;Ljavax/microedition/pim/Contact;I)V"), access: PUBLIC | ABSTRACT },
    ]),
  );
  runtime.defineCoreClass(classDef(EVENT, PIM_ITEM, [], fieldsOf(EVENT_CONSTANTS)));
  setInts(runtime, EVENT, EVENT_CONSTANTS);
  runtime.defineCoreClass(classDef(EVENT_LIST, PIM_LIST, EVENT_LIST_METHODS.map((m) => ({ ...m }))));
  runtime.defineCoreClass(classDef(TODO, PIM_ITEM, [], fieldsOf(TODO_CONSTANTS)));
  setInts(runtime, TODO, TODO_CONSTANTS);
  runtime.defineCoreClass(classDef(TODO_LIST, PIM_LIST, TODO_LIST_METHODS.map((m) => ({ ...m }))));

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
    classDef(PIM_ENUMERATION, ENUMERATION, [
      nativeMethod("hasMoreElements", "()Z"),
      nativeMethod("nextElement", "()Ljava/lang/Object;"),
    ]),
  );
  runtime.registerNative(PIM_ENUMERATION, "hasMoreElements", "()Z", (runtime_, args) => {
    const state = runtime_.hostAt<{ handles: number[]; index: number }>(args[0]);
    return state.index < state.handles.length ? 1 : 0;
  });
  runtime.registerNative(PIM_ENUMERATION, "nextElement", "()Ljava/lang/Object;", (runtime_, args) => {
    const state = runtime_.hostAt<{ handles: number[]; index: number }>(args[0]);
    if (state.index >= state.handles.length) {
      throwJava(runtime_, "java/util/NoSuchElementException", "PIM 枚举没有更多元素");
    }
    return state.handles[state.index++]!;
  });

  const enumerate = (runtime_: Runtime, handles: number[]): number =>
    runtime_.allocateNative(PIM_ENUMERATION, { handles, index: 0 });

  const listOf = (runtime_: Runtime, handle: number): PimListState => {
    if (handle === 0) throwJava(runtime_, "java/lang/NullPointerException", "PIMList 为 null");
    const state = runtime_.hostAt<PimListState>(handle);
    if (!state || !state.type) throwJava(runtime_, "java/lang/IllegalArgumentException", "不是有效的 PIMList");
    return state;
  };
  const itemOf = (runtime_: Runtime, handle: number): PimItemState => {
    if (handle === 0) throwJava(runtime_, "java/lang/NullPointerException", "PIMItem 为 null");
    const state = runtime_.hostAt<PimItemState>(handle);
    if (!state || !state.list) throwJava(runtime_, "java/lang/IllegalArgumentException", "不是有效的 PIMItem");
    return state;
  };
  const ensureWritable = (runtime_: Runtime, list: PimListState): void => {
    if (list.closed) throwJava(runtime_, PIM_EXCEPTION, "PIMList 已关闭");
    if (list.mode === PIM_CONSTANTS.READ_ONLY) {
      throwJava(runtime_, "java/lang/SecurityException", "PIMList 是只读的");
    }
  };
  const ensureOpen = (runtime_: Runtime, list: PimListState): void => {
    if (list.closed) throwJava(runtime_, PIM_EXCEPTION, "PIMList 已关闭");
  };
  const fieldDef = (runtime_: Runtime, list: PimListState, field: number): FieldDef => {
    const def = fieldsForListType(list.type).get(field);
    if (!def) throwJava(runtime_, UNSUPPORTED_FIELD_EXCEPTION, `不支持的字段：${field}`);
    return def;
  };
  const fieldValues = (state: PimItemState, field: number): PimValue[] | undefined =>
    state.fields.get(field);
  const requireValues = (state: PimItemState, field: number): PimValue[] =>
    fieldValues(state, field) ?? [];
  const valueAt = (runtime_: Runtime, state: PimItemState, field: number, index: number): PimValue => {
    fieldDef(runtime_, state.list, field);
    const values = requireValues(state, field);
    if (index < 0 || index >= values.length) {
      throwJava(runtime_, "java/lang/IndexOutOfBoundsException", `字段 ${field} 下标越界：${index}`);
    }
    return values[index]!;
  };
  const checkType = (runtime_: Runtime, def: FieldDef, expected: number, field: number): void => {
    if (def.type !== expected) {
      throwJava(runtime_, "java/lang/IllegalArgumentException", `字段 ${field} 的数据类型不匹配`);
    }
  };
  const addValue = (
    runtime_: Runtime,
    state: PimItemState,
    field: number,
    expected: number,
    value: PimScalar,
    attributes: number,
  ): void => {
    ensureWritable(runtime_, state.list);
    const def = fieldDef(runtime_, state.list, field);
    checkType(runtime_, def, expected, field);
    let values = state.fields.get(field);
    if (!values) {
      values = [];
      state.fields.set(field, values);
    }
    if (values.length >= def.maxValues) {
      throwJava(runtime_, FIELD_FULL_EXCEPTION, `字段 ${field} 的值数量已达上限`);
    }
    values.push({ value, attributes: normalizeAttributes(attributes) });
    state.modified = true;
  };
  const setValue = (
    runtime_: Runtime,
    state: PimItemState,
    field: number,
    index: number,
    expected: number,
    value: PimScalar,
    attributes: number,
  ): void => {
    ensureWritable(runtime_, state.list);
    const def = fieldDef(runtime_, state.list, field);
    checkType(runtime_, def, expected, field);
    const current = valueAt(runtime_, state, field, index);
    current.value = value;
    current.attributes = normalizeAttributes(attributes);
    state.modified = true;
  };

  const newItem = (list: PimListState): PimItemState => {
    const state: PimItemState = {
      runtime: list.runtime,
      list,
      handle: 0,
      committed: false,
      modified: false,
      fields: new Map(),
      categories: new Set(),
    };
    const handle = list.runtime.allocateNative(itemClassForListType(list.type), state);
    state.handle = handle;
    return state;
  };

  const snapshotValue = (value: PimScalar): PersistedPimValue["value"] => {
    if (value instanceof Uint8Array) return [...value];
    if (Array.isArray(value)) return [...value];
    return value;
  };

  const listFromState = (state: PimRuntimeState, type: number): PimListState | undefined => {
    if (type === PIM_CONSTANTS.EVENT_LIST) return state.eventList;
    if (type === PIM_CONSTANTS.TODO_LIST) return state.todoList;
    return state.contactList;
  };

  const createListState = (runtime_: Runtime, type: number, mode: number): PimListState => {
    const state = stateOf(runtime_);
    const list: PimListState = {
      runtime: runtime_,
      type,
      mode,
      handle: 0,
      closed: false,
      items: [],
      categories: new Set(),
      listeners: [],
    };
    list.handle = runtime_.allocateNative(listClassForType(type), list);
    if (type === PIM_CONSTANTS.EVENT_LIST) state.eventList = list;
    else if (type === PIM_CONSTANTS.TODO_LIST) state.todoList = list;
    else state.contactList = list;
    return list;
  };

  const snapshotList = (list: PimListState): PersistedPimList => ({
    categories: [...list.categories].sort(),
    items: list.items
      .filter((item) => item.committed)
      .map((item): PersistedPimItem => ({
        fields: [...item.fields.entries()]
          .filter(([, values]) => values.length > 0)
          .sort(([left], [right]) => left - right)
          .map(([field, values]) => ({
            field,
            values: values.map((entry) => ({
              value: snapshotValue(entry.value),
              attributes: entry.attributes,
            })),
          })),
        categories: [...item.categories].sort(),
        committed: true,
      })),
  });

  const persistPimSnapshot = (runtime_: Runtime): void => {
    const binding = pimStorageBindings.get(runtime_);
    const state = stateOf(runtime_);
    if (!binding || !state.storageLoaded) return;
    const contactList = state.contactList;
    const snapshot: PersistedPimStore = {
      version: 1,
      categories: contactList ? [...contactList.categories].sort() : [],
      items: contactList ? snapshotList(contactList).items : [],
    };
    if (state.eventList) snapshot.events = snapshotList(state.eventList);
    if (state.todoList) snapshot.todos = snapshotList(state.todoList);
    try {
      binding.storage.save(binding.name, snapshot);
    } catch {
      // 宿主存储写失败不打断 MIDlet，当前会话仍保留内存数据
    }
  };

  const restorePimValue = (persisted: PersistedPimValue): PimScalar | undefined => {
    const value = persisted.value;
    if (typeof value === "number" || typeof value === "string") return value;
    if (!Array.isArray(value)) return undefined;
    if (value.every((entry) => typeof entry === "number")) {
      return Uint8Array.from(value as number[], (entry) => entry & 0xff);
    }
    if (value.every((entry) => entry === null || typeof entry === "string")) {
      return [...(value as Array<string | null>)];
    }
    return undefined;
  };

  const loadListSnapshot = (list: PimListState, persistedList: PersistedPimList): void => {
    const fields = fieldsForListType(list.type);
    list.items.length = 0;
    list.categories.clear();
    for (const category of persistedList.categories ?? []) {
      if (typeof category === "string" && category.length > 0) list.categories.add(category);
    }
    for (const persisted of persistedList.items ?? []) {
      if (!persisted || !Array.isArray(persisted.fields)) continue;
      const item = newItem(list);
      for (const persistedField of persisted.fields) {
        if (!persistedField || typeof persistedField.field !== "number") continue;
        const def = fields.get(persistedField.field);
        if (!def) continue;
        const values: PimValue[] = [];
        for (const persistedValue of persistedField.values ?? []) {
          if (values.length >= def.maxValues) break;
          if (!persistedValue) continue;
          const value = restorePimValue(persistedValue);
          if (value === undefined) continue;
          const matchesType =
            def.type === STRING ? typeof value === "string"
              : def.type === STRING_ARRAY ? Array.isArray(value)
                : def.type === BINARY ? value instanceof Uint8Array
                  : typeof value === "number";
          if (!matchesType) continue;
          values.push({
            value,
            attributes: normalizeAttributes(Number(persistedValue.attributes) | 0),
          });
        }
        if (values.length > 0) item.fields.set(persistedField.field, values);
      }
      for (const category of persisted.categories ?? []) {
        if (typeof category === "string" && category.length > 0) item.categories.add(category);
      }
      item.committed = persisted.committed !== false;
      item.modified = false;
      if (item.committed) list.items.push(item);
    }
  };

  const loadPimSnapshot = (runtime_: Runtime): void => {
    const binding = pimStorageBindings.get(runtime_);
    const runtimeState = stateOf(runtime_);
    if (!binding || runtimeState.storageLoaded) return;
    runtimeState.storageLoaded = true;
    let snapshot: PersistedPimStore | undefined;
    try {
      snapshot = binding.storage.load(binding.name);
    } catch {
      snapshot = undefined;
    }
    if (!snapshot) return;
    const contactList =
      listFromState(runtimeState, PIM_CONSTANTS.CONTACT_LIST!) ??
      createListState(runtime_, PIM_CONSTANTS.CONTACT_LIST!, PIM_CONSTANTS.READ_WRITE!);
    loadListSnapshot(contactList, {
      categories: snapshot.categories ?? [],
      items: snapshot.items ?? [],
    });
    if (snapshot.events) {
      const eventList =
        listFromState(runtimeState, PIM_CONSTANTS.EVENT_LIST!) ??
        createListState(runtime_, PIM_CONSTANTS.EVENT_LIST!, PIM_CONSTANTS.READ_WRITE!);
      loadListSnapshot(eventList, snapshot.events);
    }
    if (snapshot.todos) {
      const todoList =
        listFromState(runtimeState, PIM_CONSTANTS.TODO_LIST!) ??
        createListState(runtime_, PIM_CONSTANTS.TODO_LIST!, PIM_CONSTANTS.READ_WRITE!);
      loadListSnapshot(todoList, snapshot.todos);
    }
  };

  const notify = (list: PimListState, item: PimItemState, type: number): void => {
    if (list.type !== PIM_CONSTANTS.CONTACT_LIST) return;
    for (const listener of [...list.listeners]) {
      if (listener === 0) continue;
      try {
        list.runtime.callVirtual(
          listener,
          "contactChanged",
          "(Ljavax/microedition/pim/ContactList;Ljavax/microedition/pim/Contact;I)V",
          [list.handle, item.handle, type],
        );
      } catch {
        // 监听器抛异常不能破坏 PIM 存储操作
      }
    }
  };

  const cloneItem = (list: PimListState, source: PimItemState): PimItemState => {
    const copy = newItem(list);
    for (const [field, values] of source.fields) {
      copy.fields.set(
        field,
        values.map((entry) => ({
          value:
            entry.value instanceof Uint8Array
              ? entry.value.slice()
              : Array.isArray(entry.value)
                ? [...entry.value]
                : entry.value,
          attributes: entry.attributes,
        })),
      );
    }
    for (const category of source.categories) copy.categories.add(category);
    copy.modified = true;
    return copy;
  };

  const matchingItem = (target: PimItemState, pattern: PimItemState): boolean => {
    for (const [field, patternValues] of pattern.fields) {
      if (patternValues.length === 0) continue;
      const targetValues = target.fields.get(field) ?? [];
      if (targetValues.length === 0) return false;
      for (const patternValue of patternValues) {
        if (!targetValues.some((candidate) => scalarEquals(candidate.value, patternValue.value))) {
          return false;
        }
      }
    }
    return true;
  };

  const commitItem = (runtime_: Runtime, item: PimItemState): void => {
    const list = item.list;
    ensureWritable(runtime_, list);
    if (!item.committed) {
      list.items.push(item);
      item.committed = true;
      item.modified = false;
      notify(list, item, CONTACT_ADDED);
    } else {
      item.modified = false;
      notify(list, item, CONTACT_UPDATED);
    }
    persistPimSnapshot(runtime_);
  };

  const addItemToList = (
    runtime_: Runtime,
    list: PimListState,
    item: PimItemState,
    what: string,
  ): void => {
    ensureWritable(runtime_, list);
    if (item.committed && list.items.includes(item)) {
      throwJava(runtime_, PIM_EXCEPTION, `${what}已在列表中`);
    }
    if (item.list !== list) {
      const oldIndex = item.list.items.indexOf(item);
      if (oldIndex >= 0) item.list.items.splice(oldIndex, 1);
      item.list = list;
    }
    if (!list.items.includes(item)) list.items.push(item);
    item.committed = true;
    item.modified = false;
    notify(list, item, CONTACT_ADDED);
    persistPimSnapshot(runtime_);
  };

  const removeItem = (runtime_: Runtime, list: PimListState, item: PimItemState): void => {
    ensureWritable(runtime_, list);
    const index = list.items.indexOf(item);
    if (index < 0) throwJava(runtime_, PIM_EXCEPTION, "项目不属于该列表");
    list.items.splice(index, 1);
    item.committed = false;
    item.modified = true;
    notify(list, item, CONTACT_REMOVED);
    persistPimSnapshot(runtime_);
  };

  const ensureList = (runtime_: Runtime, type: number, mode: number): PimListState => {
    const state = stateOf(runtime_);
    let list = listFromState(state, type);
    if (!list) list = createListState(runtime_, type, mode);
    else {
      list.mode = mode;
      list.closed = false;
    }
    loadPimSnapshot(runtime_);
    return list;
  };

  // ---- PIM ---------------------------------------------------------------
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
    if (listType !== 1 && listType !== 2 && listType !== 3) {
      throwJava(runtime_, "java/lang/IllegalArgumentException", `非法的 PIMList 类型：${listType}`);
    }
    return ensureList(runtime_, listType, mode).handle;
  });
  runtime.registerNative(PIM, "openPIMList", "(IILjava/lang/String;)Ljavax/microedition/pim/PIMList;", (runtime_, args) => {
    const listType = args[1];
    const mode = args[2];
    if (mode !== 1 && mode !== 2 && mode !== 3) {
      throwJava(runtime_, "java/lang/IllegalArgumentException", `非法的 PIMList 模式：${mode}`);
    }
    if (listType !== 1 && listType !== 2 && listType !== 3) {
      throwJava(runtime_, "java/lang/IllegalArgumentException", `非法的 PIMList 类型：${listType}`);
    }
    if (args[3] !== 0 && runtime_.stringAt(args[3]).toLowerCase() !== listNameForType(listType)) {
      throwJava(runtime_, PIM_EXCEPTION, `PIM 列表不存在：${runtime_.stringAt(args[3])}`);
    }
    return ensureList(runtime_, listType, mode).handle;
  });
  runtime.registerNative(PIM, "listPIMLists", "(I)[Ljava/lang/String;", (runtime_, args) => {
    const listType = args[1];
    if (listType !== 1 && listType !== 2 && listType !== 3) {
      throwJava(runtime_, "java/lang/IllegalArgumentException", `非法的 PIMList 类型：${listType}`);
    }
    return stringArray(runtime_, [listNameForType(listType)]);
  });
  runtime.registerNative(PIM, "supportedSerialFormats", "(I)[Ljava/lang/String;", (runtime_, args) => {
    const listType = args[1];
    if (listType !== 1 && listType !== 2 && listType !== 3) {
      throwJava(runtime_, "java/lang/IllegalArgumentException", `非法的 PIMList 类型：${listType}`);
    }
    return stringArray(runtime_, [listType === 1 ? "VCARD" : "VCALENDAR"]);
  });
  runtime.registerNative(
    PIM,
    "fromSerialFormat",
    "(Ljava/io/InputStream;Ljava/lang/String;)[Ljavax/microedition/pim/PIMItem;",
    (runtime_, args) => {
      if (args[1] === 0) {
        throwJava(runtime_, "java/lang/NullPointerException", "InputStream 为 null");
      }
      if (args[2] === 0) {
        throwJava(runtime_, "java/lang/NullPointerException", "字符编码为 null");
      }
      const bytes = readPimStream(runtime_, args[1]);
      const text = new TextDecoder().decode(bytes);
      const items: PimItemState[] = [];
      if (/BEGIN:VCALENDAR/i.test(text)) {
        for (const entry of parseVCalendarText(text)) {
          const listType =
            entry.kind === "VEVENT"
              ? PIM_CONSTANTS.EVENT_LIST!
              : PIM_CONSTANTS.TODO_LIST!;
          const list = ensureList(runtime_, listType, PIM_CONSTANTS.READ_WRITE!);
          const item = newItem(list);
          for (const [field, values] of entry.fields) item.fields.set(field, values);
          for (const category of entry.categories) {
            item.categories.add(category);
            list.categories.add(category);
          }
          item.modified = true;
          items.push(item);
        }
      } else {
        const parsed = parseVCardText(text);
        const list = ensureList(runtime_, PIM_CONSTANTS.CONTACT_LIST!, PIM_CONSTANTS.READ_WRITE!);
        for (const entry of parsed) {
          const item = newItem(list);
          for (const [field, values] of entry.fields) item.fields.set(field, values);
          for (const category of entry.categories) {
            item.categories.add(category);
            list.categories.add(category);
          }
          item.modified = true;
          items.push(item);
        }
      }
      const array = runtime_.allocateArray("Ljavax/microedition/pim/PIMItem;", items.length);
      const values = runtime_.arrayAt(array).values;
      for (let index = 0; index < items.length; index += 1) values[index] = items[index]!.handle;
      return array;
    },
  );
  runtime.registerNative(
    PIM,
    "toSerialFormat",
    "(Ljavax/microedition/pim/PIMItem;Ljava/io/OutputStream;Ljava/lang/String;Ljava/lang/String;)V",
    (runtime_, args) => {
      const item = itemOf(runtime_, args[1]);
      if (args[2] === 0) {
        throwJava(runtime_, "java/lang/NullPointerException", "OutputStream 为 null");
      }
      if (args[3] === 0) {
        throwJava(runtime_, "java/lang/NullPointerException", "字符编码为 null");
      }
      if (args[4] === 0) {
        throwJava(runtime_, "java/lang/IllegalArgumentException", "PIM 串行格式为空");
      }
      const format = runtime_.stringAt(args[4]).toUpperCase();
      let text: string;
      if (format === "VCARD" || format === "VCF") {
        if (item.list.type !== PIM_CONSTANTS.CONTACT_LIST) {
          throwJava(runtime_, "java/lang/IllegalArgumentException", `该 PIMItem 不支持串行格式：${format}`);
        }
        text = formatVCardText(item);
      } else if (format === "VCALENDAR" || format === "VCS") {
        if (item.list.type === PIM_CONSTANTS.EVENT_LIST) {
          text = formatVCalendarEventText(item);
        } else if (item.list.type === PIM_CONSTANTS.TODO_LIST) {
          text = formatVCalendarTodoText(item);
        } else {
          throwJava(runtime_, "java/lang/IllegalArgumentException", `该 PIMItem 不支持串行格式：${format}`);
        }
      } else {
        throwJava(runtime_, "java/lang/IllegalArgumentException", `不支持的 PIM 串行格式：${format}`);
      }
      const bytes = new TextEncoder().encode(text);
      writePimStream(runtime_, args[2], bytes);
      return undefined;
    },
  );

  // ---- PIMList / ContactList 查询与类别 -----------------------------------
  const registerListNative = (name: string, descriptor: string, fn: (runtime_: Runtime, args: readonly number[]) => number | undefined | void): void => {
    for (const className of [PIM_LIST, CONTACT_LIST, EVENT_LIST, TODO_LIST]) {
      runtime.registerNative(className, name, descriptor, fn as never);
    }
  };

  registerListNative("getSupportedFields", "()[I", (runtime_, args) => {
    const list = listOf(runtime_, args[0]);
    return intArray(runtime_, [...fieldsForListType(list.type).keys()].sort((a, b) => a - b));
  });
  registerListNative("isSupportedField", "(I)Z", (runtime_, args) => {
    const list = listOf(runtime_, args[0]);
    return fieldsForListType(list.type).has(args[1]) ? 1 : 0;
  });
  registerListNative("getFieldDataType", "(I)I", (runtime_, args) => {
    const list = listOf(runtime_, args[0]);
    return fieldsForListType(list.type).get(args[1])?.type ?? -1;
  });
  registerListNative("getFieldLabel", "(I)Ljava/lang/String;", (runtime_, args) => {
    const list = listOf(runtime_, args[0]);
    return runtime_.internString(fieldsForListType(list.type).get(args[1])?.label ?? "");
  });
  registerListNative("getAttributeLabel", "(I)Ljava/lang/String;", (runtime_, args) => {
    const attribute = args[1];
    const match = ATTRIBUTE_BITS.find(([bit]) => bit === attribute);
    return runtime_.internString(match?.[1] ?? "");
  });
  registerListNative("getSupportedAttributes", "(I)[I", (runtime_, args) => {
    const list = listOf(runtime_, args[0]);
    if (!fieldsForListType(list.type).has(args[1])) return intArray(runtime_, []);
    return intArray(
      runtime_,
      list.type === PIM_CONSTANTS.CONTACT_LIST ? ATTRIBUTE_BITS.map(([bit]) => bit) : [],
    );
  });
  registerListNative("isSupportedAttribute", "(II)Z", (runtime_, args) => {
    const list = listOf(runtime_, args[0]);
    const [field, attribute] = [args[1], args[2]];
    if (!fieldsForListType(list.type).has(field)) return 0;
    if (attribute === ATTR_NONE) return 1;
    if (list.type !== PIM_CONSTANTS.CONTACT_LIST) return 0;
    return (attribute & ~ATTR_MASK) === 0 && (ATTR_MASK & attribute) !== 0 ? 1 : 0;
  });
  registerListNative("getSupportedArrayElements", "(I)[I", (runtime_, args) => {
    const list = listOf(runtime_, args[0]);
    const def = fieldsForListType(list.type).get(args[1]);
    return intArray(runtime_, def?.arraySize ? Array.from({ length: def.arraySize }, (_, index) => index) : []);
  });
  registerListNative("isSupportedArrayElement", "(II)Z", (runtime_, args) => {
    const list = listOf(runtime_, args[0]);
    const [field, element] = [args[1], args[2]];
    const def = fieldsForListType(list.type).get(field);
    return def?.arraySize !== undefined && element >= 0 && element < def.arraySize ? 1 : 0;
  });
  registerListNative("getArrayElementLabel", "(II)Ljava/lang/String;", (runtime_, args) => {
    const list = listOf(runtime_, args[0]);
    const def = fieldsForListType(list.type).get(args[1]);
    return runtime_.internString(def?.arrayLabels?.[args[2]] ?? "");
  });
  registerListNative("stringArraySize", "(I)I", (runtime_, args) => {
    const list = listOf(runtime_, args[0]);
    return fieldsForListType(list.type).get(args[1])?.arraySize ?? 0;
  });
  registerListNative("maxValues", "(I)I", (runtime_, args) => {
    const list = listOf(runtime_, args[0]);
    return fieldsForListType(list.type).get(args[1])?.maxValues ?? 0;
  });
  registerListNative("numItems", "()I", (runtime_, args) => listOf(runtime_, args[0]).items.length);
  registerListNative("maxCategories", "()I", () => -1);
  registerListNative("getName", "()Ljava/lang/String;", (runtime_, args) =>
    runtime_.internString(listNameForType(listOf(runtime_, args[0]).type)),
  );

  registerListNative("addCategory", "(Ljava/lang/String;)V", (runtime_, args) => {
    const list = listOf(runtime_, args[0]);
    ensureWritable(runtime_, list);
    const category = stringArg(runtime_, args[1], "category");
    if (category.length === 0) throwJava(runtime_, "java/lang/IllegalArgumentException", "类别不能为空");
    list.categories.add(category);
    persistPimSnapshot(runtime_);
    return undefined;
  });
  registerListNative("removeCategory", "(Ljava/lang/String;)V", (runtime_, args) => {
    const list = listOf(runtime_, args[0]);
    ensureWritable(runtime_, list);
    const category = stringArg(runtime_, args[1], "category");
    list.categories.delete(category);
    for (const item of list.items) item.categories.delete(category);
    persistPimSnapshot(runtime_);
    return undefined;
  });
  registerListNative("deleteCategory", "(Ljava/lang/String;Z)V", (runtime_, args) => {
    const list = listOf(runtime_, args[0]);
    ensureWritable(runtime_, list);
    const category = stringArg(runtime_, args[1], "category");
    list.categories.delete(category);
    const unassign = args[2] !== 0;
    for (let index = list.items.length - 1; index >= 0; index -= 1) {
      const item = list.items[index]!;
      if (item.categories.delete(category) && unassign && item.categories.size === 0) {
        list.items.splice(index, 1);
        item.committed = false;
        notify(list, item, CONTACT_REMOVED);
      }
    }
    persistPimSnapshot(runtime_);
    return undefined;
  });
  registerListNative("renameCategory", "(Ljava/lang/String;Ljava/lang/String;)V", (runtime_, args) => {
    const list = listOf(runtime_, args[0]);
    ensureWritable(runtime_, list);
    const current = stringArg(runtime_, args[1], "currentCategory");
    const next = stringArg(runtime_, args[2], "newCategory");
    if (next.length === 0) throwJava(runtime_, "java/lang/IllegalArgumentException", "新类别不能为空");
    if (list.categories.delete(current)) list.categories.add(next);
    for (const item of list.items) {
      if (item.categories.delete(current)) item.categories.add(next);
    }
    persistPimSnapshot(runtime_);
    return undefined;
  });
  registerListNative("getCategories", "()[Ljava/lang/String;", (runtime_, args) => {
    const list = listOf(runtime_, args[0]);
    ensureOpen(runtime_, list);
    return stringArray(runtime_, [...list.categories].sort());
  });
  registerListNative("getCategory", "(I)Ljava/lang/String;", (runtime_, args) => {
    const list = listOf(runtime_, args[0]);
    ensureOpen(runtime_, list);
    const categories = [...list.categories].sort();
    const category = categories[args[1]];
    if (category === undefined) throwJava(runtime_, "java/lang/IndexOutOfBoundsException", "类别下标越界");
    return runtime_.internString(category);
  });
  registerListNative("isCategory", "(Ljava/lang/String;)Z", (runtime_, args) => {
    const list = listOf(runtime_, args[0]);
    ensureOpen(runtime_, list);
    const category = stringArg(runtime_, args[1], "category");
    return list.categories.has(category) ? 1 : 0;
  });
  registerListNative("close", "()V", (runtime_, args) => {
    const list = listOf(runtime_, args[0]);
    list.closed = true;
    return undefined;
  });

  const makeItemsEnum = (runtime_: Runtime, items: PimItemState[]): number =>
    enumerate(runtime_, items.map((item) => item.handle));
  registerListNative("items", "()Ljava/util/Enumeration;", (runtime_, args) => {
    const list = listOf(runtime_, args[0]);
    ensureOpen(runtime_, list);
    return makeItemsEnum(runtime_, list.items);
  });
  registerListNative("items", "(Ljavax/microedition/pim/PIMItem;)Ljava/util/Enumeration;", (runtime_, args) => {
    const list = listOf(runtime_, args[0]);
    ensureOpen(runtime_, list);
    const pattern = itemOf(runtime_, args[1]);
    return makeItemsEnum(runtime_, list.items.filter((item) => matchingItem(item, pattern)));
  });
  registerListNative("items", "(Ljava/lang/String;)Ljava/util/Enumeration;", (runtime_, args) => {
    const list = listOf(runtime_, args[0]);
    ensureOpen(runtime_, list);
    const needle = stringArg(runtime_, args[1], "matchingValue").toLowerCase();
    return makeItemsEnum(
      runtime_,
      list.items.filter((item) => itemContainsString(item, needle)),
    );
  });
  registerListNative("itemsByCategory", "(Ljava/lang/String;)Ljava/util/Enumeration;", (runtime_, args) => {
    const list = listOf(runtime_, args[0]);
    ensureOpen(runtime_, list);
    if (args[1] === 0) return makeItemsEnum(runtime_, list.items.filter((item) => item.categories.size === 0));
    const category = runtime_.stringAt(args[1]);
    return makeItemsEnum(runtime_, list.items.filter((item) => item.categories.has(category)));
  });
  registerListNative("removeItem", "(Ljavax/microedition/pim/PIMItem;)V", (runtime_, args) => {
    const list = listOf(runtime_, args[0]);
    const item = itemOf(runtime_, args[1]);
    if (item.list !== list) throwJava(runtime_, PIM_EXCEPTION, "项目不属于该列表");
    removeItem(runtime_, list, item);
    return undefined;
  });

  // ---- ContactList 管理 ---------------------------------------------------
  runtime.registerNative(CONTACT_LIST, "createContact", "()Ljavax/microedition/pim/Contact;", (runtime_, args) => {
    const list = listOf(runtime_, args[0]);
    ensureWritable(runtime_, list);
    return newItem(list).handle;
  });
  runtime.registerNative(CONTACT_LIST, "importContact", "(Ljavax/microedition/pim/Contact;)Ljavax/microedition/pim/Contact;", (runtime_, args) => {
    const list = listOf(runtime_, args[0]);
    ensureWritable(runtime_, list);
    const source = itemOf(runtime_, args[1]);
    return cloneItem(list, source).handle;
  });
  runtime.registerNative(CONTACT_LIST, "removeContact", "(Ljavax/microedition/pim/Contact;)V", (runtime_, args) => {
    const list = listOf(runtime_, args[0]);
    const item = itemOf(runtime_, args[1]);
    if (item.list !== list) throwJava(runtime_, PIM_EXCEPTION, "联系人不属于该列表");
    removeItem(runtime_, list, item);
    return undefined;
  });
  runtime.registerNative(CONTACT_LIST, "addContactListener", "(Ljavax/microedition/pim/ContactListListener;)V", (runtime_, args) => {
    const list = listOf(runtime_, args[0]);
    const listener = args[1];
    if (listener === 0) throwJava(runtime_, "java/lang/NullPointerException", "listener 为 null");
    if (!list.listeners.includes(listener)) list.listeners.push(listener);
    return undefined;
  });
  runtime.registerNative(CONTACT_LIST, "removeContactListener", "(Ljavax/microedition/pim/ContactListListener;)V", (runtime_, args) => {
    const list = listOf(runtime_, args[0]);
    const listener = args[1];
    if (listener === 0) throwJava(runtime_, "java/lang/NullPointerException", "listener 为 null");
    list.listeners = list.listeners.filter((candidate) => candidate !== listener);
    return undefined;
  });

  // ---- PIMItem / Contact 值存储（注册到 PIM_ITEM，CONTACT 继承） -------------
  const registerItemNative = (name: string, descriptor: string, fn: (runtime_: Runtime, args: readonly number[]) => number | undefined | void): void => {
    for (const className of [PIM_ITEM, CONTACT, EVENT, TODO]) {
      runtime.registerNative(className, name, descriptor, fn as never);
    }
  };
  registerItemNative("getPIMList", "()Ljavax/microedition/pim/PIMList;", (runtime_, args) => itemOf(runtime_, args[0]).list.handle);
  registerItemNative("isModified", "()Z", (runtime_, args) => (itemOf(runtime_, args[0]).modified ? 1 : 0));
  registerItemNative("commit", "()V", (runtime_, args) => {
    commitItem(runtime_, itemOf(runtime_, args[0]));
    return undefined;
  });
  registerItemNative("getFields", "()[I", (runtime_, args) => {
    const item = itemOf(runtime_, args[0]);
    const fields = [...item.fields.entries()]
      .filter(([, values]) => values.length > 0)
      .map(([field]) => field)
      .sort((a, b) => a - b);
    return intArray(runtime_, fields);
  });
  registerItemNative("countValues", "(I)I", (runtime_, args) => {
    const item = itemOf(runtime_, args[0]);
    fieldDef(runtime_, item.list, args[1]);
    return item.fields.get(args[1])?.length ?? 0;
  });
  registerItemNative("getAttributes", "(II)I", (runtime_, args) => valueAt(runtime_, itemOf(runtime_, args[0]), args[1], args[2]).attributes);

  // add*
  registerItemNative("addString", "(IILjava/lang/String;)V", (runtime_, args) => {
    const item = itemOf(runtime_, args[0]);
    addValue(runtime_, item, args[1], STRING, stringArg(runtime_, args[3], "value"), args[2]);
    return undefined;
  });
  registerItemNative("addStringArray", "(II[Ljava/lang/String;)V", (runtime_, args) => {
    const item = itemOf(runtime_, args[0]);
    addValue(runtime_, item, args[1], STRING_ARRAY, stringArrayArg(runtime_, args[3], "value"), args[2]);
    return undefined;
  });
  registerItemNative("addInt", "(III)V", (runtime_, args) => {
    const item = itemOf(runtime_, args[0]);
    addValue(runtime_, item, args[1], INT, args[3] | 0, args[2]);
    return undefined;
  });
  registerItemNative("addBoolean", "(IIZ)V", (runtime_, args) => {
    const item = itemOf(runtime_, args[0]);
    addValue(runtime_, item, args[1], BOOLEAN, args[3] !== 0 ? 1 : 0, args[2]);
    return undefined;
  });
  registerItemNative("addDate", "(IIJ)V", (runtime_, args) => {
    const item = itemOf(runtime_, args[0]);
    addValue(runtime_, item, args[1], DATE, longAt(args, 3), args[2]);
    return undefined;
  });
  registerItemNative("addBinary", "(II[BII)V", (runtime_, args) => {
    const item = itemOf(runtime_, args[0]);
    addValue(runtime_, item, args[1], BINARY, bytesArg(runtime_, args[3], args[4], args[5], "value"), args[2]);
    return undefined;
  });

  // set*
  registerItemNative("setString", "(IIILjava/lang/String;)V", (runtime_, args) => {
    setValue(runtime_, itemOf(runtime_, args[0]), args[1], args[2], STRING, stringArg(runtime_, args[4], "value"), args[3]);
    return undefined;
  });
  registerItemNative("setStringArray", "(III[Ljava/lang/String;)V", (runtime_, args) => {
    setValue(runtime_, itemOf(runtime_, args[0]), args[1], args[2], STRING_ARRAY, stringArrayArg(runtime_, args[4], "value"), args[3]);
    return undefined;
  });
  registerItemNative("setInt", "(IIII)V", (runtime_, args) => {
    setValue(runtime_, itemOf(runtime_, args[0]), args[1], args[2], INT, args[4] | 0, args[3]);
    return undefined;
  });
  registerItemNative("setBoolean", "(IIIZ)V", (runtime_, args) => {
    setValue(runtime_, itemOf(runtime_, args[0]), args[1], args[2], BOOLEAN, args[4] !== 0 ? 1 : 0, args[3]);
    return undefined;
  });
  registerItemNative("setDate", "(IIIJ)V", (runtime_, args) => {
    setValue(runtime_, itemOf(runtime_, args[0]), args[1], args[2], DATE, longAt(args, 4), args[3]);
    return undefined;
  });
  registerItemNative("setBinary", "(III[BII)V", (runtime_, args) => {
    setValue(
      runtime_,
      itemOf(runtime_, args[0]),
      args[1],
      args[2],
      BINARY,
      bytesArg(runtime_, args[4], args[5], args[6], "value"),
      args[3],
    );
    return undefined;
  });

  // get*
  registerItemNative("getString", "(II)Ljava/lang/String;", (runtime_, args) => {
    const item = itemOf(runtime_, args[0]);
    fieldDef(runtime_, item.list, args[1]);
    const value = valueAt(runtime_, item, args[1], args[2]);
    if (typeof value.value !== "string") throwJava(runtime_, "java/lang/IllegalArgumentException", `字段 ${args[1]} 不是字符串类型`);
    return runtime_.internString(value.value);
  });
  registerItemNative("getStringArray", "(II)[Ljava/lang/String;", (runtime_, args) => {
    const item = itemOf(runtime_, args[0]);
    fieldDef(runtime_, item.list, args[1]);
    const value = valueAt(runtime_, item, args[1], args[2]);
    if (!Array.isArray(value.value)) throwJava(runtime_, "java/lang/IllegalArgumentException", `字段 ${args[1]} 不是字符串数组类型`);
    return stringArray(runtime_, value.value as Array<string | null>);
  });
  registerItemNative("getInt", "(II)I", (runtime_, args) => {
    const item = itemOf(runtime_, args[0]);
    fieldDef(runtime_, item.list, args[1]);
    const value = valueAt(runtime_, item, args[1], args[2]);
    if (typeof value.value !== "number") throwJava(runtime_, "java/lang/IllegalArgumentException", `字段 ${args[1]} 不是整数类型`);
    return value.value | 0;
  });
  registerItemNative("getBoolean", "(II)Z", (runtime_, args) => {
    const item = itemOf(runtime_, args[0]);
    fieldDef(runtime_, item.list, args[1]);
    const value = valueAt(runtime_, item, args[1], args[2]);
    if (typeof value.value !== "number") throwJava(runtime_, "java/lang/IllegalArgumentException", `字段 ${args[1]} 不是布尔类型`);
    return value.value !== 0 ? 1 : 0;
  });
  registerItemNative("getDate", "(II)J", (runtime_, args) => {
    const item = itemOf(runtime_, args[0]);
    fieldDef(runtime_, item.list, args[1]);
    const value = valueAt(runtime_, item, args[1], args[2]);
    if (typeof value.value !== "number") throwJava(runtime_, "java/lang/IllegalArgumentException", `字段 ${args[1]} 不是日期类型`);
    return value.value;
  });
  registerItemNative("getBinary", "(II)[B", (runtime_, args) => {
    const item = itemOf(runtime_, args[0]);
    fieldDef(runtime_, item.list, args[1]);
    const value = valueAt(runtime_, item, args[1], args[2]);
    if (!(value.value instanceof Uint8Array)) throwJava(runtime_, "java/lang/IllegalArgumentException", `字段 ${args[1]} 不是二进制类型`);
    return byteArray(runtime_, value.value);
  });
  registerItemNative("removeValue", "(II)V", (runtime_, args) => {
    const item = itemOf(runtime_, args[0]);
    ensureWritable(runtime_, item.list);
    fieldDef(runtime_, item.list, args[1]);
    const values = requireValues(item, args[1]);
    if (args[2] < 0 || args[2] >= values.length) {
      throwJava(runtime_, "java/lang/IndexOutOfBoundsException", `字段 ${args[1]} 下标越界：${args[2]}`);
    }
    values.splice(args[2], 1);
    if (values.length === 0) item.fields.delete(args[1]);
    item.modified = true;
    return undefined;
  });

  // categories on item
  registerItemNative("addToCategory", "(Ljava/lang/String;)V", (runtime_, args) => {
    const item = itemOf(runtime_, args[0]);
    ensureWritable(runtime_, item.list);
    const category = stringArg(runtime_, args[1], "category");
    if (category.length === 0) throwJava(runtime_, "java/lang/IllegalArgumentException", "类别不能为空");
    item.categories.add(category);
    item.list.categories.add(category);
    item.modified = true;
    return undefined;
  });
  registerItemNative("removeFromCategory", "(Ljava/lang/String;)V", (runtime_, args) => {
    const item = itemOf(runtime_, args[0]);
    ensureWritable(runtime_, item.list);
    const category = stringArg(runtime_, args[1], "category");
    item.categories.delete(category);
    item.modified = true;
    return undefined;
  });
  registerItemNative("getCategories", "()[Ljava/lang/String;", (runtime_, args) => {
    const item = itemOf(runtime_, args[0]);
    return stringArray(runtime_, [...item.categories].sort());
  });
  registerItemNative("maxCategories", "()I", () => -1);

  // Contact 便捷方法
  runtime.registerNative(CONTACT, "getPreferredIndex", "(I)I", (runtime_, args) => {
    const item = itemOf(runtime_, args[0]);
    fieldDef(runtime_, item.list, args[1]);
    const values = requireValues(item, args[1]);
    return values.findIndex((entry) => (entry.attributes & CONTACT_CONSTANTS.ATTR_PREFERRED!) !== 0);
  });
  runtime.registerNative(CONTACT, "getFormattedName", "()Ljava/lang/String;", (runtime_, args) => {
    const item = itemOf(runtime_, args[0]);
    const value = item.fields.get(CONTACT_CONSTANTS.FORMATTED_NAME!)?.[0]?.value;
    return runtime_.internString(typeof value === "string" ? value : "");
  });
  runtime.registerNative(CONTACT, "setFormattedName", "(Ljava/lang/String;)V", (runtime_, args) => {
    const item = itemOf(runtime_, args[0]);
    ensureWritable(runtime_, item.list);
    const text = stringArg(runtime_, args[1], "formattedName");
    const field = CONTACT_CONSTANTS.FORMATTED_NAME!;
    const values = item.fields.get(field);
    if (values && values.length > 0) values[0]!.value = text;
    else item.fields.set(field, [{ value: text, attributes: ATTR_NONE }]);
    item.modified = true;
    return undefined;
  });
  runtime.registerNative(CONTACT, "getRevision", "()Ljava/lang/String;", (runtime_, args) => {
    const item = itemOf(runtime_, args[0]);
    const value = item.fields.get(CONTACT_CONSTANTS.REVISION!)?.[0]?.value;
    return runtime_.internString(typeof value === "number" ? String(value) : "");
  });
  runtime.registerNative(CONTACT, "setRevision", "(Ljava/lang/String;)V", (runtime_, args) => {
    const item = itemOf(runtime_, args[0]);
    ensureWritable(runtime_, item.list);
    const text = runtime_.stringAt(args[1]);
    const field = CONTACT_CONSTANTS.REVISION!;
    const values = item.fields.get(field);
    const numeric = Number(text);
    const value = text.length > 0 && Number.isFinite(numeric) ? numeric : Date.now();
    if (values && values.length > 0) values[0]!.value = value;
    else item.fields.set(field, [{ value, attributes: ATTR_NONE }]);
    item.modified = true;
    return undefined;
  });

  // 运行时已经打开过列表时，后挂载的宿主存储立即替换内存内容。
  pimAttachHooks.set(runtime, () => {
    const state = stateOf(runtime);
    state.storageLoaded = false;
    for (const list of [state.contactList, state.eventList, state.todoList]) {
      if (!list) continue;
      list.items.length = 0;
      list.categories.clear();
    }
    loadPimSnapshot(runtime);
  });

  const requireTypedItem = (
    runtime_: Runtime,
    handle: number,
    expectedClass: string,
    what: string,
  ): PimItemState => {
    const item = itemOf(runtime_, handle);
    if (!runtime_.isAssignable(runtime_.classNameOf(handle), expectedClass)) {
      throwJava(runtime_, "java/lang/IllegalArgumentException", `${what} 类型不匹配`);
    }
    return item;
  };

  runtime.registerNative(EVENT_LIST, "addEvent", "(Ljavax/microedition/pim/Event;)V", (runtime_, args) => {
    const list = listOf(runtime_, args[0]);
    if (list.type !== PIM_CONSTANTS.EVENT_LIST) {
      throwJava(runtime_, PIM_EXCEPTION, "不是事件列表");
    }
    const item = requireTypedItem(runtime_, args[1], EVENT, "Event");
    addItemToList(runtime_, list, item, "事件");
    return undefined;
  });
  runtime.registerNative(EVENT_LIST, "removeEvent", "(Ljavax/microedition/pim/Event;)V", (runtime_, args) => {
    const list = listOf(runtime_, args[0]);
    if (list.type !== PIM_CONSTANTS.EVENT_LIST) {
      throwJava(runtime_, PIM_EXCEPTION, "不是事件列表");
    }
    const item = requireTypedItem(runtime_, args[1], EVENT, "Event");
    removeItem(runtime_, list, item);
    return undefined;
  });
  runtime.registerNative(TODO_LIST, "addTodo", "(Ljavax/microedition/pim/Todo;)V", (runtime_, args) => {
    const list = listOf(runtime_, args[0]);
    if (list.type !== PIM_CONSTANTS.TODO_LIST) {
      throwJava(runtime_, PIM_EXCEPTION, "不是待办列表");
    }
    const item = requireTypedItem(runtime_, args[1], TODO, "Todo");
    addItemToList(runtime_, list, item, "待办");
    return undefined;
  });
  runtime.registerNative(TODO_LIST, "removeTodo", "(Ljavax/microedition/pim/Todo;)V", (runtime_, args) => {
    const list = listOf(runtime_, args[0]);
    if (list.type !== PIM_CONSTANTS.TODO_LIST) {
      throwJava(runtime_, PIM_EXCEPTION, "不是待办列表");
    }
    const item = requireTypedItem(runtime_, args[1], TODO, "Todo");
    removeItem(runtime_, list, item);
    return undefined;
  });
}

function scalarEquals(left: PimScalar, right: PimScalar): boolean {
  if (left instanceof Uint8Array && right instanceof Uint8Array) {
    if (left.length !== right.length) return false;
    for (let i = 0; i < left.length; i += 1) if (left[i] !== right[i]) return false;
    return true;
  }
  if (Array.isArray(left) && Array.isArray(right)) {
    if (left.length !== right.length) return false;
    for (let i = 0; i < left.length; i += 1) if (left[i] !== right[i]) return false;
    return true;
  }
  return left === right;
}

function itemContainsString(item: PimItemState, needle: string): boolean {
  for (const values of item.fields.values()) {
    for (const entry of values) {
      if (typeof entry.value === "string") {
        if (entry.value.toLowerCase().includes(needle)) return true;
      } else if (Array.isArray(entry.value)) {
        for (const part of entry.value) {
          if (typeof part === "string" && part.toLowerCase().includes(needle)) return true;
        }
      }
    }
  }
  return false;
}

// ---- vCard 串行格式（fromSerialFormat / toSerialFormat） ------------------

interface ParsedVCard {
  fields: Map<number, PimValue[]>;
  categories: Set<string>;
}

function base64Encode(bytes: Uint8Array): string {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  let out = "";
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i]!;
    const b1 = bytes[i + 1];
    const b2 = bytes[i + 2];
    out += alphabet[b0 >> 2];
    out += alphabet[((b0 & 3) << 4) | ((b1 ?? 0) >> 4)];
    out += b1 === undefined ? "=" : alphabet[((b1 & 15) << 2) | ((b2 ?? 0) >> 6)];
    out += b2 === undefined ? "=" : alphabet[b2 & 63];
  }
  return out;
}

function base64Decode(text: string): Uint8Array {
  const cleaned = text.replace(/\s+/g, "");
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
  const bytes: number[] = [];
  let buffer = 0;
  let bits = 0;
  for (const char of cleaned) {
    if (char === "=") break;
    const value = alphabet.indexOf(char);
    if (value < 0) continue;
    buffer = (buffer << 6) | value;
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      bytes.push((buffer >> bits) & 0xff);
    }
  }
  return Uint8Array.from(bytes);
}

function unescapeVCard(text: string): string {
  return text.replace(/\\([\\,;nN])/g, (_match, code: string) =>
    code === "n" || code === "N" ? "\n" : code,
  );
}

function escapeVCard(text: string): string {
  return text
    .replace(/\\/g, "\\\\")
    .replace(/\n/g, "\\n")
    .replace(/,/g, "\\,")
    .replace(/;/g, "\\;");
}

function parseVCardDate(text: string): number | undefined {
  const value = text.trim();
  if (/^\d{8}$/.test(value)) {
    const year = Number(value.slice(0, 4));
    const month = Number(value.slice(4, 6));
    const day = Number(value.slice(6, 8));
    return Date.UTC(year, month - 1, day);
  }
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function formatVCardDate(ms: number, compact: boolean): string {
  if (!Number.isFinite(ms)) return "";
  const date = new Date(ms);
  const iso = date.toISOString();
  if (compact) return iso.slice(0, 10).replace(/-/g, "");
  return iso.replace(/[-:]/g, "").replace(/\.\d{3}Z$/, "Z");
}

function vCardAttributes(params: Map<string, string>): number {
  let attributes = 0;
  const type = params.get("TYPE");
  if (!type) return attributes;
  for (const token of type.toUpperCase().split(",")) {
    switch (token.trim()) {
      case "WORK":
        attributes |= CONTACT_CONSTANTS.ATTR_WORK!;
        break;
      case "HOME":
        attributes |= CONTACT_CONSTANTS.ATTR_HOME!;
        break;
      case "CELL":
      case "MOBILE":
        attributes |= CONTACT_CONSTANTS.ATTR_MOBILE!;
        break;
      case "FAX":
        attributes |= CONTACT_CONSTANTS.ATTR_FAX!;
        break;
      case "PAGER":
        attributes |= CONTACT_CONSTANTS.ATTR_PAGER!;
        break;
      case "AUTO":
        attributes |= CONTACT_CONSTANTS.ATTR_AUTO!;
        break;
      case "PREF":
      case "PREFERRED":
        attributes |= CONTACT_CONSTANTS.ATTR_PREFERRED!;
        break;
      case "MSG":
      case "SMS":
        attributes |= CONTACT_CONSTANTS.ATTR_SMS!;
        break;
      case "VOICE":
      case "INTERNET":
      case "POSTAL":
      case "PARCEL":
      case "DOM":
      case "INTL":
        break;
      default:
        attributes |= CONTACT_CONSTANTS.ATTR_OTHER!;
        break;
    }
  }
  return attributes & ATTR_MASK;
}

function vCardTypeParam(attributes: number): string {
  const tokens: string[] = [];
  if (attributes & CONTACT_CONSTANTS.ATTR_WORK!) tokens.push("WORK");
  if (attributes & CONTACT_CONSTANTS.ATTR_HOME!) tokens.push("HOME");
  if (attributes & CONTACT_CONSTANTS.ATTR_MOBILE!) tokens.push("CELL");
  if (attributes & CONTACT_CONSTANTS.ATTR_FAX!) tokens.push("FAX");
  if (attributes & CONTACT_CONSTANTS.ATTR_PAGER!) tokens.push("PAGER");
  if (attributes & CONTACT_CONSTANTS.ATTR_AUTO!) tokens.push("AUTO");
  if (attributes & CONTACT_CONSTANTS.ATTR_PREFERRED!) tokens.push("PREF");
  if (attributes & CONTACT_CONSTANTS.ATTR_SMS!) tokens.push("SMS");
  return tokens.length > 0 ? `;TYPE=${tokens.join(",")}` : "";
}

function splitVCardLine(line: string): { name: string; value: string; params: Map<string, string> } {
  const colon = line.indexOf(":");
  if (colon < 0) return { name: "", value: "", params: new Map() };
  const head = line.slice(0, colon);
  const value = line.slice(colon + 1);
  const parts = head.split(";");
  const name = (parts[0] ?? "").trim().toUpperCase();
  const params = new Map<string, string>();
  for (const part of parts.slice(1)) {
    const eq = part.indexOf("=");
    if (eq < 0) params.set(part.trim().toUpperCase(), "");
    else params.set(part.slice(0, eq).trim().toUpperCase(), part.slice(eq + 1).trim());
  }
  return { name, value, params };
}

function parseVCardText(text: string): ParsedVCard[] {
  const unfolded: string[] = [];
  for (const raw of text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n")) {
    if ((raw.startsWith(" ") || raw.startsWith("\t")) && unfolded.length > 0) {
      unfolded[unfolded.length - 1] += raw.slice(1);
    } else {
      unfolded.push(raw);
    }
  }
  const results: ParsedVCard[] = [];
  let current: ParsedVCard | null = null;
  const add = (field: number, value: PimScalar, attributes = ATTR_NONE): void => {
    if (!current) return;
    let values = current.fields.get(field);
    if (!values) {
      values = [];
      current.fields.set(field, values);
    }
    values.push({ value, attributes: normalizeAttributes(attributes) });
  };
  for (const line of unfolded) {
    if (!line.trim()) continue;
    const { name, value, params } = splitVCardLine(line);
    if (!name) continue;
    if (name === "BEGIN" && value.trim().toUpperCase() === "VCARD") {
      current = { fields: new Map(), categories: new Set() };
      continue;
    }
    if (!current) continue;
    if (name === "END" && value.trim().toUpperCase() === "VCARD") {
      results.push(current);
      current = null;
      continue;
    }
    const attributes = vCardAttributes(params);
    switch (name) {
      case "N":
      case "ADR": {
        const parts = value.split(";");
        const size = name === "N" ? 5 : 7;
        const array: Array<string | null> = Array.from({ length: size }, (_, index) =>
          index < parts.length ? unescapeVCard(parts[index]!) : null,
        );
        add(name === "N" ? CONTACT_CONSTANTS.NAME! : CONTACT_CONSTANTS.ADDR!, array, attributes);
        break;
      }
      case "FN":
        add(CONTACT_CONSTANTS.FORMATTED_NAME!, unescapeVCard(value), attributes);
        break;
      case "TEL":
        add(CONTACT_CONSTANTS.TEL!, unescapeVCard(value), attributes);
        break;
      case "EMAIL":
        add(CONTACT_CONSTANTS.EMAIL!, unescapeVCard(value), attributes);
        break;
      case "NOTE":
        add(CONTACT_CONSTANTS.NOTE!, unescapeVCard(value), attributes);
        break;
      case "ORG":
        add(CONTACT_CONSTANTS.ORG!, unescapeVCard(value), attributes);
        break;
      case "TITLE":
        add(CONTACT_CONSTANTS.TITLE!, unescapeVCard(value), attributes);
        break;
      case "URL":
        add(CONTACT_CONSTANTS.URL!, unescapeVCard(value), attributes);
        break;
      case "NICKNAME":
        add(CONTACT_CONSTANTS.NICKNAME!, unescapeVCard(value), attributes);
        break;
      case "UID":
        add(CONTACT_CONSTANTS.UID!, unescapeVCard(value), attributes);
        break;
      case "PHOTO_URL":
        add(CONTACT_CONSTANTS.PHOTO_URL!, unescapeVCard(value), attributes);
        break;
      case "PUBLIC_KEY_STRING":
        add(CONTACT_CONSTANTS.PUBLIC_KEY_STRING!, unescapeVCard(value), attributes);
        break;
      case "BDAY": {
        const parsed = parseVCardDate(value);
        if (parsed !== undefined) add(CONTACT_CONSTANTS.BIRTHDAY!, parsed, attributes);
        break;
      }
      case "REV": {
        const parsed = parseVCardDate(value);
        if (parsed !== undefined) add(CONTACT_CONSTANTS.REVISION!, parsed, attributes);
        break;
      }
      case "PHOTO":
      case "PUBLIC_KEY": {
        const field =
          name === "PHOTO" ? CONTACT_CONSTANTS.PHOTO! : CONTACT_CONSTANTS.PUBLIC_KEY!;
        const encoding = (params.get("ENCODING") ?? "").toUpperCase();
        const trimmed = value.trim();
        if (encoding.includes("BASE64") || /^[A-Za-z0-9+/=\s]+$/.test(trimmed)) {
          add(field, base64Decode(trimmed), attributes);
        }
        break;
      }
      case "CLASS":
        if (/^-?\d+$/.test(value.trim())) {
          add(CONTACT_CONSTANTS.CLASS!, Number(value.trim()) | 0, attributes);
        }
        break;
      case "CATEGORIES":
        for (const category of splitVCardCategories(value)) current.categories.add(category);
        break;
      default:
        break;
    }
  }
  return results;
}

function splitVCardCategories(value: string): string[] {
  const result: string[] = [];
  let current = "";
  for (let i = 0; i < value.length; i += 1) {
    const char = value[i]!;
    if (char === "\\" && i + 1 < value.length) {
      current += char + value[i + 1]!;
      i += 1;
    } else if (char === ",") {
      result.push(unescapeVCard(current).trim());
      current = "";
    } else {
      current += char;
    }
  }
  if (current.length > 0) result.push(unescapeVCard(current).trim());
  return result.filter((item) => item.length > 0);
}

function formatVCardText(item: PimItemState): string {
  const lines = ["BEGIN:VCARD", "VERSION:3.0"];
  const simpleNames: ReadonlyArray<readonly [number, string]> = [
    [CONTACT_CONSTANTS.FORMATTED_NAME!, "FN"],
    [CONTACT_CONSTANTS.TEL!, "TEL"],
    [CONTACT_CONSTANTS.EMAIL!, "EMAIL"],
    [CONTACT_CONSTANTS.NOTE!, "NOTE"],
    [CONTACT_CONSTANTS.ORG!, "ORG"],
    [CONTACT_CONSTANTS.TITLE!, "TITLE"],
    [CONTACT_CONSTANTS.URL!, "URL"],
    [CONTACT_CONSTANTS.NICKNAME!, "NICKNAME"],
    [CONTACT_CONSTANTS.UID!, "UID"],
    [CONTACT_CONSTANTS.PHOTO_URL!, "PHOTO_URL"],
    [CONTACT_CONSTANTS.PUBLIC_KEY_STRING!, "PUBLIC_KEY_STRING"],
  ];
  for (const [field, name] of simpleNames) {
    for (const entry of item.fields.get(field) ?? []) {
      if (typeof entry.value !== "string") continue;
      lines.push(`${name}${vCardTypeParam(entry.attributes)}:${escapeVCard(entry.value)}`);
    }
  }
  for (const entry of item.fields.get(CONTACT_CONSTANTS.NAME!) ?? []) {
    const value = entry.value;
    if (!Array.isArray(value)) continue;
    const parts = Array.from({ length: 5 }, (_, index) =>
      escapeVCard(value[index] ?? ""),
    );
    lines.push(`N${vCardTypeParam(entry.attributes)}:${parts.join(";")}`);
  }
  for (const entry of item.fields.get(CONTACT_CONSTANTS.ADDR!) ?? []) {
    const value = entry.value;
    if (!Array.isArray(value)) continue;
    const parts = Array.from({ length: 7 }, (_, index) =>
      escapeVCard(value[index] ?? ""),
    );
    lines.push(`ADR${vCardTypeParam(entry.attributes)}:${parts.join(";")}`);
  }
  for (const entry of item.fields.get(CONTACT_CONSTANTS.BIRTHDAY!) ?? []) {
    if (typeof entry.value !== "number") continue;
    lines.push(`BDAY:${formatVCardDate(entry.value, true)}`);
  }
  for (const entry of item.fields.get(CONTACT_CONSTANTS.REVISION!) ?? []) {
    if (typeof entry.value !== "number") continue;
    lines.push(`REV:${formatVCardDate(entry.value, false)}`);
  }
  for (const [field, name] of [
    [CONTACT_CONSTANTS.PHOTO!, "PHOTO"],
    [CONTACT_CONSTANTS.PUBLIC_KEY!, "PUBLIC_KEY"],
  ] as const) {
    for (const entry of item.fields.get(field) ?? []) {
      if (!(entry.value instanceof Uint8Array)) continue;
      lines.push(`${name};ENCODING=BASE64:${base64Encode(entry.value)}`);
    }
  }
  for (const entry of item.fields.get(CONTACT_CONSTANTS.CLASS!) ?? []) {
    if (typeof entry.value !== "number") continue;
    lines.push(`CLASS:${entry.value}`);
  }
  if (item.categories.size > 0) {
    lines.push(`CATEGORIES:${[...item.categories].map(escapeVCard).join(",")}`);
  }
  lines.push("END:VCARD");
  return lines.join("\r\n") + "\r\n";
}

// ---- vCalendar 串行格式（Event / Todo） ---------------------------------

interface ParsedVCalendarEntry {
  kind: "VEVENT" | "VTODO";
  fields: Map<number, PimValue[]>;
  categories: Set<string>;
}

function parseVCalendarDate(text: string): number | undefined {
  const value = text.trim();
  let match = /^(\d{4})(\d{2})(\d{2})T(\d{2})(\d{2})(\d{2})Z?$/i.exec(value);
  if (match) {
    return Date.UTC(
      Number(match[1]),
      Number(match[2]) - 1,
      Number(match[3]),
      Number(match[4]),
      Number(match[5]),
      Number(match[6]),
    );
  }
  match = /^(\d{4})(\d{2})(\d{2})$/.exec(value);
  if (match) return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  const parsed = Date.parse(value);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function parseVCalendarClass(text: string): number | undefined {
  const value = text.trim().toUpperCase();
  if (value === "PUBLIC") return EVENT_CONSTANTS.CLASS_PUBLIC!;
  if (value === "PRIVATE") return EVENT_CONSTANTS.CLASS_PRIVATE!;
  if (value === "CONFIDENTIAL") return EVENT_CONSTANTS.CLASS_CONFIDENTIAL!;
  if (/^[+-]?\d+$/.test(value)) return Number(value) | 0;
  return undefined;
}

function formatVCalendarClass(value: number): string {
  if (value === EVENT_CONSTANTS.CLASS_PUBLIC) return "PUBLIC";
  if (value === EVENT_CONSTANTS.CLASS_PRIVATE) return "PRIVATE";
  if (value === EVENT_CONSTANTS.CLASS_CONFIDENTIAL) return "CONFIDENTIAL";
  return String(value);
}

/** 解析 VALARM TRIGGER 的 ISO 持续时间（如 `-PT15M`）为提前分钟数。 */
function parseAlarmMinutes(text: string): number | undefined {
  const value = text.trim().toUpperCase();
  const match = /^([+-])?P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(value);
  if (!match) return undefined;
  const weeks = Number(match[2] ?? 0);
  const days = Number(match[3] ?? 0);
  const hours = Number(match[4] ?? 0);
  const minutes = Number(match[5] ?? 0);
  const seconds = Number(match[6] ?? 0);
  const total = weeks * 7 * 1440 + days * 1440 + hours * 60 + minutes + Math.ceil(seconds / 60);
  return total;
}

function parseVCalendarText(text: string): ParsedVCalendarEntry[] {
  const unfolded: string[] = [];
  for (const raw of text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").split("\n")) {
    if ((raw.startsWith(" ") || raw.startsWith("\t")) && unfolded.length > 0) {
      unfolded[unfolded.length - 1] += raw.slice(1);
    } else {
      unfolded.push(raw);
    }
  }
  const results: ParsedVCalendarEntry[] = [];
  let current: ParsedVCalendarEntry | null = null;
  let inAlarm = false;
  const setField = (field: number, value: PimScalar): void => {
    if (!current) return;
    current.fields.set(field, [{ value, attributes: ATTR_NONE }]);
  };
  for (const line of unfolded) {
    if (!line.trim()) continue;
    const { name, value, params } = splitVCardLine(line);
    if (!name) continue;
    const upperName = name.toUpperCase();
    if (upperName === "BEGIN") {
      const component = value.trim().toUpperCase();
      if (component === "VEVENT" || component === "VTODO") {
        current = { kind: component, fields: new Map(), categories: new Set() };
        inAlarm = false;
      } else if (component === "VALARM" && current) {
        inAlarm = true;
      }
      continue;
    }
    if (upperName === "END") {
      const component = value.trim().toUpperCase();
      if (component === "VALARM") {
        inAlarm = false;
      } else if (current && component === current.kind) {
        results.push(current);
        current = null;
        inAlarm = false;
      }
      continue;
    }
    if (!current) continue;
    if (inAlarm) {
      if (upperName === "TRIGGER") {
        const minutes = parseAlarmMinutes(value);
        if (minutes !== undefined) setField(EVENT_CONSTANTS.ALARM!, minutes);
      }
      continue;
    }
    if (upperName === "CATEGORIES") {
      for (const category of splitVCardCategories(value)) current.categories.add(category);
      continue;
    }
    if (current.kind === "VEVENT") {
      switch (upperName) {
        case "DTSTART": {
          const parsed = parseVCalendarDate(value);
          if (parsed !== undefined) setField(EVENT_CONSTANTS.START!, parsed);
          break;
        }
        case "DTEND": {
          const parsed = parseVCalendarDate(value);
          if (parsed !== undefined) setField(EVENT_CONSTANTS.END!, parsed);
          break;
        }
        case "SUMMARY":
          setField(EVENT_CONSTANTS.SUMMARY!, unescapeVCard(value));
          break;
        case "LOCATION":
          setField(EVENT_CONSTANTS.LOCATION!, unescapeVCard(value));
          break;
        case "DESCRIPTION":
          setField(EVENT_CONSTANTS.NOTE!, unescapeVCard(value));
          break;
        case "UID":
          setField(EVENT_CONSTANTS.UID!, unescapeVCard(value));
          break;
        case "LAST-MODIFIED":
        case "REVISION": {
          const parsed = parseVCalendarDate(value);
          if (parsed !== undefined) setField(EVENT_CONSTANTS.REVISION!, parsed);
          break;
        }
        case "CLASS": {
          const parsed = parseVCalendarClass(value);
          if (parsed !== undefined) setField(EVENT_CONSTANTS.CLASS!, parsed);
          break;
        }
        default:
          break;
      }
    } else {
      switch (upperName) {
        case "SUMMARY":
          setField(TODO_CONSTANTS.SUMMARY!, unescapeVCard(value));
          break;
        case "DESCRIPTION":
          setField(TODO_CONSTANTS.BODY!, unescapeVCard(value));
          break;
        case "NOTE":
          setField(TODO_CONSTANTS.NOTE!, unescapeVCard(value));
          break;
        case "DUE": {
          const parsed = parseVCalendarDate(value);
          if (parsed !== undefined) setField(TODO_CONSTANTS.DUE!, parsed);
          break;
        }
        case "PRIORITY": {
          const parsed = Number(value.trim());
          if (Number.isFinite(parsed)) setField(TODO_CONSTANTS.PRIORITY!, parsed | 0);
          break;
        }
        case "STATUS":
          setField(
            TODO_CONSTANTS.COMPLETED!,
            value.trim().toUpperCase() === "COMPLETED" ? 1 : 0,
          );
          break;
        case "COMPLETED": {
          const parsed = parseVCalendarDate(value);
          if (parsed !== undefined) setField(TODO_CONSTANTS.COMPLETED!, 1);
          break;
        }
        case "UID":
          setField(TODO_CONSTANTS.UID!, unescapeVCard(value));
          break;
        case "LAST-MODIFIED":
        case "REVISION": {
          const parsed = parseVCalendarDate(value);
          if (parsed !== undefined) setField(TODO_CONSTANTS.REVISION!, parsed);
          break;
        }
        case "CLASS": {
          const parsed = parseVCalendarClass(value);
          if (parsed !== undefined) setField(TODO_CONSTANTS.CLASS!, parsed);
          break;
        }
        default:
          break;
      }
    }
    void params;
  }
  return results;
}

function formatVCalendarStringField(item: PimItemState, field: number, name: string, lines: string[]): void {
  for (const entry of item.fields.get(field) ?? []) {
    if (typeof entry.value === "string") lines.push(`${name}:${escapeVCard(entry.value)}`);
  }
}

function formatVCalendarDateField(
  item: PimItemState,
  field: number,
  name: string,
  lines: string[],
): void {
  for (const entry of item.fields.get(field) ?? []) {
    if (typeof entry.value === "number") lines.push(`${name}:${formatVCardDate(entry.value, false)}`);
  }
}

function formatVCalendarIntField(
  item: PimItemState,
  field: number,
  name: string,
  lines: string[],
  format: (value: number) => string = String,
): void {
  for (const entry of item.fields.get(field) ?? []) {
    if (typeof entry.value === "number") lines.push(`${name}:${format(entry.value)}`);
  }
}

function formatVCalendarCategories(item: PimItemState, lines: string[]): void {
  if (item.categories.size > 0) {
    lines.push(`CATEGORIES:${[...item.categories].sort().map(escapeVCard).join(",")}`);
  }
}

function formatVCalendarEventText(item: PimItemState): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//J2ME Emulator//PIM 1.0//EN",
    "BEGIN:VEVENT",
  ];
  formatVCalendarStringField(item, EVENT_CONSTANTS.UID!, "UID", lines);
  formatVCalendarDateField(item, EVENT_CONSTANTS.REVISION!, "LAST-MODIFIED", lines);
  formatVCalendarDateField(item, EVENT_CONSTANTS.START!, "DTSTART", lines);
  formatVCalendarDateField(item, EVENT_CONSTANTS.END!, "DTEND", lines);
  formatVCalendarStringField(item, EVENT_CONSTANTS.SUMMARY!, "SUMMARY", lines);
  formatVCalendarStringField(item, EVENT_CONSTANTS.LOCATION!, "LOCATION", lines);
  formatVCalendarStringField(item, EVENT_CONSTANTS.NOTE!, "DESCRIPTION", lines);
  formatVCalendarIntField(item, EVENT_CONSTANTS.CLASS!, "CLASS", lines, formatVCalendarClass);
  formatVCalendarCategories(item, lines);
  for (const entry of item.fields.get(EVENT_CONSTANTS.ALARM!) ?? []) {
    if (typeof entry.value !== "number") continue;
    lines.push(
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      `TRIGGER:-PT${Math.abs(Math.trunc(entry.value))}M`,
      "END:VALARM",
    );
  }
  lines.push("END:VEVENT", "END:VCALENDAR");
  return lines.join("\r\n") + "\r\n";
}

function formatVCalendarTodoText(item: PimItemState): string {
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//J2ME Emulator//PIM 1.0//EN",
    "BEGIN:VTODO",
  ];
  formatVCalendarStringField(item, TODO_CONSTANTS.UID!, "UID", lines);
  formatVCalendarDateField(item, TODO_CONSTANTS.REVISION!, "LAST-MODIFIED", lines);
  formatVCalendarStringField(item, TODO_CONSTANTS.SUMMARY!, "SUMMARY", lines);
  formatVCalendarStringField(item, TODO_CONSTANTS.BODY!, "DESCRIPTION", lines);
  formatVCalendarStringField(item, TODO_CONSTANTS.NOTE!, "NOTE", lines);
  formatVCalendarDateField(item, TODO_CONSTANTS.DUE!, "DUE", lines);
  formatVCalendarIntField(item, TODO_CONSTANTS.PRIORITY!, "PRIORITY", lines);
  for (const entry of item.fields.get(TODO_CONSTANTS.COMPLETED!) ?? []) {
    if (typeof entry.value !== "number") continue;
    lines.push(entry.value !== 0 ? "STATUS:COMPLETED" : "STATUS:NEEDS-ACTION");
  }
  formatVCalendarIntField(item, TODO_CONSTANTS.CLASS!, "CLASS", lines, formatVCalendarClass);
  formatVCalendarCategories(item, lines);
  lines.push("END:VTODO", "END:VCALENDAR");
  return lines.join("\r\n") + "\r\n";
}

function readPimStream(runtime: Runtime, stream: number): Uint8Array {
  let current = stream;
  if (runtime.classNameOf(current) === "java/io/DataInputStream") {
    current = runtime.getField(current, "__in");
  }
  if (current === 0 || runtime.classNameOf(current) !== "java/io/ByteArrayInputStream") {
    return new Uint8Array(0);
  }
  const bytesHandle = runtime.getField(current, "__bytes");
  if (bytesHandle === 0) return new Uint8Array(0);
  const values = runtime.arrayAt(bytesHandle).values;
  const offset = runtime.getField(current, "__offset");
  const count = runtime.getField(current, "__count");
  const position = runtime.getField(current, "__position");
  return Uint8Array.from(values.slice(offset + position, offset + count), (value) => value & 0xff);
}

function writePimStream(runtime: Runtime, stream: number, bytes: Uint8Array): void {
  if (stream === 0) throwJava(runtime, "java/lang/NullPointerException", "OutputStream 为 null");
  const array = byteArray(runtime, bytes);
  runtime.callVirtual(stream, "write", "([BII)V", [array, 0, bytes.length]);
}
