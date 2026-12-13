/** 各主题机身轮廓：由参考图提取边界后转成 SVG path，不包含位图。 */
export interface ThemeFrame {
  viewBox: string;
  path: string;
  colors: [string, string];
}

export const FRAMES: Record<string, ThemeFrame> = {
  ngage: { viewBox: "0 0 800 450", colors: ["#e9e9e3", "#8f928e"], path: "M 70 78 Q 36 108 42 178 L 52 300 Q 56 362 104 388 L 208 418 Q 400 448 592 418 L 696 388 Q 744 362 748 300 L 758 178 Q 764 108 730 78 L 636 52 Q 400 18 164 52 Z" },
  rgnano: { viewBox: "0 0 300 453", colors: ["#25879a", "#125b6a"], path: "M 56 8 H 244 Q 276 8 282 44 V 409 Q 282 445 244 445 H 56 Q 18 445 18 409 V 44 Q 18 8 56 8 Z" },
  nokia216: { viewBox: "0 0 255 588", colors: ["#413d46", "#201e24"], path: "M 46 6 H 209 Q 240 6 243 40 V 548 Q 243 582 209 582 H 46 Q 12 582 12 548 V 40 Q 12 6 46 6 Z" },
};
