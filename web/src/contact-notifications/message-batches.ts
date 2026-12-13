import type { MessageArrival } from '../../../shared/protocol-messages.js';
import { systemNotificationOwnerCapacity } from './notification-owner.js';

type Batch = {
  latest: MessageArrival;
  count: number;
  timer: ReturnType<typeof setTimeout>;
};

// Replacing a notification before Electron finishes showing it can detach
// the new click handler. Use a fixed window so a busy chat still gets alerts.
export function createMessageBatches(deliver: (latest: MessageArrival, count: number) => void) {
  const pending = new Map<string, Batch>();
  const flush = (key: string) => {
    const batch = pending.get(key);
    if (!batch) return;
    pending.delete(key);
    clearTimeout(batch.timer);
    deliver(batch.latest, batch.count);
  };
  return {
    add(arrival: MessageArrival) {
      const key = arrival.buffer.id;
      const batch = pending.get(key);
      if (batch) {
        batch.latest = arrival;
        batch.count++;
        return;
      }
      if (pending.size >= systemNotificationOwnerCapacity) {
        const oldest = pending.keys().next().value;
        if (oldest !== undefined) flush(oldest);
      }
      pending.set(key, { latest: arrival, count: 1, timer: setTimeout(() => flush(key), 250) });
    },
    clear() {
      for (const batch of pending.values()) clearTimeout(batch.timer);
      pending.clear();
    },
  };
}
