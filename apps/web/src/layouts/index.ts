/** 主题（机身布局）注册表：新增主题只需在这里登记 id、菜单名与机身文字。 */
export interface ThemeDefinition {
  id: string;
  /** 主题选择器里的短名。 */
  label: string;
  /**
   * 是否出现在主题下拉列表里。
   *
   * 缺省 true。N-Gage 暂时下线（还在打磨 Classic），但定义与样式保留，
   * 恢复时把 listed 去掉即可；`?theme=ngage` 仍可直接打开，便于单独验证。
   */
  listed?: boolean;
  /** 机身上的品牌字样。 */
  brand: string;
}

export const THEMES: readonly ThemeDefinition[] = [
  { id: "nokia216", label: "Classic", brand: "NOKIA" },
  { id: "ngage", label: "N-Gage", brand: "N-GAGE", listed: false },
];

export const DEFAULT_THEME = "nokia216";

/** 下拉列表里可选的主题。 */
export const LISTED_THEMES = THEMES.filter((theme) => theme.listed !== false);

export function findTheme(id: string | null | undefined): ThemeDefinition | undefined {
  return THEMES.find((theme) => theme.id === id);
}
