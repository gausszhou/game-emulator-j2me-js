# ADR-0027：JSR-75 PIM 事件/待办与 vCalendar 扩展

- 状态：接受
- 日期：2026-12-16
- 关联：修订 [ADR-0022](./0022-pim-contact-storage.md) 与 [ADR-0023](./0023-pim-host-persistence.md)

## 背景

ADR-0022 / ADR-0023 只实现了 `CONTACT_LIST` 的字段存储、vCard 串行格式与宿主持久化；
`EVENT_LIST` / `TODO_LIST` 仍按无存储设备抛 `PIMException`，`supportedSerialFormats` 返回空数组。
依赖日历或待办功能的 MIDlet 无法创建、保存或交换事件/待办数据。

## 决策

1. **事件/待办列表提供有值存储**（`packages/midp/src/Pim.ts`）：
   - 按 JSR-75 官方字段常量建模 `Event`（ALARM / CLASS / END / LOCATION / NOTE /
     REVISION / START / SUMMARY / UID）与 `Todo`（PRIORITY / COMPLETED / DUE / BODY /
     NOTE / SUMMARY / UID / REVISION / CLASS），字段元数据查询按当前列表类型返回；
   - `EventList` / `TodoList` 的 `addEvent` / `removeEvent` / `addTodo` / `removeTodo`
     校验项目类型与列表可写性；列表名分别为 `events` / `todos`，三类列表共用
     类别、类别枚举、按文本/类别查询与 `getName` 等 `PIMList` 能力；
   - 事件/待办字段只支持 `ATTR_NONE` 属性，不支持联系人扩展属性。
2. **vCalendar 串行格式**：
   - `supportedSerialFormats(2|3)` 返回 `["VCALENDAR"]`；
   - `fromSerialFormat` 识别 `BEGIN:VCALENDAR`，解析 `VEVENT` / `VTODO`（含折行、
     转义、日期时间、类别与 `VALARM` 的 `TRIGGER` 时长 → ALARM 分钟数），返回关联到
     对应列表的未提交项目；vCard 解析仍保留给联系人；
   - `toSerialFormat` 接受 `VCALENDAR` / `VCS` 别名并输出对应 `VEVENT` / `VTODO`
     组件，列表类型不匹配或未知格式抛 `IllegalArgumentException`。
3. **宿主持久化扩展**（`packages/pal/src/index.ts`）：
   - `PersistedPimStore` 新增可选的 `events` / `todos`（`PersistedPimList`，与联系人列表
     共用字段/值形状）；`version` 保持 1，旧快照缺少两字段时按空列表加载；
   - 任意列表提交、删除或类别变化时写回同一命名空间快照；首次打开任意 PIM 列表时
     恢复联系人、事件与待办三类列表，保持浏览器/Node 占用同一 `PimStorage` 适配器。
4. **边界**：编码统一按 UTF-8 处理；日期统一按 UTC 解析/格式化；完整时区、重复规则、
   提醒动作语义、扩展字段与其他 PIM 串行格式未实现，超出范围的字段忽略或降级。

## 后果

### 正面

- `EventList` / `TodoList` 可完成创建、字段编辑、查询、删除与持久化；
- vCalendar 可解析/输出常见 VEVENT/VTODO 与 VALARM 分钟提醒，便于与联系人 vCard
  共用同一套 PIM 串行接口；
- 旧联系人快照无需迁移即可继续读取，事件/待办快照按命名空间隔离。

### 负面 / 代价

- 快照仍为整份写回，包含三类列表；大数据量时需后续换增量存储；
- 只覆盖常用日历字段与 UTC 时间，复杂时区/循环事件与扩展属性会丢失；
- 仍不支持非 UTF-8 字符编码与其他厂商 PIM 扩展。

### 被否决的备选

| 备选 | 否决理由 |
| --- | --- |
| 保留 EVENT/TODO 抛 `PIMException` | 无法满足依赖日历/待办 MIDlet，与“提供基础可选包能力”目标冲突 |
| 为事件/待办另开一套持久化接口 | 增加宿主接入成本，与联系人快照/适配器语义重复 |
| 只解析不输出 vCalendar | 无法形成往返闭环，也不能被外部工具消费 |
