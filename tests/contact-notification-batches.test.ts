import assert from 'node:assert/strict';
import test from 'node:test';
import { makeBuffer, makeMessage } from './helpers/app-state-test-helpers.js';
import { createMessageBatches } from '../web/src/contact-notifications/message-batches.js';
import { NotificationOwner, systemNotificationLifetimeMs } from '../web/src/contact-notifications/notification-owner.js';
import {
  closeContactSystemNotification,
  showContactSystemNotification,
  type ContactSystemNotificationHandle,
} from '../web/src/contact-notifications/system-notification.js';

const arrival = (bufferId: string, id: string) => ({
  buffer: makeBuffer({ id: bufferId, kind: 'query', target: 'Alice' }),
  message: makeMessage({ id, bufferId, body: id, target: 'Alice' }),
});

test('a busy chat does not postpone its alert or another chat’s alert', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const shown: [string, number][] = [];
  const batches = createMessageBatches(({ message }, count) => shown.push([message.id, count]));
  batches.add(arrival('alpha', 'a1'));
  t.mock.timers.tick(100);
  batches.add(arrival('beta', 'b1'));
  batches.add(arrival('alpha', 'a2'));
  t.mock.timers.tick(149);
  batches.add(arrival('alpha', 'a3'));
  assert.deepEqual(shown, []);
  t.mock.timers.tick(1);
  assert.deepEqual(shown, [['a3', 3]]);
  batches.add(arrival('alpha', 'a4'));
  t.mock.timers.tick(100);
  assert.deepEqual(shown, [['a3', 3], ['b1', 1]]);
  batches.clear();
  t.mock.timers.tick(1000);
  assert.equal(shown.length, 2);
});

test('a replacement keeps only the newest click and resets its count on dismissal or expiry', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  class Alert implements ContactSystemNotificationHandle {
    onclick: ContactSystemNotificationHandle['onclick'] = null;
    onclose: ContactSystemNotificationHandle['onclose'] = null;
    constructor(readonly title: string, readonly options?: NotificationOptions) {}
    close() { this.onclose?.(new Event('close')); }
  }
  const owner = new NotificationOwner<string, ContactSystemNotificationHandle>({ close: closeContactSystemNotification });
  const clicks: string[] = [];
  const show = (id: string, arrivalCount = 1) => {
    const { message, buffer } = arrival('alpha', id);
    showContactSystemNotification({
      buffer, arrivalCount, latestMessage: message, networkNamesById: new Map(),
      notificationOwner: owner, notificationConstructor: Alert, onSelectBuffer: () => clicks.push(id),
    });
    return owner.get(buffer.id) as Alert;
  };

  const first = show('first');
  const replacement = show('third', 2);
  assert.equal(first.onclick, null);
  assert.equal(replacement.title, 'Alice · 3 messages');
  assert.equal(replacement.options?.silent, true);
  assert.equal(replacement.options?.body, 'third');
  replacement.onclick?.(new Event('click'));
  assert.deepEqual(clicks, ['third']);
  const next = show('fourth');
  assert.equal(next.title, 'Alice');
  next.close();
  assert.equal(show('fifth').title, 'Alice');
  t.mock.timers.tick(systemNotificationLifetimeMs);
  assert.equal(show('sixth').title, 'Alice');
  owner.closeAll();
});
