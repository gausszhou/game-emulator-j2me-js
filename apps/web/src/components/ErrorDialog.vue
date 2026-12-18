<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from "vue";
import { copyText } from "../clipboard.ts";
import type { ErrorDetails } from "../errorReport.ts";

const props = defineProps<{ details: ErrorDetails }>();
const emit = defineEmits<{ close: [] }>();

const copyState = ref<"idle" | "copied" | "failed">("idle");
const reportRef = ref<HTMLTextAreaElement | null>(null);
let copyTimer: ReturnType<typeof setTimeout> | undefined;

const copyStatusText = computed(() => {
  if (copyState.value === "copied") return "已复制到剪贴板";
  if (copyState.value === "failed") return "自动复制失败，请长按上方文本手动复制";
  return "";
});

function close(): void {
  emit("close");
}

function onKeyDown(event: KeyboardEvent): void {
  if (event.key === "Escape") {
    event.preventDefault();
    close();
  }
}

function selectReport(): void {
  const element = reportRef.value;
  if (!element) return;
  element.focus({ preventScroll: true });
  element.select();
  if (typeof element.setSelectionRange === "function") {
    element.setSelectionRange(0, element.value.length);
  }
}

async function copyReport(): Promise<void> {
  const ok = await copyText(props.details.report);
  copyState.value = ok ? "copied" : "failed";
  if (copyTimer) clearTimeout(copyTimer);
  copyTimer = setTimeout(() => {
    copyState.value = "idle";
    copyTimer = undefined;
  }, 2600);
}

onMounted(() => {
  document.documentElement.classList.add("error-dialog-open");
  window.addEventListener("keydown", onKeyDown);
});

onBeforeUnmount(() => {
  document.documentElement.classList.remove("error-dialog-open");
  window.removeEventListener("keydown", onKeyDown);
  if (copyTimer) clearTimeout(copyTimer);
});
</script>

<template>
  <Teleport to="body">
    <div class="error-dialog__backdrop" @click.self="close">
      <section
        class="error-dialog"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="error-dialog-title"
        aria-describedby="error-dialog-summary"
      >
        <header class="error-dialog__head">
          <div class="error-dialog__heading">
            <strong id="error-dialog-title">运行出错</strong>
            <p id="error-dialog-summary" class="error-dialog__summary">{{ details.summary }}</p>
            <p class="error-dialog__meta">{{ details.context }} · 可复制错误信息反馈问题</p>
          </div>
          <button
            type="button"
            class="error-dialog__close"
            aria-label="关闭错误提示"
            title="关闭"
            @click="close"
          >
            ✕
          </button>
        </header>

        <div class="error-dialog__body">
          <label class="error-dialog__label" for="error-dialog-report">
            错误详情（长按可手动选择复制）
          </label>
          <textarea
            id="error-dialog-report"
            ref="reportRef"
            class="error-dialog__report"
            :value="details.report"
            readonly
            spellcheck="false"
            @focus="selectReport"
          />
        </div>

        <footer class="error-dialog__actions">
          <span class="error-dialog__copy-status" role="status" aria-live="polite">
            {{ copyStatusText }}
          </span>
          <button
            type="button"
            class="error-dialog__button error-dialog__button--primary"
            @click="copyReport"
          >
            {{ copyState === "copied" ? "已复制" : "复制错误信息" }}
          </button>
          <button type="button" class="error-dialog__button" @click="close">关闭</button>
        </footer>
      </section>
    </div>
  </Teleport>
</template>
