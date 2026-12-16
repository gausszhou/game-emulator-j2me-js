# ADR-0022：JSR-75 PIM 联系人有值存储与 API 对齐

- 状态：接受（事件/待办与 vCalendar 由 [ADR-0027](./0027-pim-calendar-events-todos.md) 扩展修订）
- 日期：2026-12-16
- 关联：延续 [ADR-0021](./0021-virtual-file-storage.md) 的 JSR-75 基础能力

## 背景

`packages/midp/src/Pim.ts` 此前只是类形状与空列表探测：`isSupportedField` 恒 false、
`numItems` 恒 0，且 PIMItem / Contact / PIMList 的部分方法描述符与字段编号不是
JSR-75 官方值（例如 Contact.NAME 被写成 5 而不是 106，PIMItem 数据类型与属性常量也偏移）。
依赖 PIM 保存联系人的 MIDlet 无法真正读写数据。

## 决策

1. **按官方 JSR-75 规范对齐类形状**：
   - Contact 字段编号（ADDR=100、BIRTHDAY=101、CLASS=102、EMAIL=103、FORMATTED_ADDR=104、
     FORMATTED_NAME=105、NAME=106、NICKNAME=107、NOTE=108、ORG=109、PHOTO=110、
     PHOTO_URL=111、PUBLIC_KEY=112、PUBLIC_KEY_STRING=113、REVISION=114、TEL=115、
     TITLE=116、UID=117、URL=118）与 ATTR_*（HOME=8、WORK=512、MOBILE=16、
     PREFERRED=128 等）；
   - PIMItem 数据类型常量（BINARY=0、BOOLEAN=1、DATE=2、INT=3、STRING=4、STRING_ARRAY=5）
     与 `addString(int,int,String)`、`getAttributes(int,int)` 等官方方法描述符；
   - PIMList 增补官方方法：`close`、`deleteCategory`、`getArrayElementLabel`、
     `getAttributeLabel`、`getName`、`getSupportedArrayElements`、`isCategory`、
     `isSupportedArrayElement`、`items(String)`、`itemsByCategory`、`maxValues`、
     `stringArraySize`；保留旧的 `numItems` / `getCategory(int)` 兼容入口。
2. **CONTACT_LIST 提供真实内存存储**（每个 Runtime 一份）：
   - PIMItem 字段支持多值、按类型存取（字符串/字符串数组/整数/布尔/日期/二进制）、
     逐值属性与 `ATTR_PREFERRED` 查询；
   - `createContact` 生成未持久化联系人，`commit` 后才加入列表并通知
     `ContactListListener`；已提交联系人再次 `commit` 发出更新通知；
   - `importContact` 深拷贝源联系人、`removeContact` / `removeItem` 删除并通知；
   - 列表类别支持 add/remove/delete/rename/isCategory 与按类别、文本或匹配联系人枚举；
   - 只读列表写入抛 `SecurityException`；未支持字段抛 `UnsupportedFieldException`；
     字段值数量上限抛 `FieldFullException`；下标越界抛 `IndexOutOfBoundsException`。
3. **未支持的列表保持明确失败**：`EVENT_LIST` / `TODO_LIST` 打开抛 `PIMException`，
   可序列化格式 `supportedSerialFormats` 返回空数组。
4. **VCARD 串行格式**：
   - PIM 方法对齐官方签名：`supportedSerialFormats(int)`、`fromSerialFormat(InputStream,String)`
     返回 `PIMItem[]`、`toSerialFormat(PIMItem,OutputStream,String,String)`、带名称参数的
     `openPIMList(int,int,String)`；
   - CONTACT_LIST 的 `supportedSerialFormats` 返回 `["VCARD"]`；
   - `fromSerialFormat` 解析 vCard（N/ADR/FN/TEL/EMAIL/NOTE/ORG/TITLE/URL/NICKNAME/UID/
     BDAY/REV/PHOTO/PUBLIC_KEY/CLASS/CATEGORIES、TYPE 属性映射与折行展开），
     返回关联到联系人列表但未提交的 `Contact`；
   - `toSerialFormat` 输出标准 VCARD 文本（CRLF、属性 TYPE、BINARY 用 BASE64、日期与类别），
     写入 OutputStream；不支持格式抛 `IllegalArgumentException`。

## 后果

### 正面

- PIM 联系人 MIDlet 能完成新建、字段编辑、保存、按类别/文本搜索与删除的完整流程；
- 官方描述符与常量值对齐后，按 JSR-75 编译的真实 JAR 才能正确链接与调用；
- 数据按 Runtime 隔离，不引入宿主依赖，仍在 Node 与浏览器共用。

### 负面 / 代价

- 联系人存储已由 [ADR-0023](./0023-pim-host-persistence.md) 接入宿主持久化（`PimStorage`）；
  事件/待办列表仍未实现；
- PIM 串行格式只支持 VCARD（联系人）；vCalendar/事件/待办列表仍未实现，编码统一按 UTF-8 处理；
- 类别/属性支持采用宽松的统一属性集合与上限，未按机型数据库差异裁剪。

### 被否决的备选

| 备选 | 否决理由 |
| --- | --- |
| 只补空列表探测 | 无法满足依赖联系人的 MIDlet，且官方描述符不匹配会直接链接失败 |
| 把联系人数据写死进核心源码 | 违反通用实现约束；应按 Runtime 动态存储 |
| 直接在 Pim.ts 访问 localStorage/IndexedDB | 破坏核心 DOM-free 与 Node/浏览器共用边界 |
