# ADR-0021：JSR-75 虚拟盘宿主持久化适配器

- 状态：接受
- 日期：2026-12-16
- 关联：沿用 [ADR-0009](./0009-rms-persistence.md) 的「存储交给宿主适配器」模式

## 背景

JSR-75 的 FileConnection 与 MMAPI `file://` 定位器共用 `FileSystem.ts` 的
内存虚拟盘：每个 Runtime 独立一份，刷新页面或重启会话即丢失。真实 MIDlet
常用 FileConnection 保存设置、录制缓存或下载内容，只有内存虚拟盘时无法跨启动保留。

## 决策

1. **PAL 新增纯数据结构**：`PersistedVirtualFile`、`PersistedFileSystem`（`version` /
   `dirs` / `files`，全部可 JSON 序列化）与 `FileStorage` 适配器接口
   （`load(name)` / `save(name, snapshot)` / `remove(name)`）。`pal` 仍然零依赖。
2. **虚拟盘按命名空间持久化**：
   - `FileSystem.attachVirtualFileStorage(runtime, storage, name)` 在启动时加载快照，
     恢复目录与文件（含字节、修改时间、隐藏、只读元数据）；未注入存储时保持纯内存行为；
   - 文件/目录的所有写操作（创建、写入、mkdir、delete、rename、truncate、setHidden、
     setReadOnly / setWritable）完成后立即写回快照，失败由宿主适配器吞掉并退化为内存。
3. **DisplayHost 透传**：`DisplayHost` 增加可选 `fileStorage` 与 `fileStorageName`，
   `installLcdui` 调用 `installIo(runtime, host.fileStorage, host.fileStorageName)`。
   `RuntimeSessionOptions` 也接受 `fileStorage`，缺省命名空间为应用 uid。
4. **浏览器适配器**：`apps/web/src/emulator/fileStorage.ts` 用 localStorage
   `j2me:fs:<name>` 保存整份快照 JSON。直接运行模式使用命名空间 `direct`；
   Symbian OS 模式按应用 uid 命名空间隔离（卸载应用时命名空间互不影响）。

## 后果

### 正面

- FileConnection 写入与元数据在页面刷新/重启后可恢复，且 OS 多任务按应用 uid 隔离；
- Node 宿主或测试可注入任意 `FileStorage`（内存、文件系统等），核心继续 DOM-free；
- 未注入适配器的既有调用方行为不变。

### 负面 / 代价

- 每次写操作序列化整份快照，大文件或高频写会放大 localStorage 占用；
  后续如需要可换 IndexedDB 或按块增量存储，而无需改变接口；
- 应用卸载（未保留数据）时由 `OsHost.uninstall` 同步清理对应的 `j2me:fs:<uid>` 快照；
- PIM、Sensor 等真实硬件能力仍需各自宿主适配。

### 被否决的备选

| 备选 | 否决理由 |
| --- | --- |
| 直接引入 Node `fs` 或浏览器 IndexedDB 到 `FileSystem.ts` | 破坏 DOM-free 与 Node/浏览器共用核心的边界 |
| 持久化到 RMS 的命名空间里 | FileConnection 与 RMS 语义/容量不同，大小限制互相干扰 |
| 每次 write 调用都同步落盘 | 输出流已 flush/close 才写文件，逐次落盘只会放大开销 |
