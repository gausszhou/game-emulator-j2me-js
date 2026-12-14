/**
 * S60 观感的配色与度量。
 *
 * 只放常量，不放绘制逻辑：换主题（例如做浅色版）时这里一处改完。
 * 色值是 0xRRGGBB，与 `Graphics.setColor` 的约定一致。
 */
export const S60 = {
  /** 状态栏底色。 */
  statusBg: 0x0b1a26,
  statusText: 0xe8f0f6,
  /** 状态栏里信号与电量的颜色。 */
  statusGlyph: 0xcfe4f5,
  /** 状态栏里未点亮的信号格。 */
  statusBarDim: 0x3c5567,

  /** 标题带（主菜单标题所在）。 */
  headerBg: 0x35618a,
  headerText: 0xffffff,

  /** 内容区渐变：上浅下深，模拟 S60 默认主题的竖直渐变。 */
  contentTop: 0x2a4f73,
  contentBottom: 0x17304a,

  /** 未选中单元格的文字。 */
  cellText: 0xffffff,
  /** 选中单元格：高亮底 + 白色描边。 */
  cellSelectedBg: 0x4e86b8,
  cellSelectedBorder: 0xffffff,
  cellSelectedText: 0xffffff,

  /** 列表行之间的细分隔线。 */
  listSeparator: 0x2d587c,

  /** 软键栏。 */
  softkeyBg: 0x0b1a26,
  softkeyText: 0xffffff,
  softkeySeparator: 0x4a7ba8,

  /** 无内容时的提示文字。 */
  hintText: 0x9fc0da,
} as const;

/** 布局度量。 */
export const METRICS = {
  /** 标题带高度。 */
  header: 20,
  /** 菜单图标在格子里占的方形边长。 */
  icon: 44,
  /** 网格列数。 */
  columns: 3,
  /** 单元格宽（240 / 3）。 */
  cellWidth: 80,
  /** 单元格高：图标 + 间隙 + 文字 + 内边距。 */
  cellHeight: 62,
  /** 网格左右留白。 */
  gridPadding: 0,
  /** 列表单行高度：252px 内容区正好放下 6 行。 */
  listItemHeight: 42,
  /** 列表图标边长。 */
  listIcon: 32,
  /** 列表左右留白。 */
  listPadding: 6,
} as const;
