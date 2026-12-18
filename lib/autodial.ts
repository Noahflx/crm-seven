// A cancelable pause between batches. The guard is read at the moment the next
// batch would start, so Stop, tab changes, lost connection and an unticked
// Keep dialing switch cannot leave an old timer behind.
export class DialContinuation {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private seconds: number | null = null;
  private listeners = new Set<() => void>();
  subscribe = (fn: () => void) => { this.listeners.add(fn); return () => { this.listeners.delete(fn); }; };
  getSnapshot = () => this.seconds;
  private set(n: number | null) { this.seconds = n; this.listeners.forEach((fn) => fn()); }

  cancel = () => {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    this.set(null);
  };

  schedule(canRun: () => boolean, run: () => void, seconds = 3) {
    this.cancel();
    const tick = (left: number) => {
      if (!canRun()) { this.cancel(); return; }
      if (left === 0) { this.timer = null; this.set(null); run(); return; }
      this.set(left);
      this.timer = setTimeout(() => tick(left - 1), 1000);
    };
    tick(seconds);
  }
}
