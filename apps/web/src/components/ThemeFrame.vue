<script setup lang="ts">
import { computed } from "vue";
import { FRAMES } from "../layouts/frames.ts";

const props = defineProps<{ theme: string }>();

const frame = computed(() => FRAMES[props.theme]);
</script>

<template>
  <svg
    v-if="frame"
    class="device__frame"
    :viewBox="frame.viewBox"
    preserveAspectRatio="none"
    aria-hidden="true"
  >
    <defs>
      <linearGradient :id="`body-${theme}`" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" :stop-color="frame.colors[0]" />
        <stop offset="1" :stop-color="frame.colors[1]" />
      </linearGradient>
    </defs>
    <path :d="frame.path" :fill="`url(#body-${theme})`" />
  </svg>
</template>
