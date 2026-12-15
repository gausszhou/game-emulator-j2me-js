<script setup lang="ts">
import { onBeforeUnmount, watch } from "vue";
import { AUDIO_STYLES, type AudioStyle } from "../emulator/audio.ts";
import KeymapEditor from "./KeymapEditor.vue";

const props = defineProps<{
  open: boolean;
  audioStyle: AudioStyle;
  showHits: boolean;
}>();
const emit = defineEmits<{
  close: [];
  "update:audioStyle": [value: AudioStyle];
  "update:showHits": [value: boolean];
}>();

watch(
  () => props.open,
  (open) => {
    document.documentElement.classList.toggle("settings-open", open);
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  document.documentElement.classList.remove("settings-open");
});

function close(): void {
  emit("close");
}

function onAudioChange(event: Event): void {
  emit("update:audioStyle", (event.target as HTMLSelectElement).value as AudioStyle);
}

function onShowHitsChange(event: Event): void {
  emit("update:showHits", (event.target as HTMLInputElement).checked);
}
</script>

<template>
  <div v-if="open" class="settings-backdrop" @click="close" />
  <section v-if="open" class="settings" role="dialog" aria-modal="true" aria-label="设置">
    <header class="settings__head">
      <div>
        <strong>设置</strong>
        <p>音效、按键映射与按键响应显示。</p>
      </div>
      <button type="button" class="settings__close" aria-label="关闭设置" @click="close">✕</button>
    </header>

    <div class="settings__body">
      <section class="settings__section">
        <h3>音效设置</h3>
        <label class="settings__row">
          <span>音频风格</span>
          <select class="settings__select" :value="audioStyle" @change="onAudioChange">
            <option v-for="style in AUDIO_STYLES" :key="style.id" :value="style.id">
              {{ style.label }}
            </option>
          </select>
        </label>
      </section>

      <section class="settings__section">
        <h3>按键显示</h3>
        <label class="settings__row">
          <span>显示按键响应区域</span>
          <input type="checkbox" :checked="showHits" @change="onShowHitsChange" />
        </label>
        <p class="settings__hint">用半透明高亮核对机身按键的响应范围。</p>
      </section>

      <section class="settings__section">
        <KeymapEditor />
      </section>
    </div>
  </section>
</template>
