# ADR-0023：JSR-75 PIM 联系人宿主持久化

- 状态：接受（事件/待办快照由 [ADR-0027](./0027-pim-calendar-events-todos.md) 扩展修订）
- 日期：2026-12-16
- 关联：延续 [ADR-0022](./0022-pim-contact-storage.md)，沿用 [ADR-0021](./0021-virtual-file-storage.md) 的宿主快照模式

## 背景

ADR-0022 让 CONTACT_LIST 具备真实内存存储与 vCard 串行格式，但联系人只在单个
`Runtime` 生命周期内存在，刷新页面或重启会话即丢失。

## 决策

1. **PAL 新增纯数据结构与适配器接口**：`PersistedPimValue` / `PersistedPimItem` /
   `PersistedPimStore`（`version` / `categories` / `items`）与 `PimStorage`
   （`load(name)` / `save(name, snapshot)` / `remove(name)`），仍保持 `pal` 零依赖。
2. **MIDP 侧按命名空间挂载**：`attachPimStorage(runtime, storage, name)` 在首次打开
   联系人列表时恢复快照，字段（字符串/字符串数组/数字/日期/布尔/二进制）、属性、
   类别与已提交状态全部还原；未注入存储时保持纯内存行为。
3. **即时写回**：联系人 commit、删除、列表类别新增/删除/重命名/改删（deleteCategory）
   后立即保存整份快照；字段修改仍遵循 JSR-75 语义，commit 前不落盘；宿主存储抛错时
   吞掉并退化为内存，不打断 MIDlet。
4. **宿主接入**：`DisplayHost` / `RuntimeSession` 接受 `pimStorage` 与 `pimStorageName`
   （OS 模式默认按应用 uid 隔离）。浏览器使用 `localStorage` 前缀 `j2me:pim:<name>`
   （直接模式命名空间 `direct`），OS 卸载（未保留数据）时同步清理对应快照。

## 后果

### 正面

- 联系人库可跨刷新/重启恢复，浏览器与 Node 宿主注入同一接口即可复用；
- 快照为 JSON 可序列化结构，便于后续迁移或换 IndexedDB 等后端。

### 负面 / 代价

- 每次提交/类别操作序列化整份联系人快照，大数据量时需换增量存储；
- 仍只持久化 CONTACT_LIST；EVENT_LIST/TODO_LIST 与其他串行格式尚未实现。

### 被否决的备选

| 备选 | 否决理由 |
| --- | --- |
| 在 Pim.ts 直接访问 localStorage/IndexedDB | 破坏核心 DOM-free 与 Node/浏览器共用边界 |
| 与虚拟盘共用同一个命名空间 | 联系人与文件语义/容量不同，卸载与清理策略也不同 |
