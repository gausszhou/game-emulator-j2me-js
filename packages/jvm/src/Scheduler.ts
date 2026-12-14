/**
 * 协作调度器：按时间片轮转 Java 线程，并处理系统事件（输入 / paint / callSerially）。
 *
 * M0 只有节拍计数；线程队列、阻塞唤醒与指令预算在 M2.3 落地（ADR-0003）。
 */
export class Scheduler {
  private currentTicks = 0;

  tick(): number {
    this.currentTicks += 1;
    return this.currentTicks;
  }

  get ticks(): number {
    return this.currentTicks;
  }
}
