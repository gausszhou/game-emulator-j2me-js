<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import type {
  BrowserNetworkRuntime,
  ProxyResolution,
  StoredNetworkGrant,
} from "../emulator/network/index.ts";

const props = defineProps<{ runtime: BrowserNetworkRuntime | undefined }>();

const proxyInput = ref("");
const proxyStatus = ref<ProxyResolution | undefined>(undefined);
const proxyMessage = ref("");
const grants = ref<StoredNetworkGrant[]>([]);

const groups = computed(() => {
  const map = new Map<
    string,
    { suiteId: string; label: string; vendor: string; grants: StoredNetworkGrant[] }
  >();
  for (const grant of grants.value) {
    let group = map.get(grant.suiteId);
    if (!group) {
      group = {
        suiteId: grant.suiteId,
        label: grant.suiteName?.trim() || grant.suiteId,
        vendor: grant.vendor?.trim() || "",
        grants: [],
      };
      map.set(grant.suiteId, group);
    }
    group.grants.push(grant);
  }
  return [...map.values()];
});

const proxySourceLabel: Readonly<Record<string, string>> = {
  query: "URL 参数",
  storage: "本页设置",
  builtin: "构建时默认",
};

function describeProxy(status: ProxyResolution | undefined): string {
  if (!status) return "当前环境不支持网络代理配置。";
  if (status.kind === "none") return "当前：直连（未配置代理）。";
  if (status.kind === "configured") {
    return `当前：${status.url}（来源：${proxySourceLabel[status.source] ?? status.source}）`;
  }
  return `当前代理地址无效：${status.error}（来源：${proxySourceLabel[status.source] ?? status.source}），联网请求会被拒绝。`;
}

const proxyStatusText = computed(() => describeProxy(proxyStatus.value));
const queryOverride = computed(() => proxyStatus.value?.kind !== "none" && proxyStatus.value?.source === "query");

function refresh(): void {
  const runtime = props.runtime;
  if (!runtime) return;
  const status = runtime.proxyConfig();
  proxyStatus.value = status;
  proxyInput.value =
    status.kind === "configured" ? status.url : status.kind === "invalid" ? status.value : "";
  grants.value = runtime.listGrants();
}

function saveProxy(): void {
  const runtime = props.runtime;
  if (!runtime) return;
  const result = runtime.setProxyUrl(proxyInput.value);
  proxyMessage.value = result.ok
    ? "已保存代理设置。"
    : result.error ?? "保存代理设置失败。";
  refresh();
}

function clearProxy(): void {
  proxyInput.value = "";
  proxyMessage.value = "";
  saveProxy();
  if (proxyMessage.value === "已保存代理设置。") proxyMessage.value = "已清除本页保存的代理设置。";
}

function revokeGrant(grant: StoredNetworkGrant): void {
  props.runtime?.revokeGrant(grant.suiteId, grant.origin);
  refresh();
}

function clearAllGrants(): void {
  props.runtime?.revokeAll();
  refresh();
}

onMounted(refresh);
</script>

<template>
  <section class="settings__section">
    <h3>网络</h3>
    <div class="network-settings__row">
      <label class="network-settings__label" for="network-proxy-input">代理地址</label>
      <input
        id="network-proxy-input"
        v-model="proxyInput"
        class="network-settings__input"
        type="url"
        inputmode="url"
        spellcheck="false"
        placeholder="https://proxy.example.com/__proxy"
        aria-describedby="network-proxy-hint"
        @keyup.enter="saveProxy"
      />
      <div class="network-settings__buttons">
        <button type="button" class="network-settings__button" @click="saveProxy">保存</button>
        <button type="button" class="network-settings__button" @click="clearProxy">清除</button>
      </div>
    </div>
    <p id="network-proxy-hint" class="settings__hint">
      默认直连，由游戏服务端处理 CORS；跨源目标或服务端未开放 CORS 时才需要配置受控代理。
      留空并保存表示清除本页设置（回落到构建时默认或直连）。优先级：URL 参数 ?netProxy=
      &gt; 本页设置 &gt; 构建时默认。
    </p>
    <p class="network-settings__status" role="status" aria-live="polite">{{ proxyStatusText }}</p>
    <p v-if="queryOverride" class="settings__hint">
      本次由 URL 参数 ?netProxy= 覆盖；本页保存的代理设置会在移除该参数后生效。
    </p>
    <p v-if="proxyMessage" class="network-settings__status" role="status" aria-live="polite">
      {{ proxyMessage }}
    </p>

    <div class="network-settings__grants-head">
      <span>已持久化的联网授权</span>
      <button
        v-if="grants.length > 0"
        type="button"
        class="network-settings__button"
        @click="clearAllGrants"
      >
        清除全部授权
      </button>
    </div>
    <p v-if="groups.length === 0" class="settings__hint">
      尚未授予任何持久联网权限。「仅本次」与「本次运行」的授权不会出现在这里，会话结束后自动失效。
    </p>
    <ul v-else class="network-settings__grants">
      <li v-for="group in groups" :key="group.suiteId" class="network-settings__suite">
        <div class="network-settings__suite-head">
          <strong>{{ group.label }}</strong>
          <span v-if="group.vendor" class="network-settings__vendor">{{ group.vendor }}</span>
          <code class="network-settings__uid">{{ group.suiteId }}</code>
        </div>
        <ul class="network-settings__origins">
          <li v-for="grant in group.grants" :key="grant.origin" class="network-settings__origin-row">
            <span class="network-settings__origin">{{ grant.origin }}</span>
            <button
              type="button"
              class="network-settings__button"
              :aria-label="`撤销 ${group.label} 对 ${grant.origin} 的联网授权`"
              @click="revokeGrant(grant)"
            >
              撤销
            </button>
          </li>
        </ul>
      </li>
    </ul>
  </section>
</template>

<style scoped>
.network-settings__row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px;
  margin-bottom: 6px;
}

.network-settings__label {
  color: var(--muted);
  font-size: 11px;
}

.network-settings__input {
  flex: 1 1 220px;
  min-width: 160px;
  height: 28px;
  padding: 0 8px;
  border: 1px solid #dfe5e1;
  border-radius: 8px;
  background: #f4f7f5;
  color: var(--ink);
  font-size: 11px;
}

.network-settings__buttons {
  display: flex;
  gap: 6px;
}

.network-settings__button {
  height: 26px;
  padding: 0 10px;
  border: 1px solid #cfdad4;
  border-radius: 7px;
  background: #fff;
  color: var(--ink);
  font-size: 11px;
  cursor: pointer;
}

.network-settings__button:hover {
  border-color: #9fb5ab;
}

.network-settings__button:focus-visible,
.network-settings__input:focus-visible {
  outline: 2px solid #2f7a5c;
  outline-offset: 1px;
}

.network-settings__status {
  margin: 4px 0;
  color: var(--muted);
  font-size: 11px;
  word-break: break-all;
}

.network-settings__grants-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 12px;
  color: var(--muted);
  font-size: 11px;
}

.network-settings__grants,
.network-settings__origins {
  list-style: none;
  margin: 6px 0 0;
  padding: 0;
}

.network-settings__suite {
  margin-top: 8px;
  padding: 8px 10px;
  border: 1px solid #e4eae6;
  border-radius: 8px;
  background: #f9fbfa;
}

.network-settings__suite-head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px;
  font-size: 11px;
}

.network-settings__vendor {
  color: var(--muted);
}

.network-settings__uid {
  color: var(--muted);
  font-size: 10px;
  font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
}

.network-settings__origin-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 6px;
}

.network-settings__origin {
  color: var(--ink);
  font-size: 11px;
  word-break: break-all;
}
</style>
