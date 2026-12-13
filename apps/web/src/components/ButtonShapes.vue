<template>
  <!-- 用 SVG clipPath 把按键命中区裁成真实按钮形状，避免矩形热区盖到机身。 -->
  <svg class="button-shapes" aria-hidden="true" focusable="false">
    <defs>
      <clipPath id="btn-circle" clipPathUnits="objectBoundingBox">
        <circle cx="0.5" cy="0.5" r="0.5" />
      </clipPath>

      <clipPath id="btn-ellipse" clipPathUnits="objectBoundingBox">
        <ellipse cx="0.5" cy="0.5" rx="0.5" ry="0.44" />
      </clipPath>

      <clipPath id="btn-key-rect" clipPathUnits="objectBoundingBox">
        <path d="M 0.16 0 H 0.84 Q 1 0 1 0.16 V 0.84 Q 1 1 0.84 1 H 0.16 Q 0 1 0 0.84 V 0.16 Q 0 0 0.16 0 Z" />
      </clipPath>

      <clipPath id="btn-oval" clipPathUnits="objectBoundingBox">
        <ellipse cx="0.5" cy="0.5" rx="0.5" ry="0.5" />
      </clipPath>

      <clipPath id="btn-round-rect" clipPathUnits="objectBoundingBox">
        <path d="M 0.2 0 H 0.8 Q 1 0 1 0.2 V 0.8 Q 1 1 0.8 1 H 0.2 Q 0 1 0 0.8 V 0.2 Q 0 0 0.2 0 Z" />
      </clipPath>

      <clipPath id="btn-bar" clipPathUnits="objectBoundingBox">
        <path d="M 0.18 0 H 0.82 Q 1 0 1 0.5 Q 1 1 0.82 1 H 0.18 Q 0 1 0 0.5 Q 0 0 0.18 0 Z" />
      </clipPath>

      <clipPath id="btn-wedge" clipPathUnits="objectBoundingBox">
        <path d="M 0.08 0 H 0.92 Q 1 0 1 0.22 V 0.72 Q 1 0.92 0.82 0.97 L 0.2 1 Q 0 1 0 0.78 V 0.22 Q 0 0 0.08 0 Z" />
      </clipPath>
    </defs>
  </svg>
</template>
