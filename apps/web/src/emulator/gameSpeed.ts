/** 游戏速度倍率：1× 原速，2× 倍速。 */
export type GameSpeed = 1 | 2;

export const GAME_SPEEDS: ReadonlyArray<{ id: GameSpeed; label: string }> = [
  { id: 1, label: "1×" },
  { id: 2, label: "2×" },
];

export const DEFAULT_GAME_SPEED: GameSpeed = 1;

const STORAGE_KEY = "j2me:game-speed";

/** 读取持久化倍速；缺失或非法值默认 1×。 */
export function loadGameSpeed(): GameSpeed {
  try {
    return globalThis.localStorage?.getItem(STORAGE_KEY) === "2" ? 2 : DEFAULT_GAME_SPEED;
  } catch {
    return DEFAULT_GAME_SPEED;
  }
}

export function saveGameSpeed(speed: GameSpeed): void {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, String(speed));
  } catch {
    // 隐私模式或 Node 测试环境没有 localStorage
  }
}
