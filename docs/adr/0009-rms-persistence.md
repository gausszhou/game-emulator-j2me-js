# ADR-0009：RMS 持久化交给宿主存储适配器

## 状态

已接受（2026-12-12）

## 背景

RMS（RecordStore）是 MIDP 游戏保存进度的唯一标准途径。M1 只有内存版，
刷新页面即丢失；而浏览器与 Node 的可用持久化设施不同（localStorage、
IndexedDB、文件系统）。核心库要保持 DOM-free（ADR-0002）。

## 决策

1. `packages/midp` 定义与平台无关的 `RmsStorage` 接口：
   `load` / `save` / `remove` / `list`，数据是可 JSON 序列化的
   `{ nextId, lastModified, records: [{ id, data: number[] }] }`。
2. `installRms(runtime, storage?)` 在打开 RecordStore 时按名字懒加载，
   每次写操作后立即 `save`；`deleteRecordStore` 调 `remove`。
   未传 storage 时保持纯内存，测试互不影响。
3. `apps/web` 用 `localStorage` 实现适配器，键前缀 `j2me:rms:`；
   Node 侧以后可用文件实现同一接口。
4. 记录字节以数字数组存储，避免 Base64 的平台差异；单条记录仍受
   `getSizeAvailable()` 的 1 MiB 上限约束。

## 后果

- 刷新页面后存档仍在；同一浏览器下多个游戏靠 RecordStore 名字隔离。
- 存储实现可替换，核心库不依赖 `window`。
- 没有导出/导入存档的 UI，后续可在设置里做「清空存档」。
