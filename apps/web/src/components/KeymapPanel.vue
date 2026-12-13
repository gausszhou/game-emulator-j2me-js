<script setup lang="ts">
import { computed, onBeforeUnmount, ref, watch } from "vue";
import {
  ACTIONS,
  keymap,
  resetKeymap,
  type ActionId,
} from "../keymap.ts";

const props = defineProps<{ open: boolean; showHits: boolean }>();
const emit = defineEmits<{ close: []; "update:showHits": [value: boolean] }>();

interface Capture {
  id: ActionId;
  source: "keys" | "buttons";
}

const capture = ref<Capture | null>(null);
const groups = computed(() => {
  const order = ["方向", "动作", "数字"] as const;
  return order.map((group) => ({
    group,
    actions: ACTIONS.filter((action) => action.group === group),
  }));
});

function keyLabel(key: string): string {
  if (key === " ") return "Space";
  if (key === "Escape") return "Esc";
  return key.length === 1 ? key.toUpperCase() : key;
}

function startCapture(id: ActionId, source: "keys" | "buttons"): void {
  capture.value = { id, source };
  if (source === "buttons") pollButtons();
}

function cancelCapture(): void {
  capture.value = null;
  cancelAnimationFrame(buttonFrame);
  buttonFrame = 0;
}

function assignKey(id: ActionId, key: string): void {
  for (const action of ACTIONS) {
    keymap[action.id].keys = keymap[action.id].keys.filter((item) => item !== key);
  }
  keymap[id].keys = [...keymap[id].keys, key];
  capture.value = null;
}

function assignButton(id: ActionId, button: number): void {
  for (const action of ACTIONS) {
    keymap[action.id].buttons = keymap[action.id].buttons.filter((item) => item !== button);
  }
  keymap[id].buttons = [...keymap[id].buttons, button];
  capture.value = null;
}

function removeKey(id: ActionId, key: string): void {
  keymap[id].keys = keymap[id].keys.filter((item) => item !== key);
}

function removeButton(id: ActionId, button: number): void {
  keymap[id].buttons = keymap[id].buttons.filter((item) => item !== button);
}

let buttonFrame = 0;
function pollButtons(): void {
  cancelAnimationFrame(buttonFrame);
  const tick = (): void => {
    if (capture.value?.source !== "buttons") return;
    const pad = Array.from(navigator.getGamepads?.() ?? []).find((item) => item?.connected);
    if (pad) {
      const button = pad.buttons.findIndex((item) => item.pressed);
      if (button >= 0) {
        assignButton(capture.value.id, button);
        return;
      }
    }
    buttonFrame = requestAnimationFrame(tick);
  };
  buttonFrame = requestAnimationFrame(tick);
}

function onKeydown(event: KeyboardEvent): void {
  if (!props.open) return;
  if (capture.value?.source !== "keys") return;
  event.preventDefault();
  event.stopPropagation();
  if (event.key === "Escape") {
    capture.value = null;
    return;
  }
  const id = capture.value.id;
  assignKey(id, event.key);
}

watch(
  () => props.open,
  (open) => {
    document.documentElement.classList.toggle("keymap-open", open);
    if (!open) cancelCapture();
  },
  { immediate: true },
);

onBeforeUnmount(() => {
  document.documentElement.classList.remove("keymap-open");
  cancelCapture();
  window.removeEventListener("keydown", onKeydown, true);
});
window.addEventListener("keydown", onKeydown, true);

function close(): void {
  cancelCapture();
  emit("close");
}
</script>

<template>
  <div v-if="open" class="keymap-backdrop" @click="close" />
  <section v-if="open" class="keymap" aria-label="按键映射">
    <header class="keymap__head">
      <div>
        <strong>按键映射</strong>
        <p>给手机按键绑定键盘或手柄按钮；设置会自动保存。</p>
      </div>
      <div class="keymap__head-actions">
        <label class="keymap__switch">
          <input
            type="checkbox"
            :checked="showHits"
            @change="emit('update:showHits', ($event.target as HTMLInputElement).checked)"
          />
          <span>显示响应区域</span>
        </label>
        <button type="button" class="keymap__btn" @click="resetKeymap">重置</button>
        <button type="button" class="keymap__close" aria-label="关闭按键映射" @click="close">✕</button>
      </div>
    </header>

    <div class="keymap__body">
      <section v-for="entry in groups" :key="entry.group" class="keymap__group">
        <h3>{{ entry.group }}</h3>
        <div v-for="action in entry.actions" :key="action.id" class="keymap__row">
          <span class="keymap__label">{{ action.label }}</span>
          <div class="keymap__chips">
            <button
              v-for="key in keymap[action.id].keys"
              :key="`k-${key}`"
              type="button"
              class="keymap__chip keymap__chip--key"
              :title="`移除键盘 ${keyLabel(key)}`"
              @click="removeKey(action.id, key)"
            >
              ⌨ {{ keyLabel(key) }}
            </button>
            <button
              v-for="button in keymap[action.id].buttons"
              :key="`b-${button}`"
              type="button"
              class="keymap__chip keymap__chip--pad"
              :title="`移除手柄 ${button}`"
              @click="removeButton(action.id, button)"
            >
              🎮 {{ button }}
            </button>
          </div>
          <div class="keymap__set">
            <button
              type="button"
              class="keymap__btn"
              :class="{ 'keymap__btn--wait': capture?.id === action.id && capture.source === 'keys' }"
              @click="startCapture(action.id, 'keys')"
            >
              {{ capture?.id === action.id && capture.source === "keys" ? "按键…" : "键盘" }}
            </button>
            <button
              type="button"
              class="keymap__btn"
              :class="{ 'keymap__btn--wait': capture?.id === action.id && capture.source === 'buttons' }"
              @click="startCapture(action.id, 'buttons')"
            >
              {{ capture?.id === action.id && capture.source === "buttons" ? "按手柄…" : "手柄" }}
            </button>
            <button
              v-if="capture?.id === action.id"
              type="button"
              class="keymap__btn keymap__btn--cancel"
              @click="cancelCapture"
            >
              取消
            </button>
          </div>
        </div>
      </section>
    </div>
  </section>
</template>
