import { createRuntime, Interpreter, type Runtime } from "@gausszhou/j2me-cldc";
import { describe, expect, it } from "vitest";
import { DisplayHost, installLcdui } from "../src/index.ts";

const PIM = "javax/microedition/pim/PIM";
const EVENT = "javax/microedition/pim/Event";
const TODO = "javax/microedition/pim/Todo";

function setup() {
  const runtime: Runtime = createRuntime();
  installLcdui(runtime, new DisplayHost(240, 320));
  const interpreter = new Interpreter(runtime);
  const pim = interpreter.invokeStatic(PIM, "getInstance", "()Ljavax/microedition/pim/PIM;", [])!;
  const open = (type: number, mode = 3) =>
    runtime.callVirtual(
      pim,
      "openPIMList",
      "(II)Ljavax/microedition/pim/PIMList;",
      [type, mode],
    )!;
  const caught = (run: () => unknown): string => {
    try {
      run();
      return "none";
    } catch (error) {
      const handle = (error as { handle?: number }).handle ?? 0;
      return handle ? runtime.classNameOf(handle) : String(error);
    }
  };
  const bytes = (values: readonly number[]) => {
    const handle = runtime.allocateArray("B", values.length);
    runtime.arrayAt(handle).values.splice(0, values.length, ...values);
    return handle;
  };
  const makeInput = (text: string) => {
    const stream = runtime.allocateObject("java/io/ByteArrayInputStream");
    interpreter.invokeVirtual(stream, "<init>", "([B)V", [
      bytes([...new TextEncoder().encode(text)]),
    ]);
    return stream;
  };
  const parse = (text: string) =>
    runtime.arrayAt(
      runtime.callVirtual(
        pim,
        "fromSerialFormat",
        "(Ljava/io/InputStream;Ljava/lang/String;)[Ljavax/microedition/pim/PIMItem;",
        [makeInput(text), runtime.internString("UTF-8")],
      )!,
    ).values;
  const serialize = (item: number, format: string) => {
    const out = runtime.allocateObject("java/io/ByteArrayOutputStream");
    interpreter.invokeVirtual(out, "<init>", "()V", []);
    runtime.callVirtual(
      pim,
      "toSerialFormat",
      "(Ljavax/microedition/pim/PIMItem;Ljava/io/OutputStream;Ljava/lang/String;Ljava/lang/String;)V",
      [item, out, runtime.internString("UTF-8"), runtime.internString(format)],
    );
    return new TextDecoder().decode(
      Uint8Array.from(
        runtime.arrayAt(runtime.callVirtual(out, "toByteArray", "()[B")!).values,
        (value) => value & 0xff,
      ),
    );
  };
  const text = (handle: number) => runtime.stringAt(handle);
  const categories = (item: number) =>
    runtime
      .arrayAt(runtime.callVirtual(item, "getCategories", "()[Ljava/lang/String;")!)
      .values.map((handle) => text(handle));
  return { runtime, interpreter, pim, open, caught, parse, serialize, text, categories };
}

const EVENT_ICS = [
  "BEGIN:VCALENDAR",
  "VERSION:2.0",
  "BEGIN:VEVENT",
  "UID:evt-1",
  "DTSTART:20261216T090000Z",
  "DTEND:20261216T100000Z",
  "SUMMARY:Meeting\\, Demo",
  "LOCATION:Room 1",
  "DESCRIPTION:Line1\\nLine2",
  "CLASS:PRIVATE",
  "LAST-MODIFIED:20261215T080000Z",
  "CATEGORIES:Work,Team",
  "BEGIN:VALARM",
  "ACTION:DISPLAY",
  "TRIGGER:-PT15M",
  "END:VALARM",
  "END:VEVENT",
  "END:VCALENDAR",
  "",
].join("\r\n");

const TODO_ICS = [
  "BEGIN:VCALENDAR",
  "VERSION:2.0",
  "BEGIN:VTODO",
  "UID:todo-1",
  "SUMMARY:Write report",
  "DESCRIPTION:Body text",
  "NOTE:Extra note",
  "DUE:20261218T170000Z",
  "PRIORITY:1",
  "STATUS:COMPLETED",
  "CLASS:CONFIDENTIAL",
  "LAST-MODIFIED:20261216T010203Z",
  "CATEGORIES:Office",
  "END:VTODO",
  "END:VCALENDAR",
  "",
].join("\r\n");

describe("JSR-75 PIM 事件与待办（vCalendar）", () => {
  it("EventList / TodoList 形状、字段元数据与名称校验", () => {
    const { runtime, pim, open, caught, text } = setup();
    expect(
      runtime
        .arrayAt(runtime.callVirtual(pim, "listPIMLists", "(I)[Ljava/lang/String;", [2])!)
        .values.map((handle) => text(handle)),
    ).toEqual(["events"]);
    expect(
      runtime
        .arrayAt(runtime.callVirtual(pim, "listPIMLists", "(I)[Ljava/lang/String;", [3])!)
        .values.map((handle) => text(handle)),
    ).toEqual(["todos"]);
    expect(
      runtime
        .arrayAt(runtime.callVirtual(pim, "supportedSerialFormats", "(I)[Ljava/lang/String;", [2])!)
        .values.map((handle) => text(handle)),
    ).toEqual(["VCALENDAR"]);
    expect(
      runtime
        .arrayAt(runtime.callVirtual(pim, "supportedSerialFormats", "(I)[Ljava/lang/String;", [3])!)
        .values.map((handle) => text(handle)),
    ).toEqual(["VCALENDAR"]);

    const events = open(2, 3);
    expect(runtime.classNameOf(events)).toBe("javax/microedition/pim/EventList");
    expect(text(runtime.callVirtual(events, "getName", "()Ljava/lang/String;")!)).toBe("events");
    expect(runtime.callVirtual(events, "isSupportedField", "(I)Z", [106])).toBe(1);
    expect(runtime.callVirtual(events, "isSupportedField", "(I)Z", [115])).toBe(0);
    expect(runtime.callVirtual(events, "getFieldDataType", "(I)I", [106])).toBe(2);
    expect(runtime.callVirtual(events, "getFieldDataType", "(I)I", [107])).toBe(4);
    expect(runtime.callVirtual(events, "getFieldDataType", "(I)I", [100])).toBe(3);
    expect(text(runtime.callVirtual(events, "getFieldLabel", "(I)Ljava/lang/String;", [106])!)).toBe("Start");
    expect(runtime.callVirtual(events, "maxValues", "(I)I", [106])).toBe(1);
    expect(runtime.arrayAt(runtime.callVirtual(events, "getSupportedAttributes", "(I)[I", [106])!).values).toEqual([]);
    expect(runtime.callVirtual(events, "isSupportedAttribute", "(II)Z", [106, 0])).toBe(1);
    expect(runtime.callVirtual(events, "isSupportedAttribute", "(II)Z", [106, 128])).toBe(0);

    const todos = open(3, 3);
    expect(runtime.classNameOf(todos)).toBe("javax/microedition/pim/TodoList");
    expect(text(runtime.callVirtual(todos, "getName", "()Ljava/lang/String;")!)).toBe("todos");
    expect(runtime.callVirtual(todos, "isSupportedField", "(I)Z", [101])).toBe(1);
    expect(runtime.callVirtual(todos, "getFieldDataType", "(I)I", [101])).toBe(1);
    expect(runtime.callVirtual(todos, "getFieldDataType", "(I)I", [102])).toBe(2);
    expect(runtime.callVirtual(todos, "getFieldDataType", "(I)I", [100])).toBe(3);
    expect(runtime.callVirtual(todos, "getFieldDataType", "(I)I", [103])).toBe(4);
    expect(runtime.callVirtual(todos, "isSupportedField", "(I)Z", [115])).toBe(0);
    expect(runtime.arrayAt(runtime.callVirtual(todos, "getSupportedFields", "()[I")!).values).toContain(105);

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
    expect(caught(() => open(9, 3))).toBe("java/lang/IllegalArgumentException");
  });

  it("VEVENT 解析、addEvent、列表查询、vCalendar 输出与再次解析往返", () => {
    const { runtime, interpreter, open, parse, serialize, caught, text, categories } = setup();
    const eventList = open(2, 3);
    const parsed = parse(EVENT_ICS);
    expect(parsed).toHaveLength(1);
    const event = parsed[0]!;
    expect(runtime.classNameOf(event)).toBe(EVENT);
    expect(text(runtime.callVirtual(event, "getString", "(II)Ljava/lang/String;", [107, 0])!)).toBe(
      "Meeting, Demo",
    );
    expect(text(runtime.callVirtual(event, "getString", "(II)Ljava/lang/String;", [103, 0])!)).toBe("Room 1");
    expect(text(runtime.callVirtual(event, "getString", "(II)Ljava/lang/String;", [104, 0])!)).toBe(
      "Line1\nLine2",
    );
    expect(text(runtime.callVirtual(event, "getString", "(II)Ljava/lang/String;", [108, 0])!)).toBe("evt-1");
    expect(runtime.callVirtual(event, "getDate", "(II)J", [106, 0])).toBe(Date.UTC(2026, 11, 16, 9));
    expect(runtime.callVirtual(event, "getDate", "(II)J", [102, 0])).toBe(Date.UTC(2026, 11, 16, 10));
    expect(runtime.callVirtual(event, "getDate", "(II)J", [105, 0])).toBe(Date.UTC(2026, 11, 15, 8));
    expect(runtime.callVirtual(event, "getInt", "(II)I", [101, 0])).toBe(201);
    expect(runtime.callVirtual(event, "getInt", "(II)I", [100, 0])).toBe(15);
    expect(categories(event)).toEqual(["Team", "Work"]);
    expect(runtime.callVirtual(event, "isModified", "()Z")).toBe(1);
    expect(runtime.callVirtual(eventList, "numItems", "()I")).toBe(0);
    expect(
      caught(() => runtime.callVirtual(event, "getString", "(II)Ljava/lang/String;", [101, 0])),
    ).toBe("java/lang/IllegalArgumentException");
    expect(
      caught(() => runtime.callVirtual(event, "getString", "(II)Ljava/lang/String;", [115, 0])),
    ).toBe("javax/microedition/pim/UnsupportedFieldException");

    runtime.callVirtual(eventList, "addEvent", "(Ljavax/microedition/pim/Event;)V", [event]);
    expect(runtime.callVirtual(eventList, "numItems", "()I")).toBe(1);
    expect(runtime.callVirtual(event, "isModified", "()Z")).toBe(0);
    expect(runtime.callVirtual(event, "getPIMList", "()Ljavax/microedition/pim/PIMList;")).toBe(eventList);
    expect(
      caught(() => runtime.callVirtual(eventList, "addEvent", "(Ljavax/microedition/pim/Event;)V", [event])),
    ).toBe("javax/microedition/pim/PIMException");

    const byCategory = runtime.callVirtual(
      eventList,
      "itemsByCategory",
      "(Ljava/lang/String;)Ljava/util/Enumeration;",
      [runtime.internString("Work")],
    )!;
    expect(runtime.callVirtual(byCategory, "nextElement", "()Ljava/lang/Object;")).toBe(event);
    const byText = runtime.callVirtual(
      eventList,
      "items",
      "(Ljava/lang/String;)Ljava/util/Enumeration;",
      [runtime.internString("meeting")],
    )!;
    expect(runtime.callVirtual(byText, "nextElement", "()Ljava/lang/Object;")).toBe(event);
    const all = runtime.callVirtual(eventList, "items", "()Ljava/util/Enumeration;")!;
    expect(runtime.callVirtual(all, "nextElement", "()Ljava/lang/Object;")).toBe(event);

    const output = serialize(event, "VCALENDAR");
    expect(output).toContain("BEGIN:VCALENDAR\r\n");
    expect(output).toContain("BEGIN:VEVENT\r\n");
    expect(output).toContain("UID:evt-1\r\n");
    expect(output).toContain("DTSTART:20261216T090000Z\r\n");
    expect(output).toContain("DTEND:20261216T100000Z\r\n");
    expect(output).toContain("LAST-MODIFIED:20261215T080000Z\r\n");
    expect(output).toContain("SUMMARY:Meeting\\, Demo\r\n");
    expect(output).toContain("LOCATION:Room 1\r\n");
    expect(output).toContain("DESCRIPTION:Line1\\nLine2\r\n");
    expect(output).toContain("CLASS:PRIVATE\r\n");
    expect(output).toContain("CATEGORIES:Team,Work\r\n");
    expect(output).toContain("BEGIN:VALARM\r\n");
    expect(output).toContain("TRIGGER:-PT15M\r\n");
    expect(output).toContain("END:VEVENT\r\n");

    const again = parse(output);
    expect(again).toHaveLength(1);
    const copy = again[0]!;
    expect(text(runtime.callVirtual(copy, "getString", "(II)Ljava/lang/String;", [107, 0])!)).toBe(
      "Meeting, Demo",
    );
    expect(runtime.callVirtual(copy, "getDate", "(II)J", [106, 0])).toBe(Date.UTC(2026, 11, 16, 9));
    expect(runtime.callVirtual(copy, "getInt", "(II)I", [100, 0])).toBe(15);
    expect(runtime.callVirtual(copy, "getInt", "(II)I", [101, 0])).toBe(201);
    expect(categories(copy)).toEqual(["Team", "Work"]);
    void interpreter;

    expect(caught(() => serialize(event, "VCARD"))).toBe("java/lang/IllegalArgumentException");
    expect(caught(() => serialize(event, "BOGUS"))).toBe("java/lang/IllegalArgumentException");

    runtime.callVirtual(eventList, "removeEvent", "(Ljavax/microedition/pim/Event;)V", [event]);
    expect(runtime.callVirtual(eventList, "numItems", "()I")).toBe(0);

    open(2, 1);
    expect(
      caught(() =>
        runtime.callVirtual(eventList, "addEvent", "(Ljavax/microedition/pim/Event;)V", [event]),
      ),
    ).toBe("java/lang/SecurityException");
  });

  it("VTODO 解析、addTodo、状态/优先级/截止日期与 vCalendar 输出往返", () => {
    const { runtime, open, parse, serialize, caught, text, categories } = setup();
    const todoList = open(3, 3);
    const parsed = parse(TODO_ICS);
    expect(parsed).toHaveLength(1);
    const todo = parsed[0]!;
    expect(runtime.classNameOf(todo)).toBe(TODO);
    expect(text(runtime.callVirtual(todo, "getString", "(II)Ljava/lang/String;", [105, 0])!)).toBe(
      "Write report",
    );
    expect(text(runtime.callVirtual(todo, "getString", "(II)Ljava/lang/String;", [103, 0])!)).toBe(
      "Body text",
    );
    expect(text(runtime.callVirtual(todo, "getString", "(II)Ljava/lang/String;", [104, 0])!)).toBe(
      "Extra note",
    );
    expect(text(runtime.callVirtual(todo, "getString", "(II)Ljava/lang/String;", [106, 0])!)).toBe("todo-1");
    expect(runtime.callVirtual(todo, "getDate", "(II)J", [102, 0])).toBe(Date.UTC(2026, 11, 18, 17));
    expect(runtime.callVirtual(todo, "getDate", "(II)J", [107, 0])).toBe(Date.UTC(2026, 11, 16, 1, 2, 3));
    expect(runtime.callVirtual(todo, "getInt", "(II)I", [100, 0])).toBe(1);
    expect(runtime.callVirtual(todo, "getBoolean", "(II)Z", [101, 0])).toBe(1);
    expect(runtime.callVirtual(todo, "getInt", "(II)I", [108, 0])).toBe(200);
    expect(categories(todo)).toEqual(["Office"]);
    expect(
      caught(() => runtime.callVirtual(todo, "getString", "(II)Ljava/lang/String;", [100, 0])),
    ).toBe("java/lang/IllegalArgumentException");

    runtime.callVirtual(todoList, "addTodo", "(Ljavax/microedition/pim/Todo;)V", [todo]);
    expect(runtime.callVirtual(todoList, "numItems", "()I")).toBe(1);
    expect(runtime.callVirtual(todo, "getPIMList", "()Ljavax/microedition/pim/PIMList;")).toBe(todoList);
    expect(
      caught(() => runtime.callVirtual(todoList, "addTodo", "(Ljavax/microedition/pim/Todo;)V", [todo])),
    ).toBe("javax/microedition/pim/PIMException");

    const output = serialize(todo, "VCALENDAR");
    expect(output).toContain("BEGIN:VTODO\r\n");
    expect(output).toContain("UID:todo-1\r\n");
    expect(output).toContain("SUMMARY:Write report\r\n");
    expect(output).toContain("DESCRIPTION:Body text\r\n");
    expect(output).toContain("NOTE:Extra note\r\n");
    expect(output).toContain("DUE:20261218T170000Z\r\n");
    expect(output).toContain("PRIORITY:1\r\n");
    expect(output).toContain("STATUS:COMPLETED\r\n");
    expect(output).toContain("CLASS:CONFIDENTIAL\r\n");
    expect(output).toContain("LAST-MODIFIED:20261216T010203Z\r\n");
    expect(output).toContain("CATEGORIES:Office\r\n");
    expect(output).toContain("END:VTODO\r\n");

    const again = parse(output);
    expect(again).toHaveLength(1);
    const copy = again[0]!;
    expect(runtime.classNameOf(copy)).toBe(TODO);
    expect(runtime.callVirtual(copy, "getBoolean", "(II)Z", [101, 0])).toBe(1);
    expect(runtime.callVirtual(copy, "getInt", "(II)I", [100, 0])).toBe(1);
    expect(runtime.callVirtual(copy, "getDate", "(II)J", [102, 0])).toBe(Date.UTC(2026, 11, 18, 17));
    expect(text(runtime.callVirtual(copy, "getString", "(II)Ljava/lang/String;", [104, 0])!)).toBe(
      "Extra note",
    );
    expect(categories(copy)).toEqual(["Office"]);

    const openTodo = parse(TODO_ICS.replace("STATUS:COMPLETED", "STATUS:NEEDS-ACTION"))[0]!;
    expect(runtime.callVirtual(openTodo, "getBoolean", "(II)Z", [101, 0])).toBe(0);
    expect(serialize(openTodo, "VCALENDAR")).toContain("STATUS:NEEDS-ACTION\r\n");

    expect(caught(() => serialize(todo, "VCARD"))).toBe("java/lang/IllegalArgumentException");
    runtime.callVirtual(todoList, "removeTodo", "(Ljavax/microedition/pim/Todo;)V", [todo]);
    expect(runtime.callVirtual(todoList, "numItems", "()I")).toBe(0);
  });
});
