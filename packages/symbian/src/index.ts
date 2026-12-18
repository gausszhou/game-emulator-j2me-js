/**
 * `@gausszhou/j2me-symbian` 的公共出口。
 *
 * OS 层与 `packages/j2me`、`packages/midp` 一样不依赖 DOM（ADR-0015 / ADR-0028）：
 * 它只产出界面快照与纯几何布局，存储只依赖 `OsStorage` 接口，事件由宿主注入。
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
  sortApps,
  inspectJar,
  compareVersions,
  InstallError,
  type InstallFailure,
  type InstallResult,
  type InstalledPackage,
  type AppSort,
  type PackagePreview,
  type UninstallOptions,
} from "./ams.ts";
export { S60, METRICS } from "./theme.ts";
export {
  Shell,
  type ShellActivateTarget,
  type ShellApp,
  type ShellOptions,
  type ShellView,
} from "./shell.ts";
export { KEY, keyToAction, actionToKey, type OsAction } from "./input.ts";
export { decodeIcon, type DecodedIcon } from "./icon.ts";
export {
  GRID_TOP,
  GRID_BOTTOM,
  LIST_TOP,
  LIST_BOTTOM,
  gridBottom,
  listBottom,
  gridColumns,
  gridCellWidth,
  visibleRows,
  visibleListRows,
  normalizeMenuTop,
  layoutMenu,
  type GridCell,
  type MenuData,
  type MenuGridCellLayout,
  type MenuListItemLayout,
  type MenuLayout,
  type MenuSceneLayout,
} from "./layout/menu.ts";
export {
  OPTION_ITEMS,
  MENU_OPTION_ITEMS,
  STORE_OPTION_ITEMS,
  layoutOptions,
  type OptionsData,
  type OptionsSource,
  type OptionRowLayout,
  type OptionsSceneLayout,
} from "./layout/options.ts";
export {
  layoutInstall,
  type InstallPhase,
  type InstallProgressLayout,
  type InstallSceneLayout,
  type InstallState,
} from "./layout/install.ts";
export {
  layoutTasks,
  type TaskRowLayout,
  type TasksData,
  type TasksSceneLayout,
} from "./layout/tasks.ts";
export {
  layoutSettings,
  type SettingsData,
  type SettingsItem,
  type SettingsRowLayout,
  type SettingsSceneLayout,
} from "./layout/settings.ts";
export {
  layoutStore,
  storeSoftkeyLeft,
  storeStatus,
  type StoreData,
  type StoreItem,
  type StoreRowLayout,
  type StoreSceneLayout,
} from "./layout/store.ts";
export {
  layoutStandby,
  type StandbyData,
  type StandbyLayout,
} from "./layout/standby.ts";
export {
  contentArea,
  layoutHeader,
  layoutSoftkeyBar,
  layoutStatusBar,
  type HeaderLayout,
  type SoftkeyBarLayout,
  type SoftkeyLabels,
  type StatusBarLayout,
  type StatusInfo,
} from "./layout/chrome.ts";
export {
  OS_FONT_SIZES,
  OS_LINE_HEIGHTS,
} from "./layout/typography.ts";
export type {
  OsFontRole,
  Rect,
  TextAlign,
  TextLayout,
  TextOverflow,
  TextVerticalAlign,
} from "./layout/primitives.ts";
export type { AppData, ShellSnapshot, ShellSurface } from "./snapshot.ts";

/* ---- S3：运行时接入 ---- */
export { RuntimeSession, cachedRecordStorage } from "./runtime.ts";
export type { RuntimeSessionOptions, SessionState, SessionStorage } from "./runtime.ts";
