<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import type { GrantChoice, NetworkPrompt } from "../emulator/network/index.ts";

const props = defineProps<{ prompt: NetworkPrompt }>();
const emit = defineEmits<{ choose: [choice: GrantChoice] }>();

const denyButton = ref<HTMLButtonElement | null>(null);

const suiteLabel = computed(() => props.prompt.suite.name?.trim() || "未知套件");
const vendorLabel = computed(() => props.prompt.suite.vendor?.trim() || "");
const suiteId = computed(() => props.prompt.suite.id);

function choose(choice: GrantChoice): void {
  emit("choose", choice);
}

function onKeyDown(event: KeyboardEvent): void {
  if (event.key === "Escape") {
    event.preventDefault();
    // 与「拒绝」一致：关闭询问并拒绝本次联网请求。
    choose("deny");
  }
}

onMounted(() => {
  window.addEventListener("keydown", onKeyDown);
  // 默认焦点放在最安全的「拒绝」上，避免回车误放行。
  denyButton.value?.focus({ preventScroll: true });
});

onBeforeUnmount(() => {
  window.removeEventListener("keydown", onKeyDown);
});
</script>

<template>
  <Teleport to="body">
    <div class="network-prompt__backdrop" @click.self="choose('deny')">
      <section
        class="network-prompt"
        role="dialog"
        aria-modal="true"
        aria-labelledby="network-prompt-title"
        aria-describedby="network-prompt-origin"
      >
        <header class="network-prompt__head">
          <div>
            <strong id="network-prompt-title">联网请求</strong>
            <p class="network-prompt__suite">
              {{ suiteLabel }}
              <span v-if="vendorLabel"> · {{ vendorLabel }}</span>
            </p>
            <p class="network-prompt__id">套件标识 {{ suiteId }}</p>
          </div>
        </header>

        <div class="network-prompt__body">
          <p class="network-prompt__label">该套件想要访问：</p>
          <p id="network-prompt-origin" class="network-prompt__origin">{{ props.prompt.origin }}</p>
          <p class="network-prompt__hint">
            按主机授权只覆盖这一个地址；不会自动放行跳转到其它主机的请求，也不会携带浏览器 Cookie。
          </p>
        </div>

        <footer class="network-prompt__actions">
          <button type="button" class="network-prompt__button" @click="choose('once')">仅本次</button>
          <button type="button" class="network-prompt__button" @click="choose('session')">本次运行</button>
          <button type="button" class="network-prompt__button" @click="choose('always')">
            始终允许此主机
          </button>
          <button
            ref="denyButton"
            type="button"
            class="network-prompt__button network-prompt__button--deny"
            @click="choose('deny')"
          >
            拒绝
          </button>
        </footer>
      </section>
    </div>
  </Teleport>
</template>

<style scoped>
.network-prompt__backdrop {
  position: fixed;
  inset: 0;
  z-index: 90;
  display: grid;
  place-items: center;
  padding: 16px;
  background: rgba(15, 23, 20, 0.55);
}

.network-prompt {
  width: min(520px, 100%);
  border: 1px solid #d5ded9;
  border-radius: 14px;
  background: #fff;
  box-shadow: 0 18px 50px rgba(15, 23, 20, 0.28);
  color: var(--ink);
  overflow: hidden;
}

.network-prompt__head {
  padding: 18px 20px 8px;
}

.network-prompt__head strong {
  font-size: 15px;
}

.network-prompt__suite {
  margin: 8px 0 0;
  font-size: 13px;
  font-weight: 600;
}

.network-prompt__id {
  margin: 4px 0 0;
  color: var(--muted);
  font-size: 11px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}

.network-prompt__body {
  padding: 0 20px 14px;
}

.network-prompt__label {
  margin: 0 0 6px;
  color: var(--muted);
  font-size: 11px;
}

.network-prompt__origin {
  margin: 0;
  padding: 10px 12px;
  border-radius: 8px;
  background: #f4f7f5;
  font-size: 13px;
  font-weight: 600;
  word-break: break-all;
}

.network-prompt__hint {
  margin: 10px 0 0;
  color: var(--muted);
  font-size: 11px;
  line-height: 1.5;
}

.network-prompt__actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 8px;
  padding: 12px 20px 18px;
}

.network-prompt__button {
  height: 30px;
  padding: 0 12px;
  border: 1px solid #cfdad4;
  border-radius: 8px;
  background: #fff;
  color: var(--ink);
  font-size: 12px;
  cursor: pointer;
}

.network-prompt__button:hover {
  border-color: #9fb5ab;
}

.network-prompt__button:focus-visible {
  outline: 2px solid #2f7a5c;
  outline-offset: 2px;
}

.network-prompt__button--deny {
  border-color: #e3b6b0;
  color: #9c352a;
}
</style>
