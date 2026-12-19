/**
 * 逻辑帧率档位（Hz）：决定每个逻辑帧推进多少虚拟时间。
 *
 * 早期 Java 手机游戏常见 10–20 Hz；50 Hz 对应 20ms 固定步长；
 * 60 Hz 保持既有默认行为。倍速在此基础上放大每秒逻辑帧数。
 */
export type LogicFrameRate = 10 | 15 | 20 | 30 | 50 | 60;

export const LOGIC_FRAME_RATES: ReadonlyArray<{ id: LogicFrameRate; label: string }> = [
  { id: 10, label: "10 Hz" },
  { id: 15, label: "15 Hz" },
  { id: 20, label: "20 Hz" },
  { id: 30, label: "30 Hz" },
  { id: 50, label: "50 Hz" },
  { id: 60, label: "60 Hz" },
];

export const DEFAULT_LOGIC_FRAME_RATE: LogicFrameRate = 60;

const STORAGE_KEY = "j2me:logic-fps";

/** 读取持久化逻辑帧率；缺失或非法值默认 60 Hz。 */
export function loadLogicFrameRate(): LogicFrameRate {
  try {
    const raw = globalThis.localStorage?.getItem(STORAGE_KEY);
    if (raw === null || raw === undefined) return DEFAULT_LOGIC_FRAME_RATE;
    const value = Number(raw);
    return LOGIC_FRAME_RATES.some((item) => item.id === value)
      ? (value as LogicFrameRate)
      : DEFAULT_LOGIC_FRAME_RATE;
  } catch {
    return DEFAULT_LOGIC_FRAME_RATE;
  }
}

export function saveLogicFrameRate(rate: LogicFrameRate): void {
  try {
    globalThis.localStorage?.setItem(STORAGE_KEY, String(rate));
  } catch {
    // 隐私模式或 Node 测试环境没有 localStorage
  }
}
