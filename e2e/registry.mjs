import saveLoad from "./suites/no-rom/save-load.mjs";
import osShell from "./suites/no-rom/os-shell.mjs";
import directMode from "./suites/no-rom/direct-mode.mjs";
import samples from "./suites/rom/samples.mjs";
import xianjianAcceptance from "./suites/rom/xianjian-acceptance.mjs";
import rbcAcceptance from "./suites/rom/rbc-acceptance.mjs";
import browserGames from "./suites/rom/browser-games.mjs";
import browserXianjian from "./suites/rom/browser-xianjian.mjs";
import enterGame from "./diagnostics/enter-game.mjs";
import probeKeys from "./diagnostics/probe-keys.mjs";

export const suites = [
  saveLoad,
  osShell,
  directMode,
  samples,
  xianjianAcceptance,
  rbcAcceptance,
  browserGames,
  browserXianjian,
  enterGame,
  probeKeys,
];
