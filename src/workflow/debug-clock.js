// 并行任务共用同一个调试时钟。每次单步只允许一个可检查的结果提交。
export class DebugClock {
  constructor(signal, changed) {
    this.signal = signal;
    this.changed = changed;
    this.mode = 'running';
    this.queue = [];
    this.timers = new Set();
    signal.addEventListener(
      'abort',
      () => {
        for (const job of this.queue.splice(0)) job.reject(signal.reason);
        for (const timer of this.timers) timer.cancel();
      },
      { once: true }
    );
  }
  event(fn) {
    this.signal.throwIfAborted();
    if (this.mode !== 'paused') return fn();
    return new Promise((resolve, reject) => this.queue.push({ fn, resolve, reject }));
  }
  delay(ms) {
    this.signal.throwIfAborted();
    return new Promise((resolve, reject) => {
      let remaining = ms,
        started,
        handle;
      const timer = {
        start: () => {
          if (handle !== undefined) return;
          started = performance.now();
          handle = setTimeout(() => {
            this.timers.delete(timer);
            resolve();
          }, remaining);
        },
        pause: () => {
          if (handle === undefined) return;
          clearTimeout(handle);
          handle = undefined;
          remaining = Math.max(0, remaining - (performance.now() - started));
        },
        cancel: () => {
          clearTimeout(handle);
          this.timers.delete(timer);
          reject(this.signal.reason);
        },
      };
      this.timers.add(timer);
      if (this.mode !== 'paused') timer.start();
    });
  }
  pause() {
    if (this.mode === 'paused') return;
    this.mode = 'paused';
    for (const timer of this.timers) timer.pause();
    this.changed();
  }
  committed() {
    if (this.mode === 'stepping') this.pause();
  }
  resume(mode) {
    this.signal.throwIfAborted();
    this.mode = mode;
    this.changed();
    for (const timer of this.timers) timer.start();
    while (this.mode !== 'paused' && this.queue.length) {
      const job = this.queue.shift();
      try {
        job.resolve(job.fn());
      } catch (error) {
        job.reject(error);
      }
    }
  }
}
