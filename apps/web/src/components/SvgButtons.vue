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
  /* 原机：上排是左右软键（—），下排左呼叫、右挂断（听筒图标）。 */
  { id: "soft-left", label: "L", soft: "left", x: 19, y: 313, w: 59, h: 25, rx: 10, cx: 48.5, cy: 325.5 },
  { id: "soft-right", label: "R", soft: "right", x: 151, y: 313, w: 60, h: 25, rx: 10, cx: 181, cy: 325.5 },
  { id: "call", label: "☎", code: -6, x: 19, y: 342, w: 59, h: 25, rx: 10, cx: 48.5, cy: 354.5 },
  { id: "end", label: "✕", code: -7, x: 151, y: 342, w: 60, h: 25, rx: 10, cx: 181, cy: 354.5 },
  /* 方向键：四个等腰梯形环绕中央正方形（与参考图的方形导航键一致）。 */
  { id: "up", label: "▲", code: -1, path: "M 93 314 H 135 L 123 330 H 105 Z", cx: 114, cy: 322 },
  { id: "down", label: "▼", code: -2, path: "M 105 349 H 123 L 135 366 H 93 Z", cx: 114, cy: 358 },
  { id: "left", label: "◀", code: -3, path: "M 86 323 L 105 330 V 349 L 86 357 Z", cx: 94, cy: 340 },
  { id: "right", label: "▶", code: -4, path: "M 142 323 L 123 330 V 349 L 142 357 Z", cx: 134, cy: 340 },
  { id: "fire", label: "●", code: -5, x: 105, y: 330, w: 18, h: 19, rx: 4, cx: 114, cy: 339.5 },
  { id: "num1", label: "1", code: 49, x: 18, y: 370, w: 61, h: 25, rx: 10, cx: 48.5, cy: 382.5 },
  { id: "num2", label: "2", code: 50, x: 86, y: 370, w: 56, h: 25, rx: 10, cx: 114, cy: 382.5 },
  { id: "num3", label: "3", code: 51, x: 153, y: 370, w: 56, h: 25, rx: 10, cx: 181, cy: 382.5 },
  { id: "num4", label: "4", code: 52, x: 18, y: 398, w: 61, h: 25, rx: 10, cx: 48.5, cy: 410.5 },
  { id: "num5", label: "5", code: 53, x: 86, y: 398, w: 56, h: 25, rx: 10, cx: 114, cy: 410.5 },
  { id: "num6", label: "6", code: 54, x: 153, y: 398, w: 56, h: 25, rx: 10, cx: 181, cy: 410.5 },
  { id: "num7", label: "7", code: 55, x: 18, y: 426, w: 61, h: 25, rx: 10, cx: 48.5, cy: 438.5 },
  { id: "num8", label: "8", code: 56, x: 86, y: 426, w: 56, h: 25, rx: 10, cx: 114, cy: 438.5 },
  { id: "num9", label: "9", code: 57, x: 153, y: 426, w: 56, h: 25, rx: 10, cx: 181, cy: 438.5 },
  { id: "star", label: "*", code: 42, x: 18, y: 454, w: 61, h: 25, rx: 10, cx: 48.5, cy: 466.5 },
  { id: "num0", label: "0", code: 48, x: 86, y: 454, w: 56, h: 25, rx: 10, cx: 114, cy: 466.5 },
  { id: "hash", label: "#", code: 35, x: 153, y: 454, w: 56, h: 25, rx: 10, cx: 181, cy: 466.5 },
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
