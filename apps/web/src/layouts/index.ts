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
  { id: "rg35xx", label: "RG35XX", brand: "RG35XX" },
  { id: "rg34xx", label: "RG34XX", brand: "RG34XX" },
  { id: "rg28xx", label: "RG28XX", brand: "RG28XX" },
  { id: "rgnano", label: "RG Nano", brand: "RG NANO" },
  { id: "nokia216", label: "Nokia 216", brand: "NOKIA" },
  { id: "nokiac101", label: "Nokia C1-01", brand: "NOKIA" },
  { id: "s700", label: "S700", brand: "Sony Ericsson" },
  { id: "classic", label: "经典", brand: "J2ME" },
];

export const DEFAULT_THEME = "ngage";

export function findTheme(id: string | null | undefined): ThemeDefinition | undefined {
  return THEMES.find((theme) => theme.id === id);
}
