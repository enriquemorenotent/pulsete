export type AutosaveState = 'pending' | 'saving' | 'saved' | 'error';
export type AutosaveSnapshot = { value: string; state: AutosaveState };
export type SaveResult = boolean | 'rejected';
type Save = (key: string, value: string, signal: AbortSignal) => Promise<SaveResult>;
type Scheduler = {
  setTimeout: (callback: () => void, delayMs: number) => unknown;
  clearTimeout: (timer: unknown) => void;
};
type Job = { value: string; save: Save };
type Entry = {
  pending?: Job;
  saving?: AbortController;
  ready: boolean;
  snapshot: AutosaveSnapshot;
  timer?: unknown;
};
type Options = {
  delayMs?: number | ((value: string) => number);
  retryDelayMs?: number | null;
  scheduler?: Scheduler;
};

/** Serializes writes per key and coalesces pending edits to the newest value. */
export class AutosaveQueue {
  private readonly entries = new Map<string, Entry>();
  private readonly writes = new Set<Promise<void>>();
  private readonly listeners = new Map<string, Set<(snapshot: AutosaveSnapshot) => void>>();
  private active = true;
  private readonly scheduler: Scheduler;

  constructor(private saveValue: Save | null, private readonly options: Options = {}) {
    this.scheduler = options.scheduler ?? {
      setTimeout: (callback, delay) => setTimeout(callback, delay),
      clearTimeout: timer => clearTimeout(timer as ReturnType<typeof setTimeout>),
    };
  }

  setSave(save: Save) { this.saveValue = save; }
  resume() { this.active = true; }
  getSnapshot(key: string) { return this.entries.get(key)?.snapshot; }
  keys() { return this.entries.keys(); }

  take(key: string) {
    const entry = this.entries.get(key);
    if (!entry) return;
    this.cancelTimer(entry);
    this.entries.delete(key);
    entry.saving?.abort();
    return entry.snapshot.value;
  }

  subscribe(key: string, listener: (snapshot: AutosaveSnapshot) => void) {
    const listeners = this.listeners.get(key) ?? new Set();
    listeners.add(listener);
    this.listeners.set(key, listeners);
    return () => {
      listeners.delete(listener);
      if (!listeners.size) this.listeners.delete(key);
    };
  }

  enqueue(key: string, value: string, save?: Save) {
    if (!this.active) return;
    const entry = this.entries.get(key) ?? {
      ready: false, snapshot: { value, state: 'pending' as const },
    };
    this.entries.set(key, entry);
    if (!save && !this.saveValue) throw new Error('Autosave requires a save callback');
    // Capture an explicit writer so changing editors cannot redirect an old save.
    entry.pending = { value, save: save ?? ((id, text, signal) => this.saveValue!(id, text, signal)) };
    this.publish(key, entry, { value, state: 'pending' });
    const delay = this.options.delayMs ?? 250;
    this.schedule(key, entry, typeof delay === 'function' ? delay(value) : delay);
  }

  flush(key?: string) {
    for (const [id, entry] of this.entries) {
      if (key !== undefined && id !== key) continue;
      this.cancelTimer(entry);
      entry.ready = true;
      this.start(id, entry);
    }
  }

  // Wait for in-flight writes and edits queued behind them. A failed save
  // stays available for an explicit retry without blocking shutdown forever.
  async flushAndWait() {
    this.flush();
    while (this.writes.size) {
      await Promise.all(this.writes);
      for (const [id, entry] of this.entries) {
        if (entry.snapshot.state === 'pending') this.flush(id);
      }
    }
    return this.entries.size === 0;
  }

  // Drain queued edits in order, but do not keep retrying after teardown.
  stop() {
    this.active = false;
    this.flush();
  }

  private publish(key: string, entry: Entry, snapshot: AutosaveSnapshot) {
    entry.snapshot = snapshot;
    for (const listener of this.listeners.get(key) ?? []) listener(snapshot);
  }

  private cancelTimer(entry: Entry) {
    if (entry.timer !== undefined) this.scheduler.clearTimeout(entry.timer);
    entry.timer = undefined;
  }

  private schedule(key: string, entry: Entry, delayMs: number) {
    this.cancelTimer(entry);
    entry.ready = delayMs === 0;
    if (entry.ready) this.start(key, entry);
    else entry.timer = this.scheduler.setTimeout(() => {
      entry.timer = undefined;
      entry.ready = true;
      this.start(key, entry);
    }, delayMs);
  }

  private start(key: string, entry: Entry) {
    if (entry.saving || !entry.ready || !entry.pending) return;
    const write = this.save(key, entry, entry.pending);
    this.writes.add(write);
    void write.finally(() => this.writes.delete(write));
  }

  private async save(key: string, entry: Entry, job: Job): Promise<void> {
    entry.pending = undefined;
    const controller = new AbortController();
    entry.saving = controller;
    this.publish(key, entry, { value: job.value, state: 'saving' });
    let result: SaveResult = false;
    try { result = await job.save(key, job.value, controller.signal); } catch { /* Treat rejections as failed saves. */ }
    if (this.entries.get(key) !== entry) return;
    entry.saving = undefined;
    if (entry.pending) {
      // Only the newest edit may report completion or be retried.
      this.start(key, entry);
    } else if (result !== true && this.active) {
      entry.pending = job;
      entry.ready = false;
      this.publish(key, entry, { value: job.value, state: 'error' });
      const retryDelay = this.options.retryDelayMs === undefined ? 2_000 : this.options.retryDelayMs;
      if (retryDelay !== null && result !== 'rejected') this.schedule(key, entry, retryDelay);
    } else {
      this.entries.delete(key);
      this.publish(key, entry, { value: job.value, state: result === true ? 'saved' : 'error' });
    }
  }
}
