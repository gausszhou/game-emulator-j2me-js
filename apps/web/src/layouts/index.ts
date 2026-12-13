/** 主题（机身布局）注册表：新增主题只需在这里登记 id、菜单名与机身文字。 */
export interface ThemeDefinition {
  id: string;
  /** 主题选择器里的短名。 */
  label: string;
  /** 机身上的品牌字样。 */
  brand: string;
}

export const THEMES: readonly ThemeDefinition[] = [
  { id: "ngage", label: "N-Gage", brand: "N-GAGE" },
  { id: "rgnano", label: "RG Nano", brand: "RG NANO" },
  { id: "nokia216", label: "经典", brand: "NOKIA" },
];

export const DEFAULT_THEME = "ngage";

export function findTheme(id: string | null | undefined): ThemeDefinition | undefined {
  return THEMES.find((theme) => theme.id === id);
}
