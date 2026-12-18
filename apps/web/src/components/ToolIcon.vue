<script setup lang="ts">
defineProps<{
  name:
    | "library"
    | "file"
    | "home"
    | "store"
    | "tasks"
    | "keyboard"
    | "skin"
    | "pause"
    | "play"
    | "reset"
    | "camera"
    | "fullscreen"
    | "hits"
    | "gamepad"
    | "screen"
    | "screen-off"
    | "volume-up"
    | "volume-down"
    | "mute"
    | "settings";
}>();
</script>

<template>
  <svg
    class="tool-icon"
    viewBox="0 0 24 24"
    width="16"
    height="16"
    fill="none"
    stroke="currentColor"
    stroke-width="1.7"
    stroke-linecap="round"
    stroke-linejoin="round"
    aria-hidden="true"
  >
    <template v-if="name === 'library'">
      <path d="M4 6h16M4 12h16M4 18h16" />
    </template>
    <template v-else-if="name === 'file'">
      <path d="M6 3h8l4 4v14H6z" />
      <path d="M14 3v4h4M12 11v6M9 14h6" />
    </template>
    <template v-else-if="name === 'home'">
      <path d="M4 11l8-7 8 7" />
      <path d="M6 10v10h12V10" />
    </template>
    <template v-else-if="name === 'store'">
      <path d="M4 8h16l-1 12H5z" />
      <path d="M8 8V6a4 4 0 0 1 8 0v2" />
      <path d="M9 12h.01M15 12h.01" />
    </template>
    <template v-else-if="name === 'tasks'">
      <rect x="4" y="5" width="16" height="5" rx="1.5" />
      <rect x="4" y="14" width="16" height="5" rx="1.5" />
      <path d="M7 7.5h.01M7 16.5h.01" />
    </template>
    <template v-else-if="name === 'keyboard'">
      <rect x="3" y="6" width="18" height="12" rx="2" />
      <path d="M7 10h.01M11 10h.01M15 10h.01M18 10h.01M7 14h10" />
    </template>
    <template v-else-if="name === 'skin'">
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <circle cx="8.5" cy="9.5" r="1.4" />
      <path d="M21 15l-5-5L5 20" />
    </template>
    <template v-else-if="name === 'pause'">
      <path d="M9 5v14M15 5v14" />
    </template>
    <template v-else-if="name === 'play'">
      <path d="M8 5l11 7-11 7z" fill="currentColor" stroke="none" />
    </template>
    <template v-else-if="name === 'reset'">
      <path d="M4 4v5h5" />
      <path d="M4.5 9a8 8 0 1 1-1 5" />
    </template>
    <template v-else-if="name === 'camera'">
      <path d="M4 8h3l2-2h6l2 2h3v11H4z" />
      <circle cx="12" cy="13" r="3" />
    </template>
    <template v-else-if="name === 'fullscreen'">
      <path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" />
    </template>
    <template v-else-if="name === 'settings'">
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.7 1.7 0 0 0 .3 1.9l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.9-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1-1.5 1.7 1.7 0 0 0-1.9.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.9 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1 1.7 1.7 0 0 0-.3-1.9l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.9.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.9-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.9V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" />
    </template>
    <template v-else-if="name === 'screen'">
      <rect x="4" y="5" width="16" height="11" rx="1.5" />
      <path d="M9 20h6M12 16v4M8 9l2 2M16 9l-2 2" />
    </template>
    <template v-else-if="name === 'screen-off'">
      <rect x="4" y="5" width="16" height="11" rx="1.5" />
      <path d="M9 20h6M12 16v4M5 4l14 14" />
    </template>
    <template v-else-if="name === 'volume-up'">
      <path d="M4 10h4l4-3v10l-4-3H4z" />
      <path d="M15 9a4.5 4.5 0 0 1 0 6M18 6.5a8 8 0 0 1 0 11" />
    </template>
    <template v-else-if="name === 'volume-down'">
      <path d="M4 10h4l4-3v10l-4-3H4z" />
      <path d="M15 9a4.5 4.5 0 0 1 0 6" />
    </template>
    <template v-else-if="name === 'mute'">
      <path d="M4 10h4l4-3v10l-4-3H4z" />
      <path d="M15 9l6 6M21 9l-6 6" />
    </template>
    <template v-else-if="name === 'hits'">
      <rect x="4" y="4" width="16" height="16" rx="2" stroke-dasharray="2.5 2.5" />
      <path d="M12 8v8M8 12h8" />
    </template>
    <template v-else>
      <path d="M7 12h3M8.5 10.5v3" />
      <circle cx="16" cy="11" r="1" />
      <circle cx="18" cy="13" r="1" />
      <path d="M6 16h12a4 4 0 0 0 4-4v-1a3 3 0 0 0-3-3H5a3 3 0 0 0-3 3v1a4 4 0 0 0 4 4z" />
    </template>
  </svg>
</template>
