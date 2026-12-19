/**
 * 宿主驱动的游戏虚拟时钟。
 *
 * 时间不跟随真实时钟，而由宿主在每个逻辑帧显式推进 1/60 秒；
 * 倍速通过提高每秒逻辑帧数实现。`Thread.sleep`、定时器与
 * `System.currentTimeMillis` 都读这个时钟，因此 1×/2× 行为一致。
 */
export class VirtualClock {
  private current: number;

  constructor(start: number = Date.now()) {
    this.current = start;
  }

  /** 当前虚拟时间（毫秒）。 */
  now(): number {
    return this.current;
  }

  /** 推进虚拟时间；负值忽略。 */
  advance(ms: number): void {
    if (ms > 0) this.current += ms;
  }

  /** 重置到指定起点（默认真实当前时间），用于启动新会话。 */
  reset(start: number = Date.now()): void {
    this.current = start;
  }
}
