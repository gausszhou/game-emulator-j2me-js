/**
 * 请求并发闸门（ADR-0049）。
 *
 * 同时限制全局与单个套件的在途请求数；超限请求按 FIFO 排队，取消或超时
 * 时从队列移除。`acquire` 返回的函数只对仍在排队的任务有效。
 */

interface QueuedTask {
  readonly suite: string;
  readonly run: () => void;
}

export class NetworkScheduler {
  private readonly perSuite: number;
  private readonly global: number;
  private active = 0;
  private readonly activeBySuite = new Map<string, number>();
  private readonly queue: QueuedTask[] = [];

  constructor(perSuite: number, global: number) {
    this.perSuite = Math.max(1, Math.floor(perSuite));
    this.global = Math.max(1, Math.floor(global));
  }

  /**
   * 申请一个执行名额。立即有空位时同步调用 `run`，否则排队；
   * 返回的取消函数在任务仍排队时将其移除。
   */
  acquire(suite: string, run: () => void): () => void {
    const task: QueuedTask = { suite, run };
    if (this.canStart(suite)) {
      this.start(suite, run);
      return () => undefined;
    }
    this.queue.push(task);
    return () => {
      const index = this.queue.indexOf(task);
      if (index >= 0) this.queue.splice(index, 1);
    };
  }

  /** 释放一个已启动任务占用的名额，并尝试拉起队列中可运行的任务。 */
  release(suite: string): void {
    this.active = Math.max(0, this.active - 1);
    const next = (this.activeBySuite.get(suite) ?? 1) - 1;
    if (next <= 0) this.activeBySuite.delete(suite);
    else this.activeBySuite.set(suite, next);
    this.pump();
  }

  private canStart(suite: string): boolean {
    return (
      this.active < this.global && (this.activeBySuite.get(suite) ?? 0) < this.perSuite
    );
  }

  private start(suite: string, run: () => void): void {
    this.active += 1;
    this.activeBySuite.set(suite, (this.activeBySuite.get(suite) ?? 0) + 1);
    run();
  }

  private pump(): void {
    for (let index = 0; index < this.queue.length; ) {
      const task = this.queue[index]!;
      if (!this.canStart(task.suite)) {
        index += 1;
        continue;
      }
      this.queue.splice(index, 1);
      this.start(task.suite, task.run);
    }
  }
}
