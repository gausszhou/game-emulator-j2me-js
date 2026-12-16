import { createRuntime, Interpreter, type Runtime } from "@gausszhou/j2me-cldc";
import { describe, expect, it } from "vitest";
import { DisplayHost, installLcdui } from "../src/index.ts";

const PIM = "javax/microedition/pim/PIM";
const PIM_ITEM = "javax/microedition/pim/PIMItem";
const CONTACT = "javax/microedition/pim/Contact";
const CONTACT_LIST = "javax/microedition/pim/ContactList";

function setup() {
  const runtime: Runtime = createRuntime();
  installLcdui(runtime, new DisplayHost(240, 320));
  const interpreter = new Interpreter(runtime);
  const pim = interpreter.invokeStatic(PIM, "getInstance", "()Ljavax/microedition/pim/PIM;", [])!;
  const open = (mode = 3) =>
    runtime.callVirtual(
      pim,
      "openPIMList",
      "(II)Ljavax/microedition/pim/PIMList;",
      [1, mode],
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
  const stringArray = (values: Array<string | null>) => {
    const handle = runtime.allocateArray("Ljava/lang/String;", values.length);
    const target = runtime.arrayAt(handle).values;
    for (let i = 0; i < values.length; i += 1) {
      const value = values[i]!;
      target[i] = value === null ? 0 : runtime.internString(value);
    }
    return handle;
  };
  const bytes = (values: number[]) => {
    const handle = runtime.allocateArray("B", values.length);
    runtime.arrayAt(handle).values.splice(0, values.length, ...values);
    return handle;
  };
  const text = (handle: number) => runtime.stringAt(handle);
  return { runtime, interpreter, pim, open, caught, stringArray, bytes, text };
}

describe("JSR-75 PIM 联系人字段值存储", () => {
  it("常量与字段元数据对齐规范（Contact 字段编号与 PIMItem 数据类型）", () => {
    const { runtime, open } = setup();
    expect(runtime.getStatic(runtime.staticKey(PIM_ITEM, "BINARY", "I"))).toBe(0);
    expect(runtime.getStatic(runtime.staticKey(PIM_ITEM, "DATE", "I"))).toBe(2);
    expect(runtime.getStatic(runtime.staticKey(PIM_ITEM, "INT", "I"))).toBe(3);
    expect(runtime.getStatic(runtime.staticKey(PIM_ITEM, "STRING", "I"))).toBe(4);
    expect(runtime.getStatic(runtime.staticKey(PIM_ITEM, "STRING_ARRAY", "I"))).toBe(5);
    expect(runtime.getStatic(runtime.staticKey(CONTACT, "ADDR", "I"))).toBe(100);
    expect(runtime.getStatic(runtime.staticKey(CONTACT, "NAME", "I"))).toBe(106);
    expect(runtime.getStatic(runtime.staticKey(CONTACT, "TEL", "I"))).toBe(115);
    expect(runtime.getStatic(runtime.staticKey(CONTACT, "ATTR_PREFERRED", "I"))).toBe(128);
    expect(runtime.getStatic(runtime.staticKey(CONTACT_LIST, "CONTACT_ADDED", "I"))).toBe(1);

    const list = open();
    expect(runtime.callVirtual(list, "isSupportedField", "(I)Z", [106])).toBe(1);
    expect(runtime.callVirtual(list, "isSupportedField", "(I)Z", [999])).toBe(0);
    expect(runtime.callVirtual(list, "getFieldDataType", "(I)I", [106])).toBe(5);
    expect(runtime.callVirtual(list, "getFieldDataType", "(I)I", [115])).toBe(4);
    expect(runtime.callVirtual(list, "getFieldDataType", "(I)I", [101])).toBe(2);
    expect(runtime.callVirtual(list, "getFieldDataType", "(I)I", [110])).toBe(0);
    expect(runtime.callVirtual(list, "maxValues", "(I)I", [115])).toBe(5);
    expect(runtime.callVirtual(list, "maxValues", "(I)I", [999])).toBe(0);
    expect(runtime.callVirtual(list, "stringArraySize", "(I)I", [100])).toBe(7);
    expect(runtime.callVirtual(list, "isSupportedArrayElement", "(II)Z", [100, 6])).toBe(1);
    expect(runtime.callVirtual(list, "isSupportedArrayElement", "(II)Z", [100, 7])).toBe(0);
    expect(runtime.callVirtual(list, "isSupportedAttribute", "(II)Z", [115, 128])).toBe(1);
    expect(runtime.callVirtual(list, "isSupportedAttribute", "(II)Z", [999, 1])).toBe(0);
    expect(
      runtime.stringAt(runtime.callVirtual(list, "getFieldLabel", "(I)Ljava/lang/String;", [115])!),
    ).toBe("Telephone");
    expect(
      runtime.stringAt(runtime.callVirtual(list, "getName", "()Ljava/lang/String;")!),
    ).toBe("contacts");
    const fields = runtime.arrayAt(runtime.callVirtual(list, "getSupportedFields", "()[I")!).values;
    expect(fields).toContain(106);
    expect(fields).toContain(115);
  });

  it("PIMItem 字段增删改查、属性、提交与列表查询", () => {
    const { runtime, open, stringArray, bytes, text, caught } = setup();
    const list = open();
    const contact = runtime.callVirtual(list, "createContact", "()Ljavax/microedition/pim/Contact;")!;

    // 字符串与属性
    runtime.callVirtual(contact, "addString", "(IILjava/lang/String;)V", [
      115,
      8 | 16,
      runtime.internString("12345"),
    ]);
    runtime.callVirtual(contact, "addString", "(IILjava/lang/String;)V", [
      115,
      128,
      runtime.internString("67890"),
    ]);
    expect(runtime.callVirtual(contact, "countValues", "(I)I", [115])).toBe(2);
    expect(text(runtime.callVirtual(contact, "getString", "(II)Ljava/lang/String;", [115, 0])!)).toBe(
      "12345",
    );
    expect(runtime.callVirtual(contact, "getAttributes", "(II)I", [115, 0])).toBe(24);
    expect(runtime.callVirtual(contact, "getPreferredIndex", "(I)I", [115])).toBe(1);

    // 字符串数组（NAME）与 ADDR 标签
    runtime.callVirtual(contact, "addStringArray", "(II[Ljava/lang/String;)V", [
      106,
      0,
      stringArray(["张", "三", null]),
    ]);
    const name = runtime.arrayAt(
      runtime.callVirtual(contact, "getStringArray", "(II)[Ljava/lang/String;", [106, 0])!,
    ).values;
    expect(text(name[0]!)).toBe("张");
    expect(text(name[1]!)).toBe("三");
    expect(name[2]).toBe(0);

    // 日期、二进制、整数
    runtime.callVirtual(contact, "addDate", "(IIJ)V", [101, 0, 0, 123456789]);
    expect(runtime.callVirtual(contact, "getDate", "(II)J", [101, 0])).toBe(123456789);
    runtime.callVirtual(contact, "addBinary", "(II[BII)V", [110, 0, bytes([9, 7, 8, 6]), 1, 2]);
    const photo = runtime.arrayAt(runtime.callVirtual(contact, "getBinary", "(II)[B", [110, 0])!).values;
    expect(photo).toEqual([7, 8]);
    runtime.callVirtual(contact, "addInt", "(III)V", [102, 0, 201]);
    expect(runtime.callVirtual(contact, "getInt", "(II)I", [102, 0])).toBe(201);

    // set/remove
    runtime.callVirtual(contact, "setString", "(IIILjava/lang/String;)V", [
      115,
      0,
      8,
      runtime.internString("999"),
    ]);
    expect(text(runtime.callVirtual(contact, "getString", "(II)Ljava/lang/String;", [115, 0])!)).toBe("999");
    expect(runtime.callVirtual(contact, "getAttributes", "(II)I", [115, 0])).toBe(8);
    runtime.callVirtual(contact, "removeValue", "(II)V", [115, 1]);
    expect(runtime.callVirtual(contact, "countValues", "(I)I", [115])).toBe(1);
    expect(runtime.callVirtual(contact, "getPreferredIndex", "(I)I", [115])).toBe(-1);

    expect(runtime.callVirtual(contact, "isModified", "()Z")).toBe(1);
    expect(runtime.callVirtual(list, "numItems", "()I")).toBe(0);
    runtime.callVirtual(contact, "commit", "()V");
    expect(runtime.callVirtual(contact, "isModified", "()Z")).toBe(0);
    expect(runtime.callVirtual(list, "numItems", "()I")).toBe(1);
    expect(runtime.callVirtual(contact, "getPIMList", "()Ljavax/microedition/pim/PIMList;")).toBe(list);
    const fields = runtime.arrayAt(runtime.callVirtual(contact, "getFields", "()[I")!).values;
    expect([...fields].sort((a, b) => a - b)).toEqual([101, 102, 106, 110, 115]);

    // 类别与列表操作
    runtime.callVirtual(list, "addCategory", "(Ljava/lang/String;)V", [runtime.internString("Friends")]);
    expect(runtime.callVirtual(list, "isCategory", "(Ljava/lang/String;)Z", [runtime.internString("Friends")])).toBe(1);
    runtime.callVirtual(contact, "addToCategory", "(Ljava/lang/String;)V", [runtime.internString("Friends")]);
    const categories = runtime.arrayAt(runtime.callVirtual(contact, "getCategories", "()[Ljava/lang/String;")!).values;
    expect(categories.map((handle) => text(handle))).toEqual(["Friends"]);
    runtime.callVirtual(contact, "commit", "()V");

    const enumByCategory = runtime.callVirtual(list, "itemsByCategory", "(Ljava/lang/String;)Ljava/util/Enumeration;", [
      runtime.internString("Friends"),
    ])!;
    expect(runtime.callVirtual(enumByCategory, "hasMoreElements", "()Z")).toBe(1);
    expect(runtime.callVirtual(enumByCategory, "nextElement", "()Ljava/lang/Object;")).toBe(contact);
    expect(runtime.callVirtual(enumByCategory, "hasMoreElements", "()Z")).toBe(0);

    const enumByText = runtime.callVirtual(list, "items", "(Ljava/lang/String;)Ljava/util/Enumeration;", [
      runtime.internString("99"),
    ])!;
    expect(runtime.callVirtual(enumByText, "hasMoreElements", "()Z")).toBe(1);
    expect(runtime.callVirtual(enumByText, "nextElement", "()Ljava/lang/Object;")).toBe(contact);

    const pattern = runtime.callVirtual(list, "createContact", "()Ljavax/microedition/pim/Contact;")!;
    runtime.callVirtual(pattern, "addString", "(IILjava/lang/String;)V", [
      115,
      0,
      runtime.internString("999"),
    ]);
    const enumByMatch = runtime.callVirtual(
      list,
      "items",
      "(Ljavax/microedition/pim/PIMItem;)Ljava/util/Enumeration;",
      [pattern],
    )!;
    expect(runtime.callVirtual(enumByMatch, "nextElement", "()Ljava/lang/Object;")).toBe(contact);

    // importContact 不会立即加入列表，commit 后才计入
    const imported = runtime.callVirtual(list, "importContact", "(Ljavax/microedition/pim/Contact;)Ljavax/microedition/pim/Contact;", [
      contact,
    ])!;
    expect(imported).not.toBe(contact);
    expect(runtime.callVirtual(list, "numItems", "()I")).toBe(1);
    expect(text(runtime.callVirtual(imported, "getString", "(II)Ljava/lang/String;", [115, 0])!)).toBe("999");
    runtime.callVirtual(imported, "commit", "()V");
    expect(runtime.callVirtual(list, "numItems", "()I")).toBe(2);

    runtime.callVirtual(list, "removeContact", "(Ljavax/microedition/pim/Contact;)V", [imported]);
    expect(runtime.callVirtual(list, "numItems", "()I")).toBe(1);

    // 未支持字段、越界、非法类型
    expect(
      caught(() =>
        runtime.callVirtual(pattern, "addString", "(IILjava/lang/String;)V", [
          999,
          0,
          runtime.internString("x"),
        ]),
      ),
    ).toBe("javax/microedition/pim/UnsupportedFieldException");
    expect(
      caught(() => runtime.callVirtual(contact, "getString", "(II)Ljava/lang/String;", [101, 0])),
    ).toBe("java/lang/IllegalArgumentException");
    expect(
      caught(() => runtime.callVirtual(contact, "getString", "(II)Ljava/lang/String;", [115, 5])),
    ).toBe("java/lang/IndexOutOfBoundsException");
    // 只读列表不可写
    open(1);
    expect(
      caught(() => runtime.callVirtual(list, "createContact", "()Ljavax/microedition/pim/Contact;")),
    ).toBe("java/lang/SecurityException");
    expect(
      caught(() => runtime.callVirtual(contact, "addString", "(IILjava/lang/String;)V", [
        115,
        0,
        runtime.internString("x"),
      ])),
    ).toBe("java/lang/SecurityException");
  });

  it("类别重命名/删除、Contact 便捷方法与旧列表测试兼容", () => {
    const { runtime, open, text } = setup();
    const list = open();
    runtime.callVirtual(list, "addCategory", "(Ljava/lang/String;)V", [runtime.internString("Work")]);
    runtime.callVirtual(list, "renameCategory", "(Ljava/lang/String;Ljava/lang/String;)V", [
      runtime.internString("Work"),
      runtime.internString("Office"),
    ]);
    expect(runtime.callVirtual(list, "isCategory", "(Ljava/lang/String;)Z", [runtime.internString("Work")])).toBe(0);
    expect(runtime.callVirtual(list, "isCategory", "(Ljava/lang/String;)Z", [runtime.internString("Office")])).toBe(1);
    const contact = runtime.callVirtual(list, "createContact", "()Ljavax/microedition/pim/Contact;")!;
    runtime.callVirtual(contact, "setFormattedName", "(Ljava/lang/String;)V", [runtime.internString("张三")]);
    expect(text(runtime.callVirtual(contact, "getFormattedName", "()Ljava/lang/String;")!)).toBe("张三");
    runtime.callVirtual(contact, "setRevision", "(Ljava/lang/String;)V", [runtime.internString("42")]);
    expect(text(runtime.callVirtual(contact, "getRevision", "()Ljava/lang/String;")!)).toBe("42");
    runtime.callVirtual(contact, "addToCategory", "(Ljava/lang/String;)V", [runtime.internString("Office")]);
    runtime.callVirtual(contact, "commit", "()V");
    runtime.callVirtual(list, "deleteCategory", "(Ljava/lang/String;Z)V", [
      runtime.internString("Office"),
      1,
    ]);
    expect(runtime.callVirtual(list, "numItems", "()I")).toBe(0);
    expect(runtime.callVirtual(list, "maxCategories", "()I")).toBe(-1);
    expect(runtime.callVirtual(list, "isCategory", "(Ljava/lang/String;)Z", [runtime.internString("Office")])).toBe(0);
  });

  it("vCard 串行格式：fromSerialFormat 解析字段/属性/类别，toSerialFormat 输出可再次往返", () => {
    const { runtime, interpreter, pim, caught, bytes } = setup();
    const formats = runtime.callVirtual(pim, "supportedSerialFormats", "(I)[Ljava/lang/String;", [1])!;
    expect(runtime.arrayAt(formats).values.map((handle) => runtime.stringAt(handle))).toEqual(["VCARD"]);
    expect(
      runtime
        .arrayAt(runtime.callVirtual(pim, "supportedSerialFormats", "(I)[Ljava/lang/String;", [2])!)
        .values.map((handle) => runtime.stringAt(handle)),
    ).toEqual(["VCALENDAR"]);
    expect(runtime.arrayAt(runtime.callVirtual(pim, "listPIMLists", "(I)[Ljava/lang/String;", [1])!).values.map((h) => runtime.stringAt(h))).toEqual(["contacts"]);
    expect(caught(() => runtime.callVirtual(pim, "openPIMList", "(IILjava/lang/String;)Ljavax/microedition/pim/PIMList;", [1, 3, runtime.internString("other")]))).toBe("javax/microedition/pim/PIMException");
    const list = runtime.callVirtual(pim, "openPIMList", "(IILjava/lang/String;)Ljavax/microedition/pim/PIMList;", [1, 3, runtime.internString("contacts")])!;

    const input = [
      "BEGIN:VCARD",
      "VERSION:3.0",
      "N:张;三;;;",
      "FN:张三",
      "TEL;TYPE=CELL,PREF:13800138000",
      "EMAIL;TYPE=WORK:zhang@example.com",
      "BDAY:19900101",
      "PHOTO;ENCODING=BASE64:AQID",
      "NOTE:line1\\nline2",
      "CATEGORIES:Friends,Work",
      "END:VCARD",
      "",
    ].join("\r\n");
    const makeInput = (text: string) => {
      const stream = runtime.allocateObject("java/io/ByteArrayInputStream");
      interpreter.invokeVirtual(stream, "<init>", "([B)V", [bytes([...new TextEncoder().encode(text)])]);
      return stream;
    };
    const items = runtime.callVirtual(
      pim,
      "fromSerialFormat",
      "(Ljava/io/InputStream;Ljava/lang/String;)[Ljavax/microedition/pim/PIMItem;",
      [makeInput(input), runtime.internString("UTF-8")],
    )!;
    const handles = runtime.arrayAt(items).values;
    expect(handles.length).toBe(1);
    const contact = handles[0]!;
    expect(runtime.stringAt(runtime.callVirtual(contact, "getString", "(II)Ljava/lang/String;", [105, 0])!)).toBe("张三");
    const nameParts = runtime.arrayAt(runtime.callVirtual(contact, "getStringArray", "(II)[Ljava/lang/String;", [106, 0])!).values;
    expect(nameParts.slice(0, 2).map((h) => runtime.stringAt(h))).toEqual(["张", "三"]);
    expect(runtime.stringAt(runtime.callVirtual(contact, "getString", "(II)Ljava/lang/String;", [115, 0])!)).toBe("13800138000");
    expect(runtime.callVirtual(contact, "getAttributes", "(II)I", [115, 0])).toBe(16 | 128);
    expect(runtime.callVirtual(contact, "getAttributes", "(II)I", [103, 0])).toBe(512);
    expect(runtime.callVirtual(contact, "getDate", "(II)J", [101, 0])).toBe(Date.UTC(1990, 0, 1));
    expect(runtime.arrayAt(runtime.callVirtual(contact, "getBinary", "(II)[B", [110, 0])!).values).toEqual([1, 2, 3]);
    expect(runtime.stringAt(runtime.callVirtual(contact, "getString", "(II)Ljava/lang/String;", [108, 0])!)).toBe("line1\nline2");
    expect(runtime.arrayAt(runtime.callVirtual(contact, "getCategories", "()[Ljava/lang/String;")!).values.map((h) => runtime.stringAt(h))).toEqual(["Friends", "Work"]);
    runtime.callVirtual(contact, "commit", "()V");
    expect(runtime.callVirtual(list, "numItems", "()I")).toBe(1);

    const out = runtime.allocateObject("java/io/ByteArrayOutputStream");
    interpreter.invokeVirtual(out, "<init>", "()V", []);
    runtime.callVirtual(
      pim,
      "toSerialFormat",
      "(Ljavax/microedition/pim/PIMItem;Ljava/io/OutputStream;Ljava/lang/String;Ljava/lang/String;)V",
      [contact, out, runtime.internString("UTF-8"), runtime.internString("VCARD")],
    );
    const output = new TextDecoder().decode(
      Uint8Array.from(runtime.arrayAt(runtime.callVirtual(out, "toByteArray", "()[B")!).values, (v) => v & 0xff),
    );
    expect(output).toContain("BEGIN:VCARD");
    expect(output).toContain("N:张;三;;;");
    expect(output).toContain("TEL;TYPE=CELL,PREF:13800138000");
    expect(output).toContain("EMAIL;TYPE=WORK:zhang@example.com");
    expect(output).toContain("BDAY:19900101");
    expect(output).toContain("PHOTO;ENCODING=BASE64:AQID");
    expect(output).toContain("CATEGORIES:Friends,Work");
    expect(output).toContain("END:VCARD");

    // 输出可再次解析（round-trip）
    const again = runtime.callVirtual(
      pim,
      "fromSerialFormat",
      "(Ljava/io/InputStream;Ljava/lang/String;)[Ljavax/microedition/pim/PIMItem;",
      [makeInput(output), runtime.internString("UTF-8")],
    )!;
    const againContact = runtime.arrayAt(again).values[0]!;
    expect(runtime.stringAt(runtime.callVirtual(againContact, "getString", "(II)Ljava/lang/String;", [115, 0])!)).toBe("13800138000");
    expect(runtime.arrayAt(runtime.callVirtual(againContact, "getBinary", "(II)[B", [110, 0])!).values).toEqual([1, 2, 3]);

    expect(
      caught(() =>
        runtime.callVirtual(
          pim,
          "toSerialFormat",
          "(Ljavax/microedition/pim/PIMItem;Ljava/io/OutputStream;Ljava/lang/String;Ljava/lang/String;)V",
          [contact, out, runtime.internString("UTF-8"), runtime.internString("VCALENDAR")],
        ),
      ),
    ).toBe("java/lang/IllegalArgumentException");
  });
});
