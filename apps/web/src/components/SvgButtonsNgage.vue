<script setup lang="ts">
/** N-Gage SVG 按键层：坐标由用户红笔标注归一化到 800×450 机身贴图。 */
interface Key {
  id: string;
  label: string;
  code?: number;
  soft?: "left" | "right";
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  rx?: number;
  cx?: number;
  cy?: number;
  path?: string;
  circle?: { cx: number; cy: number; r: number };
}

const keys: Key[] = [
  { id: "call", label: "☎", code: -6, x: 142, y: 55, w: 101, h: 49, rx: 24, cx: 192, cy: 79 },
  { id: "end", label: "✕", code: -7, x: 557, y: 55, w: 98, h: 36, rx: 18, cx: 606, cy: 73 },
  /* 四段环形分别朝上/右/下/左，环绕中央圆形确认键。 */
  { id: "up", label: "▲", code: -1, path: "M 110.3 112.9 A 59 57 0 0 1 179.7 112.9 L 165.6 133.9 A 35 31 0 0 0 124.4 133.9 Z", cx: 145, cy: 122 },
  { id: "right", label: "▶", code: -4, path: "M 192.7 125.5 A 59 57 0 0 1 192.7 192.5 L 173.3 177.2 A 35 31 0 0 0 173.3 140.8 Z", cx: 181, cy: 159 },
  { id: "down", label: "▼", code: -2, path: "M 179.7 205.1 A 59 57 0 0 1 110.3 205.1 L 124.4 184.1 A 35 31 0 0 0 165.6 184.1 Z", cx: 145, cy: 196 },
  { id: "left", label: "◀", code: -3, path: "M 97.3 192.5 A 59 57 0 0 1 97.3 125.5 L 116.7 140.8 A 35 31 0 0 0 116.7 177.2 Z", cx: 109, cy: 159 },
  { id: "fire", label: "●", code: -5, circle: { cx: 145, cy: 159, r: 20 }, cx: 145, cy: 159 },
  { id: "num1", label: "1", code: 49, x: 568, y: 96, w: 54, h: 44, rx: 20, cx: 595, cy: 116 },
  { id: "num2", label: "2", code: 50, x: 630, y: 96, w: 54, h: 44, rx: 20, cx: 657, cy: 116 },
  { id: "num3", label: "3", code: 51, x: 692, y: 96, w: 54, h: 44, rx: 20, cx: 719, cy: 116 },
  { id: "num4", label: "4", code: 52, x: 571, y: 150, w: 55, h: 44, rx: 20, cx: 598, cy: 173 },
  { id: "num5", label: "5", code: 53, x: 632, y: 150, w: 55, h: 44, rx: 20, cx: 659, cy: 173 },
  { id: "num6", label: "6", code: 54, x: 694, y: 150, w: 55, h: 44, rx: 20, cx: 721, cy: 173 },
  { id: "num7", label: "7", code: 55, x: 573, y: 208, w: 56, h: 44, rx: 20, cx: 601, cy: 236 },
  { id: "num8", label: "8", code: 56, x: 635, y: 208, w: 56, h: 44, rx: 20, cx: 663, cy: 236 },
  { id: "num9", label: "9", code: 57, x: 697, y: 208, w: 56, h: 44, rx: 20, cx: 725, cy: 236 },
  { id: "star", label: "*", code: 42, x: 570, y: 266, w: 55, h: 46, rx: 20, cx: 597, cy: 297 },
  { id: "num0", label: "0", code: 48, x: 630, y: 266, w: 55, h: 46, rx: 20, cx: 657, cy: 297 },
  { id: "hash", label: "#", code: 35, x: 691, y: 266, w: 55, h: 46, rx: 20, cx: 718, cy: 297 },
  /* 左侧三个菜单键与底部 C/铅笔键；都映射到左软键。 */
  { id: "left-menu-1", label: "L", soft: "left", x: 38, y: 245, w: 64, h: 68, rx: 18, cx: 70, cy: 279 },
  { id: "left-menu-2", label: "", soft: "left", x: 102, y: 245, w: 64, h: 68, rx: 18 },
  { id: "left-menu-3", label: "", soft: "left", x: 166, y: 245, w: 64, h: 68, rx: 18 },
  { id: "left-bottom-1", label: "", soft: "left", x: 129, y: 329, w: 59, h: 55, rx: 18 },
  { id: "left-bottom-2", label: "", soft: "left", x: 188, y: 329, w: 60, h: 55, rx: 18 },
  /* 右侧底部两个键；映射到右软键。 */
  { id: "right-bottom-1", label: "R", soft: "right", x: 557, y: 325, w: 55, h: 58, rx: 18, cx: 584, cy: 354 },
  { id: "right-bottom-2", label: "", soft: "right", x: 612, y: 325, w: 57, h: 58, rx: 18 },
];
</script>

<template>
  <svg
    class="device__svg-buttons"
    viewBox="0 0 800 450"
    preserveAspectRatio="none"
    aria-label="N-Gage 按键"
  >
    <g
      v-for="key in keys"
      :key="key.id"
      class="svg-key"
      role="button"
      tabindex="0"
      :data-key="key.code"
      :data-soft="key.soft"
      :aria-label="key.label || '软键'"
    >
      <circle v-if="key.circle" :cx="key.circle.cx" :cy="key.circle.cy" :r="key.circle.r" />
      <path v-else-if="key.path" :d="key.path" />
      <rect
        v-else
        :x="key.x"
        :y="key.y"
        :width="key.w"
        :height="key.h"
        :rx="key.rx"
      />
      <text
        v-if="key.label"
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
