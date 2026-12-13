<script setup lang="ts">
/**
 * 经典（Nokia 216）的按键层：直接按贴图像素坐标（viewBox 227×520）
 * 用 SVG 绝对定位，按钮形状与机身图片共用同一坐标系。
 */
interface SvgKey {
  id: string;
  label: string;
  code?: number;
  soft?: "left" | "right";
  action?: "pause";
  /** 矩形按钮 */
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  rx?: number;
  /** 方向键三角扇区 */
  path?: string;
  /** 标签中心 */
  cx?: number;
  cy?: number;
}

const keys: SvgKey[] = [
  { id: "call", label: "☎", code: -6, x: 22, y: 303, w: 52, h: 22, rx: 10, cx: 48, cy: 314 },
  { id: "end", label: "✕", code: -7, x: 153, y: 303, w: 54, h: 22, rx: 10, cx: 180, cy: 314 },
  { id: "soft-left", label: "L", soft: "left", x: 22, y: 332, w: 52, h: 26, rx: 11, cx: 48, cy: 345 },
  { id: "soft-right", label: "R", soft: "right", x: 153, y: 332, w: 54, h: 26, rx: 11, cx: 180, cy: 345 },
  { id: "up", label: "▲", code: -1, x: 87, y: 298, w: 54, h: 17, rx: 6, cx: 114, cy: 306 },
  { id: "down", label: "▼", code: -2, x: 87, y: 341, w: 54, h: 17, rx: 6, cx: 114, cy: 349 },
  { id: "left", label: "◀", code: -3, x: 87, y: 315, w: 27, h: 26, rx: 5, cx: 97, cy: 328 },
  { id: "right", label: "▶", code: -4, x: 114, y: 315, w: 27, h: 26, rx: 5, cx: 131, cy: 328 },
  { id: "fire", label: "●", code: -5, x: 105, y: 315, w: 18, h: 18, rx: 5, cx: 114, cy: 324 },
  { id: "num1", label: "1", code: 49, x: 22, y: 358, w: 53, h: 28, rx: 12, cx: 48.5, cy: 372 },
  { id: "num2", label: "2", code: 50, x: 86, y: 358, w: 55, h: 28, rx: 12, cx: 113.5, cy: 372 },
  { id: "num3", label: "3", code: 51, x: 152, y: 358, w: 55, h: 28, rx: 12, cx: 179.5, cy: 372 },
  { id: "num4", label: "4", code: 52, x: 22, y: 396, w: 53, h: 28, rx: 12, cx: 48.5, cy: 410 },
  { id: "num5", label: "5", code: 53, x: 86, y: 396, w: 55, h: 28, rx: 12, cx: 113.5, cy: 410 },
  { id: "num6", label: "6", code: 54, x: 152, y: 396, w: 55, h: 28, rx: 12, cx: 179.5, cy: 410 },
  { id: "num7", label: "7", code: 55, x: 22, y: 433, w: 53, h: 28, rx: 12, cx: 48.5, cy: 447 },
  { id: "num8", label: "8", code: 56, x: 86, y: 433, w: 55, h: 28, rx: 12, cx: 113.5, cy: 447 },
  { id: "num9", label: "9", code: 57, x: 152, y: 433, w: 55, h: 28, rx: 12, cx: 179.5, cy: 447 },
  { id: "star", label: "*", code: 42, x: 22, y: 470, w: 53, h: 27, rx: 12, cx: 48.5, cy: 483 },
  { id: "num0", label: "0", code: 48, x: 86, y: 470, w: 55, h: 27, rx: 12, cx: 113.5, cy: 483 },
  { id: "hash", label: "#", code: 35, x: 152, y: 470, w: 55, h: 27, rx: 12, cx: 179.5, cy: 483 },
];
</script>

<template>
  <svg
    class="device__svg-buttons"
    viewBox="0 0 227 520"
    preserveAspectRatio="none"
    aria-label="经典手机按键"
  >
    <g
      v-for="key in keys"
      :key="key.id"
      class="svg-key"
      role="button"
      tabindex="0"
      :data-key="key.code"
      :data-soft="key.soft"
      :data-action="key.action"
      :aria-label="key.label"
    >
      <path v-if="key.path" :d="key.path" />
      <rect
        v-else
        :x="key.x"
        :y="key.y"
        :width="key.w"
        :height="key.h"
        :rx="key.rx"
      />
      <text
        class="svg-key__label"
        :x="key.cx"
        :y="key.cy"
        text-anchor="middle"
        dominant-baseline="central"
      >
        {{ key.label }}
      </text>
    </g>
  </svg>
</template>
