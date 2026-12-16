<script setup lang="ts">
import { onBeforeUnmount, watch } from "vue";
import { AUDIO_STYLES, type AudioStyle } from "../emulator/audio.ts";
import { FONT_RENDER_MODES, type FontRenderMode } from "../emulator/fontRender.ts";
import { FONT_SIZES, type FontSize } from "../emulator/fontSize.ts";
import { SCREEN_SIZES, type ScreenSizeId } from "../emulator/screenSize.ts";
import { RENDER_FILTERS, type RenderFilter } from "../emulator/renderFilter.ts";
import { DEVICE_PROFILES } from "../emulator/deviceProfile.ts";

const props = defineProps<{
  open: boolean;
  audioStyle: AudioStyle;
  renderFilter: RenderFilter;
  fontRenderMode: FontRenderMode;
  fontSize: FontSize;
  screenSize: ScreenSizeId;
  deviceProfile: string;
  showHits: boolean;
}>();
const emit = defineEmits<{
  close: [];
  "update:audioStyle": [value: AudioStyle];
  "update:renderFilter": [value: RenderFilter];
  "update:fontRenderMode": [value: FontRenderMode];
  "update:fontSize": [value: FontSize];
  "update:screenSize": [value: ScreenSizeId];
  "update:deviceProfile": [value: string];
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

function selectAudioStyle(style: AudioStyle): void {
  emit("update:audioStyle", style);
}

function selectRenderFilter(filter: RenderFilter): void {
  emit("update:renderFilter", filter);
}

function selectFontRenderMode(mode: FontRenderMode): void {
  emit("update:fontRenderMode", mode);
}

function selectFontSize(size: FontSize): void {
  emit("update:fontSize", size);
}

function selectScreenSize(size: ScreenSizeId): void {
  emit("update:screenSize", size);
}

function selectDeviceProfile(event: Event): void {
  emit("update:deviceProfile", (event.target as HTMLSelectElement).value);
}

function toggleShowHits(): void {
  emit("update:showHits", !props.showHits);
}
</script>

<template>
  <div v-if="open" class="settings-backdrop" @click="close" />
  <section v-if="open" class="settings" role="dialog" aria-modal="true" aria-label="设置">
    <header class="settings__head">
      <div>
        <strong>设置</strong>
        <p>音效、画面、字体与按键响应显示。</p>
      </div>
      <button type="button" class="settings__close" aria-label="关闭设置" @click="close">✕</button>
    </header>

    <div class="settings__body">
      <section class="settings__section">
        <h3>音效设置</h3>
        <div class="settings__row">
          <span>音频风格</span>
          <div class="settings__group" role="group" aria-label="音频风格">
            <button
              v-for="style in AUDIO_STYLES"
              :key="style.id"
              type="button"
              class="settings__group-button"
              :class="{ 'settings__group-button--active': audioStyle === style.id }"
              :aria-pressed="audioStyle === style.id"
              @click="selectAudioStyle(style.id)"
            >
              {{ style.label }}
            </button>
          </div>
        </div>
      </section>

      <section class="settings__section">
        <h3>画面设置</h3>
        <div class="settings__row">
          <span>设备档案</span>
          <select
            class="settings__select"
            aria-label="设备档案"
            :value="deviceProfile"
            @change="selectDeviceProfile"
          >
            <option
              v-for="profile in DEVICE_PROFILES"
              :key="profile.id"
              :value="profile.id"
            >
              {{ profile.name }}（{{ profile.width }}×{{ profile.height }}）
            </option>
          </select>
        </div>
        <div class="settings__row">
          <span>屏幕滤镜</span>
          <div class="settings__group" role="group" aria-label="屏幕滤镜">
            <button
              v-for="filter in RENDER_FILTERS"
              :key="filter.id"
              type="button"
              class="settings__group-button"
              :class="{ 'settings__group-button--active': renderFilter === filter.id }"
              :aria-pressed="renderFilter === filter.id"
              @click="selectRenderFilter(filter.id)"
            >
              {{ filter.label }}
            </button>
          </div>
        </div>
        <div class="settings__row">
          <span>字体渲染</span>
          <div class="settings__group" role="group" aria-label="字体渲染">
            <button
              v-for="fontMode in FONT_RENDER_MODES"
              :key="fontMode.id"
              type="button"
              class="settings__group-button"
              :class="{ 'settings__group-button--active': fontRenderMode === fontMode.id }"
              :aria-pressed="fontRenderMode === fontMode.id"
              @click="selectFontRenderMode(fontMode.id)"
            >
              {{ fontMode.label }}
            </button>
          </div>
        </div>
        <div class="settings__row">
          <span>屏幕分辨率</span>
          <div class="settings__group" role="group" aria-label="屏幕分辨率">
            <button
              v-for="size in SCREEN_SIZES"
              :key="size.id"
              type="button"
              class="settings__group-button"
              :class="{ 'settings__group-button--active': props.screenSize === size.id }"
              :aria-pressed="props.screenSize === size.id"
              @click="selectScreenSize(size.id)"
            >
              {{ size.label }}
            </button>
          </div>
        </div>
        <div class="settings__row">
          <span>字号</span>
          <div class="settings__group" role="group" aria-label="字号">
            <button
              v-for="fontSize in FONT_SIZES"
              :key="fontSize.id"
              type="button"
              class="settings__group-button"
              :class="{ 'settings__group-button--active': props.fontSize === fontSize.id }"
              :aria-pressed="props.fontSize === fontSize.id"
              @click="selectFontSize(fontSize.id)"
            >
              {{ fontSize.label }}
            </button>
          </div>
        </div>
      </section>

      <section class="settings__section">
        <h3>按键显示</h3>
        <div class="settings__row">
          <span id="show-hits-label">显示按键响应区域</span>
          <button
            type="button"
            class="settings__switch"
            :class="{ 'settings__switch--on': showHits }"
            role="switch"
            :aria-checked="showHits"
            aria-labelledby="show-hits-label"
            @click="toggleShowHits"
          >
            <span class="settings__switch-thumb" aria-hidden="true" />
          </button>
        </div>
        <p class="settings__hint">用半透明高亮核对机身按键的响应范围。</p>
      </section>

    </div>
  </section>
</template>
