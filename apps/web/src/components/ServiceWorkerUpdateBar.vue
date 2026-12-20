<script setup lang="ts">
import {
  applyServiceWorkerUpdate,
  dismissServiceWorkerUpdate,
} from "../serviceWorker.ts";

defineProps<{ open: boolean }>();
</script>

<template>
  <Teleport to="body">
    <div v-if="open" class="sw-update" role="status" aria-live="polite">
      <span class="sw-update__text">有新版本，刷新后生效</span>
      <button
        type="button"
        class="sw-update__action"
        @click="applyServiceWorkerUpdate"
      >
        刷新
      </button>
      <button
        type="button"
        class="sw-update__dismiss"
        aria-label="关闭更新提示"
        title="稍后"
        @click="dismissServiceWorkerUpdate"
      >
        ✕
      </button>
    </div>
  </Teleport>
</template>
