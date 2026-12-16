/**
 * `@gausszhou/j2me-symbian` 的公共出口。
 *
 * OS 层与 `packages/j2me`、`packages/midp` 一样不依赖 DOM（ADR-0015）：
 * 屏幕只写 RGBA surface，存储只依赖 `OsStorage` 接口，事件由宿主注入。
 */
export {
  SCREEN,
  SCREEN_SIZES,
  DEFAULT_SCREEN_SIZE,
  resolveScreenSize,
  screenSizeId,
  screenSizeLabel,
  nextScreenSizeId,
  STATUS_BAR_HEIGHT,
  SOFTKEY_BAR_HEIGHT,
  appArea,
  appId,
  rmsKey,
  installPath,
  DEFAULT_SETTINGS,
  type AppRecord,
  type PackageRecord,
  type RmsEntry,
  type ScreenSize,
  type ScreenSizeId,
  type NamedScreenSize,
  type SettingKey,
} from "./types.ts";

export { sha1, appUid } from "./uid.ts";
export type { OsStorage, LegacyGame, LegacySource } from "./store.ts";
export { MemoryStorage, MemoryLegacySource } from "./memory.ts";
export { migrateLegacy, type MigrationResult } from "./migrate.ts";
export {
  install,
  uninstall,
  listInstalled,
  inspectJar,
  compareVersions,
  InstallError,
  type InstallFailure,
  type InstallResult,
  type InstalledPackage,
  type PackagePreview,
  type UninstallOptions,
} from "./ams.ts";
export { Screen, mix, type PixelSource } from "./screen.ts";
export { S60, METRICS } from "./theme.ts";
export { Shell, type ShellView, type ShellOptions } from "./shell.ts";
export { KEY, keyToAction, actionToKey, type OsAction } from "./input.ts";
export { drawStatusBar, type StatusInfo } from "./ui/statusBar.ts";
export { drawSoftkeyBar } from "./ui/softkeyBar.ts";
export {
  drawGrid,
  visibleRows,
  gridColumns,
  gridCellWidth,
  gridBottom,
  GRID_TOP,
  GRID_BOTTOM,
  type GridCell,
} from "./ui/grid.ts";
export {
  drawList,
  visibleListRows,
  listBottom,
  LIST_TOP,
  LIST_BOTTOM,
  type ListCell,
} from "./ui/list.ts";
export { decodeIcon, drawIcon, type DecodedIcon } from "./ui/icon.ts";
export { renderMenu, type MenuState, type MenuLayout } from "./views/menu.ts";
export { renderOptions, OPTION_ITEMS, type OptionsState } from "./views/options.ts";
export { renderInstall, type InstallState, type InstallPhase } from "./views/install.ts";
export { renderTasks, type TaskListState } from "./views/tasks.ts";
export { renderSettings, type SettingsItem, type SettingsState } from "./views/settings.ts";
export { renderStandby, type StandbyState } from "./views/standby.ts";
export { renderStore, type StoreItem, type StoreState } from "./views/store.ts";

/* ---- S3：运行时接入 ---- */
export { RuntimeSession, cachedRecordStorage } from "./runtime.ts";
export type { RuntimeSessionOptions, SessionState, SessionStorage } from "./runtime.ts";
export type { ShellApp } from "./shell.ts";
