import { createRuntime, Interpreter, type Runtime } from "@gausszhou/j2me-cldc";
import type { PersistedPimStore, PimStorage } from "@gausszhou/j2me-pal";
import { describe, expect, it } from "vitest";
import { DisplayHost, installLcdui } from "../src/index.ts";

const PIM = "javax/microedition/pim/PIM";
const CONTACT = "javax/microedition/pim/Contact";

function memoryPimStorage(): PimStorage & { data: Map<string, PersistedPimStore> } {
  const data = new Map<string, PersistedPimStore>();
  return {
    data,
    load: (name) => {
      const value = data.get(name);
      return value === undefined ? undefined : structuredClone(value);
    },
    save: (name, snapshot) => {
      data.set(name, structuredClone(snapshot));
    },
    remove: (name) => {
      data.delete(name);
    },
  };
}

function setup(storage: PimStorage, namespace: string) {
  const runtime: Runtime = createRuntime();
  const host = new DisplayHost(
    240,
    320,
    undefined,
    undefined,
    undefined,
    undefined,
    undefined,
    storage,
    namespace,
  );
  installLcdui(runtime, host);
  const interpreter = new Interpreter(runtime);
  const pim = interpreter.invokeStatic(PIM, "getInstance", "()Ljavax/microedition/pim/PIM;", [])!;
  const open = (mode = 3) =>
    runtime.callVirtual(pim, "openPIMList", "(II)Ljavax/microedition/pim/PIMList;", [1, mode])!;
  const byteArray = (values: number[]) => {
    const handle = runtime.allocateArray("B", values.length);
    runtime.arrayAt(handle).values.splice(0, values.length, ...values);
    return handle;
  };
  const stringArray = (values: Array<string | null>) => {
    const handle = runtime.allocateArray("Ljava/lang/String;", values.length);
    const target = runtime.arrayAt(handle).values;
    for (let index = 0; index < values.length; index += 1) {
      const value = values[index]!;
      target[index] = value === null ? 0 : runtime.internString(value);
    }
    return handle;
  };
  return { runtime, interpreter, open, byteArray, stringArray };
}

describe("JSR-75 PIM 联系人宿主存储适配器", () => {
  it("同一命名空间跨 Runtime 恢复字段、属性、二进制、日期、类别与类别表", () => {
    const storage = memoryPimStorage();
    {
      const { runtime, open, byteArray, stringArray } = setup(storage, "app-a");
      const list = open();
      runtime.callVirtual(list, "addCategory", "(Ljava/lang/String;)V", [runtime.internString("Friends")]);
      const contact = runtime.callVirtual(list, "createContact", "()Ljavax/microedition/pim/Contact;")!;
      runtime.callVirtual(contact, "addString", "(IILjava/lang/String;)V", [
        115,
        8 | 16,
        runtime.internString("13800138000"),
      ]);
      runtime.callVirtual(contact, "addString", "(IILjava/lang/String;)V", [
        115,
        128,
        runtime.internString("010-1234"),
      ]);
      runtime.callVirtual(contact, "addStringArray", "(II[Ljava/lang/String;)V", [
        106,
        0,
        stringArray(["张", null, "三", null, null]),
      ]);
      runtime.callVirtual(contact, "addDate", "(IIJ)V", [101, 0, 0, 123456789]);
      runtime.callVirtual(contact, "addBinary", "(II[BII)V", [
        110,
        0,
        byteArray([1, 2, 3]),
        0,
        3,
      ]);
      runtime.callVirtual(contact, "addInt", "(III)V", [102, 0, 201]);
      runtime.callVirtual(contact, "addToCategory", "(Ljava/lang/String;)V", [runtime.internString("Friends")]);
      runtime.callVirtual(contact, "commit", "()V");

      // 未提交联系人不应该落到宿主快照里。
      const draft = runtime.callVirtual(list, "createContact", "()Ljavax/microedition/pim/Contact;")!;
      runtime.callVirtual(draft, "setFormattedName", "(Ljava/lang/String;)V", [runtime.internString("草稿")]);
      expect(storage.data.get("app-a")?.items).toHaveLength(1);
      const photoField = storage.data
        .get("app-a")!
        .items[0]!.fields.find((field) => field.field === 110);
      expect(photoField?.values[0]?.value).toEqual([1, 2, 3]);
    }
    expect(storage.data.get("app-a")!.items).toHaveLength(1);

    {
      const { runtime, open } = setup(storage, "app-a");
      const list = open(1);
      expect(runtime.callVirtual(list, "numItems", "()I")).toBe(1);
      expect(runtime.callVirtual(list, "isCategory", "(Ljava/lang/String;)Z", [runtime.internString("Friends")])).toBe(1);
      const items = runtime.callVirtual(list, "items", "()Ljava/util/Enumeration;")!;
      const contact = runtime.callVirtual(items, "nextElement", "()Ljava/lang/Object;")!;
      expect(runtime.classNameOf(contact)).toBe(CONTACT);
      expect(runtime.callVirtual(contact, "countValues", "(I)I", [115])).toBe(2);
      expect(runtime.stringAt(runtime.callVirtual(contact, "getString", "(II)Ljava/lang/String;", [115, 0])!)).toBe(
        "13800138000",
      );
      expect(runtime.callVirtual(contact, "getAttributes", "(II)I", [115, 0])).toBe(8 | 16);
      expect(runtime.callVirtual(contact, "getAttributes", "(II)I", [115, 1])).toBe(128);
      const name = runtime.arrayAt(runtime.callVirtual(contact, "getStringArray", "(II)[Ljava/lang/String;", [106, 0])!).values;
      expect([runtime.stringAt(name[0]!), name[1], runtime.stringAt(name[2]!)]).toEqual(["张", 0, "三"]);
      expect(runtime.callVirtual(contact, "getDate", "(II)J", [101, 0])).toBe(123456789);
      expect(runtime.arrayAt(runtime.callVirtual(contact, "getBinary", "(II)[B", [110, 0])!).values).toEqual([1, 2, 3]);
      expect(runtime.callVirtual(contact, "getInt", "(II)I", [102, 0])).toBe(201);
      expect(runtime.arrayAt(runtime.callVirtual(contact, "getCategories", "()[Ljava/lang/String;")!).values.map((h) => runtime.stringAt(h))).toEqual(["Friends"]);
    }
  });

  it("更新/删除/类别改动即时持久化，命名空间互相隔离", () => {
    const storage = memoryPimStorage();
    {
      const { runtime, open } = setup(storage, "app-a");
      const list = open();
      const contact = runtime.callVirtual(list, "createContact", "()Ljavax/microedition/pim/Contact;")!;
      runtime.callVirtual(contact, "setFormattedName", "(Ljava/lang/String;)V", [runtime.internString("旧名字")]);
      runtime.callVirtual(contact, "commit", "()V");
      runtime.callVirtual(contact, "setFormattedName", "(Ljava/lang/String;)V", [runtime.internString("新名字")]);
      runtime.callVirtual(contact, "commit", "()V");
      runtime.callVirtual(list, "addCategory", "(Ljava/lang/String;)V", [runtime.internString("Work")]);
      runtime.callVirtual(list, "renameCategory", "(Ljava/lang/String;Ljava/lang/String;)V", [
        runtime.internString("Work"),
        runtime.internString("Office"),
      ]);
    }
    expect(storage.data.get("app-a")!.categories).toEqual(["Office"]);
    expect(storage.data.get("app-a")!.items[0]!.fields[0]!.values[0]!.value).toBe("新名字");

    {
      const { runtime, open } = setup(storage, "app-a");
      const list = open();
      expect(runtime.callVirtual(list, "numItems", "()I")).toBe(1);
      const contact = runtime.callVirtual(
        runtime.callVirtual(list, "items", "()Ljava/util/Enumeration;")!,
        "nextElement",
        "()Ljava/lang/Object;",
      )!;
      runtime.callVirtual(list, "removeContact", "(Ljavax/microedition/pim/Contact;)V", [contact]);
      expect(storage.data.get("app-a")!.items).toHaveLength(0);
      expect(runtime.callVirtual(list, "numItems", "()I")).toBe(0);
    }

    {
      const { runtime, open } = setup(storage, "app-b");
      expect(runtime.callVirtual(open(), "numItems", "()I")).toBe(0);
      expect(runtime.callVirtual(open(), "isCategory", "(Ljava/lang/String;)Z", [runtime.internString("Office")])).toBe(0);
    }
  });

  it("存储适配器读写抛错时降级为内存存储，不打断 MIDlet", () => {
    const broken: PimStorage = {
      load: () => {
        throw new Error("boom");
      },
      save: () => {
        throw new Error("quota");
      },
      remove: () => undefined,
    };
    const { runtime, open } = setup(broken, "app-c");
    const list = open();
    const contact = runtime.callVirtual(list, "createContact", "()Ljavax/microedition/pim/Contact;")!;
    runtime.callVirtual(contact, "setFormattedName", "(Ljava/lang/String;)V", [runtime.internString("内存")]);
    expect(() => runtime.callVirtual(contact, "commit", "()V")).not.toThrow();
    expect(runtime.callVirtual(list, "numItems", "()I")).toBe(1);
  });

  it("事件/待办与联系人一起持久化，跨 Runtime 恢复且命名空间隔离", () => {
    const storage = memoryPimStorage();
    const calendar = [
      "BEGIN:VCALENDAR",
      "VERSION:2.0",
      "BEGIN:VEVENT",
      "UID:evt-persist",
      "DTSTART:20261216T090000Z",
      "SUMMARY:Persist event",
      "CATEGORIES:Work",
      "END:VEVENT",
      "BEGIN:VTODO",
      "UID:todo-persist",
      "SUMMARY:Persist todo",
      "DUE:20261217T090000Z",
      "STATUS:COMPLETED",
      "CATEGORIES:Home",
      "END:VTODO",
      "END:VCALENDAR",
      "",
    ].join("\r\n");
    const parseCalendar = (runtime: Runtime, interpreter: Awaited<ReturnType<typeof setup>>["interpreter"], encode: (values: number[]) => number) => {
      const stream = runtime.allocateObject("java/io/ByteArrayInputStream");
      interpreter.invokeVirtual(stream, "<init>", "([B)V", [
        encode([...new TextEncoder().encode(calendar)]),
      ]);
      const pim = interpreter.invokeStatic(PIM, "getInstance", "()Ljavax/microedition/pim/PIM;", [])!;
      return runtime.arrayAt(
        runtime.callVirtual(
          pim,
          "fromSerialFormat",
          "(Ljava/io/InputStream;Ljava/lang/String;)[Ljavax/microedition/pim/PIMItem;",
          [stream, runtime.internString("UTF-8")],
        )!,
      ).values;
    };
    const pimOpen = (runtime: Runtime, interpreter: Awaited<ReturnType<typeof setup>>["interpreter"], type: number, mode = 3) => {
      const pim = interpreter.invokeStatic(PIM, "getInstance", "()Ljavax/microedition/pim/PIM;", [])!;
      return runtime.callVirtual(pim, "openPIMList", "(II)Ljavax/microedition/pim/PIMList;", [type, mode])!;
    };
    {
      const { runtime, interpreter, open, byteArray } = setup(storage, "app-cal");
      const contacts = open();
      const contact = runtime.callVirtual(contacts, "createContact", "()Ljavax/microedition/pim/Contact;")!;
      runtime.callVirtual(contact, "setFormattedName", "(Ljava/lang/String;)V", [runtime.internString("Alice")]);
      runtime.callVirtual(contact, "commit", "()V");
      const [event, todo] = parseCalendar(runtime, interpreter, byteArray);
      const events = pimOpen(runtime, interpreter, 2);
      runtime.callVirtual(events, "addEvent", "(Ljavax/microedition/pim/Event;)V", [event!]);
      const todos = pimOpen(runtime, interpreter, 3);
      runtime.callVirtual(todos, "addTodo", "(Ljavax/microedition/pim/Todo;)V", [todo!]);
    }
    expect(storage.data.get("app-cal")?.items).toHaveLength(1);
    expect(storage.data.get("app-cal")?.events?.items).toHaveLength(1);
    expect(storage.data.get("app-cal")?.todos?.items).toHaveLength(1);
    expect(storage.data.get("app-cal")?.events?.categories).toEqual(["Work"]);
    expect(storage.data.get("app-cal")?.todos?.categories).toEqual(["Home"]);

    {
      const { runtime, interpreter } = setup(storage, "app-cal");
      const events = pimOpen(runtime, interpreter, 2);
      expect(runtime.callVirtual(events, "numItems", "()I")).toBe(1);
      const event = runtime.callVirtual(
        runtime.callVirtual(events, "items", "()Ljava/util/Enumeration;")!,
        "nextElement",
        "()Ljava/lang/Object;",
      )!;
      expect(runtime.classNameOf(event)).toBe("javax/microedition/pim/Event");
      expect(
        runtime.stringAt(runtime.callVirtual(event, "getString", "(II)Ljava/lang/String;", [107, 0])!),
      ).toBe("Persist event");
      expect(runtime.callVirtual(event, "getDate", "(II)J", [106, 0])).toBe(
        Date.UTC(2026, 11, 16, 9),
      );
      expect(runtime.callVirtual(events, "isCategory", "(Ljava/lang/String;)Z", [runtime.internString("Work")])).toBe(1);

      const todos = pimOpen(runtime, interpreter, 3);
      expect(runtime.callVirtual(todos, "numItems", "()I")).toBe(1);
      const todo = runtime.callVirtual(
        runtime.callVirtual(todos, "items", "()Ljava/util/Enumeration;")!,
        "nextElement",
        "()Ljava/lang/Object;",
      )!;
      expect(runtime.classNameOf(todo)).toBe("javax/microedition/pim/Todo");
      expect(
        runtime.stringAt(runtime.callVirtual(todo, "getString", "(II)Ljava/lang/String;", [105, 0])!),
      ).toBe("Persist todo");
      expect(runtime.callVirtual(todo, "getBoolean", "(II)Z", [101, 0])).toBe(1);
      expect(runtime.callVirtual(todo, "getDate", "(II)J", [102, 0])).toBe(
        Date.UTC(2026, 12 - 1, 17, 9),
      );

      const contacts = pimOpen(runtime, interpreter, 1);
      expect(runtime.callVirtual(contacts, "numItems", "()I")).toBe(1);
    }
    {
      const { runtime, interpreter } = setup(storage, "app-cal-other");
      expect(runtime.callVirtual(pimOpen(runtime, interpreter, 2), "numItems", "()I")).toBe(0);
      expect(runtime.callVirtual(pimOpen(runtime, interpreter, 3), "numItems", "()I")).toBe(0);
    }
  });
});
