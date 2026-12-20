<script setup lang="ts">
import { onBeforeUnmount, watch } from "vue";
import { AUDIO_STYLES, type AudioStyle } from "../emulator/audio.ts";
import { EMULATOR_MODES, type EmulatorMode } from "../emulator/emulatorMode.ts";
import { FONT_RENDER_MODES, type FontRenderMode } from "../emulator/fontRender.ts";
import { FONT_SIZES, type FontSize } from "../emulator/fontSize.ts";
import { GAME_SPEEDS, type GameSpeed } from "../emulator/gameSpeed.ts";
import { LOGIC_FRAME_RATES, type LogicFrameRate } from "../emulator/logicFrameRate.ts";
import { RENDER_FILTERS, type RenderFilter } from "../emulator/renderFilter.ts";
import { RENDERER_MODES, type RendererMode } from "../emulator/rendererMode.ts";
import { DEVICE_PROFILES } from "../emulator/deviceProfile.ts";
import { DEVICE_POSITIONS, type DevicePosition } from "../emulator/devicePosition.ts";
import { ZOOM_LEVELS } from "../emulator/zoom.ts";

const props = defineProps<{
  open: boolean;
  mode: EmulatorMode;
  audioStyle: AudioStyle;
  renderFilter: RenderFilter;
  rendererMode: RendererMode;
  fontRenderMode: FontRenderMode;
  fontSize: FontSize;
  gameSpeed: GameSpeed;
  logicFrameRate: LogicFrameRate;
  zoom: number;
  deviceProfile: string;
  devicePosition: DevicePosition;
  showHits: boolean;
  showFps: boolean;
  showVConsole: boolean;
  showKeypad: boolean;
}>();
const emit = defineEmits<{
  close: [];
  "update:mode": [value: EmulatorMode];
  "update:audioStyle": [value: AudioStyle];
  "update:renderFilter": [value: RenderFilter];
  "update:rendererMode": [value: RendererMode];
  "update:fontRenderMode": [value: FontRenderMode];
  "update:fontSize": [value: FontSize];
  "update:gameSpeed": [value: GameSpeed];
  "update:logicFrameRate": [value: LogicFrameRate];
  "update:zoom": [value: number];
  "update:deviceProfile": [value: string];
  "update:devicePosition": [value: DevicePosition];
  "update:showHits": [value: boolean];
  "update:showFps": [value: boolean];
  "update:showVConsole": [value: boolean];
  "update:showKeypad": [value: boolean];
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

function selectMode(mode: EmulatorMode): void {
  emit("update:mode", mode);
}

function selectAudioStyle(style: AudioStyle): void {
  emit("update:audioStyle", style);
}

function selectRenderFilter(filter: RenderFilter): void {
  emit("update:renderFilter", filter);
}

function selectRendererMode(mode: RendererMode): void {
  emit("update:rendererMode", mode);
}

function selectFontRenderMode(mode: FontRenderMode): void {
  emit("update:fontRenderMode", mode);
}

function selectFontSize(size: FontSize): void {
  emit("update:fontSize", size);
}

function selectGameSpeed(speed: GameSpeed): void {
  emit("update:gameSpeed", speed);
}

function selectLogicFrameRate(rate: LogicFrameRate): void {
  emit("update:logicFrameRate", rate);
}

function selectZoom(level: number): void {
  emit("update:zoom", level);
}

function selectDeviceProfile(event: Event): void {
  emit("update:deviceProfile", (event.target as HTMLSelectElement).value);
}

function selectDevicePosition(position: DevicePosition): void {
  emit("update:devicePosition", position);
}

function toggleShowHits(): void {
  emit("update:showHits", !props.showHits);
}

function toggleShowFps(): void {
  emit("update:showFps", !props.showFps);
}

function toggleShowVConsole(): void {
  emit("update:showVConsole", !props.showVConsole);
}

function toggleShowKeypad(): void {
  emit("update:showKeypad", !props.showKeypad);
}
</script>

<template>
  <div v-if="open" class="settings-backdrop" @click="close" />
  <section v-if="open" class="settings" role="dialog" aria-modal="true" aria-label="设置">
    <header class="settings__head">
      <div>
        <strong>设置</strong>
        <p>运行模式、游戏、音效、画面、字体与按键显示。</p>
      </div>
      <button type="button" class="settings__close" aria-label="关闭设置" @click="close">✕</button>
    </header>

    <div class="settings__body">
      <section class="settings__section">
        <h3>运行模式</h3>
        <div class="settings__row">
          <span>模拟器模式</span>
          <div class="settings__group" role="group" aria-label="运行模式">
            <button
              v-for="mode in EMULATOR_MODES"
              :key="mode.id"
              type="button"
              class="settings__group-button"
              :class="{ 'settings__group-button--active': props.mode === mode.id }"
              :aria-pressed="props.mode === mode.id"
              @click="selectMode(mode.id)"
            >
              {{ mode.label }}
            </button>
          </div>
        </div>
        <p class="settings__hint">OS 模式进入 S60 外壳与待机界面；直接模式全屏运行 JAR。切换后页面会重新加载。</p>
      </section>

      <section class="settings__section">
        <h3>游戏设置</h3>
        <div class="settings__row">
          <span>游戏速度</span>
          <div class="settings__group" role="group" aria-label="游戏速度">
            <button
              v-for="speed in GAME_SPEEDS"
              :key="speed.id"
              type="button"
              class="settings__group-button"
              :class="{ 'settings__group-button--active': props.gameSpeed === speed.id }"
              :aria-pressed="props.gameSpeed === speed.id"
              @click="selectGameSpeed(speed.id)"
            >
              {{ speed.label }}
            </button>
          </div>
        </div>
        <p class="settings__hint">2× 会以两倍速推进游戏逻辑、定时器与等待，实际帧率仍受宿主刷新率限制。</p>
        <div class="settings__row">
          <span>逻辑帧率</span>
          <div class="settings__group" role="group" aria-label="逻辑帧率">
            <button
              v-for="rate in LOGIC_FRAME_RATES"
              :key="rate.id"
              type="button"
              class="settings__group-button"
              :class="{ 'settings__group-button--active': props.logicFrameRate === rate.id }"
              :aria-pressed="props.logicFrameRate === rate.id"
              @click="selectLogicFrameRate(rate.id)"
            >
              {{ rate.label }}
            </button>
          </div>
        </div>
        <p class="settings__hint">逻辑帧率决定每个逻辑帧推进的虚拟时间（10–15 Hz 接近早期 Java 手机）；仅影响按帧计时的游戏节奏，可与倍速叠加。</p>
      </section>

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
          <span>渲染器</span>
          <div class="settings__group" role="group" aria-label="渲染器">
            <button
              v-for="mode in RENDERER_MODES"
              :key="mode.id"
              type="button"
              class="settings__group-button"
              :class="{ 'settings__group-button--active': rendererMode === mode.id }"
              :aria-pressed="rendererMode === mode.id"
              @click="selectRendererMode(mode.id)"
            >
              {{ mode.label }}
            </button>
          </div>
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
          <span>缩放</span>
          <div class="settings__group" role="group" aria-label="缩放">
            <button
              v-for="level in ZOOM_LEVELS"
              :key="level"
              type="button"
              class="settings__group-button"
              :class="{ 'settings__group-button--active': props.zoom === level }"
              :aria-pressed="props.zoom === level"
              @click="selectZoom(level)"
            >
              {{ level }}×
            </button>
          </div>
        </div>
        <div class="settings__row">
          <span>机身位置</span>
          <div class="settings__group" role="group" aria-label="机身位置">
            <button
              v-for="position in DEVICE_POSITIONS"
              :key="position.id"
              type="button"
              class="settings__group-button"
              :class="{ 'settings__group-button--active': devicePosition === position.id }"
              :aria-pressed="devicePosition === position.id"
              @click="selectDevicePosition(position.id)"
            >
              {{ position.label }}
            </button>
          </div>
        </div>
        <p class="settings__hint">控制手机模型在页面中的垂直位置，默认居上；工具栏始终留在顶部。</p>
      </section>

      <section class="settings__section">
        <h3>字体设置</h3>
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
          <span id="show-keypad-label">显示数字键盘</span>
          <button
            type="button"
            class="settings__switch"
            :class="{ 'settings__switch--on': showKeypad }"
            role="switch"
            :aria-checked="showKeypad"
            aria-labelledby="show-keypad-label"
            @click="toggleShowKeypad"
          >
            <span class="settings__switch-thumb" aria-hidden="true" />
          </button>
        </div>
        <p class="settings__hint">关闭后隐藏机身的数字键盘，方向键与功能键仍保留；默认开启。</p>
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

      <section class="settings__section">
        <h3>调试设置</h3>
        <div class="settings__row">
          <span id="show-fps-label">显示 FPS</span>
          <button
            type="button"
            class="settings__switch"
            :class="{ 'settings__switch--on': showFps }"
            role="switch"
            :aria-checked="showFps"
            aria-labelledby="show-fps-label"
            @click="toggleShowFps"
          >
            <span class="settings__switch-thumb" aria-hidden="true" />
          </button>
        </div>
        <p class="settings__hint">在页面左上角显示模拟器的实际绘制帧率（IFPS）。</p>
        <div class="settings__row">
          <span id="show-vconsole-label">vConsole 调试面板</span>
          <button
            type="button"
            class="settings__switch"
            :class="{ 'settings__switch--on': showVConsole }"
            role="switch"
            :aria-checked="showVConsole"
            aria-labelledby="show-vconsole-label"
            @click="toggleShowVConsole"
          >
            <span class="settings__switch-thumb" aria-hidden="true" />
          </button>
        </div>
        <p class="settings__hint">
          在页面内打开 vConsole，查看控制台日志、网络请求与页面元素；默认关闭，仅排查问题时开启。
        </p>
      </section>

    </div>
  </section>
</template>
