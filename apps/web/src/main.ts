import { createApp } from "vue";
import App from "./App.vue";
import { installBrowserCanvas2D } from "./emulator/canvas2dGraphics.ts";
import { initServiceWorker } from "./serviceWorker.ts";
import "./style.css";

installBrowserCanvas2D();
createApp(App).mount("#app");
initServiceWorker();
