/** 设备显示缩放档位（设置面板按钮组与工具栏快捷键共用）。 */
export const ZOOM_LEVELS = [0.5, 1, 1.25, 1.5, 2] as const;

export type ZoomLevel = (typeof ZOOM_LEVELS)[number];
