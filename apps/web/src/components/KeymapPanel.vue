<script setup lang="ts">
import { onBeforeUnmount, watch } from "vue";
import { resetKeymap } from "../keymap.ts";
import KeymapEditor from "./KeymapEditor.vue";

const props = defineProps<{ open: boolean }>();
const emit = defineEmits<{ close: [] }>();

watch(
  () => props.open,
  (open) => {
    // 与设置面板共用输入抑制约定：面板打开时不把按键送给游戏/OS。
    document.documentElement.classList.toggle("keymap-open", open);
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  document.documentElement.classList.remove("keymap-open");
});

function close(): void {
  emit("close");
}
</script>

<template>
  <div v-if="open" class="settings-backdrop" @click="close" />
  <section
    v-if="open"
    class="settings keymap-panel"
    role="dialog"
    aria-modal="true"
    aria-label="按键映射"
  >
    <header class="settings__head">
      <div>
        <strong>按键映射</strong>
        <p>给手机按键绑定键盘或手柄按钮；设置会自动保存。</p>
      </div>
      <div class="keymap-panel__actions">
        <button type="button" class="keymap__btn" @click="resetKeymap">重置</button>
        <button type="button" class="settings__close" aria-label="关闭按键映射" @click="close">✕</button>
      </div>
    </header>

    <div class="settings__body">
      <KeymapEditor />
    </div>
  </section>
</template>
