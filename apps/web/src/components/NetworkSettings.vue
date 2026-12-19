<script setup lang="ts">
import { computed, onMounted, ref } from "vue";
import type { BrowserNetworkRuntime, StoredNetworkGrant } from "../emulator/network/index.ts";

const props = defineProps<{ runtime: BrowserNetworkRuntime | undefined }>();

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

function refresh(): void {
  const runtime = props.runtime;
  if (!runtime) return;
  grants.value = runtime.listGrants();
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

.network-settings__button:focus-visible {
  outline: 2px solid #2f7a5c;
  outline-offset: 1px;
}

.network-settings__grants-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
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
