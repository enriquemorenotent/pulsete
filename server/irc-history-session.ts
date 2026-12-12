import { isSameIrcIdentifier, normalizeIrcIdentifier } from '../shared/irc-identifiers.js';
import { isServerChannel } from '../shared/irc-server-rules.js';
import type { HistoryRecovery } from '../shared/protocol-chat.js';
import type { HistoryPersistence, HistoryPlan } from './history-recovery.js';
import type { IrcLifecycleContext } from './irc-contexts.js';
import { emitState } from './irc-emit.js';
import { hasChatHistoryCapability, resolveChatHistoryLimit } from './irc-history.js';
import {
  collectHistoryLine, finishMessagePage, historyCommand, safeHistoryToken,
  type HistoryBatch, type HistoryJob,
} from './irc-history-page.js';
import { maxIrcCommandBytes } from './irc-limits.js';
import { isTaggedMessageId } from './irc-message-tags.js';
import type { ParsedLine } from './irc-parser.js';
import { isServiceNick } from './irc-services.js';
import type { MessageInput } from './storage-types.js';

const pageBudget = 400;
const requestTimeout = 12_000;
const joinTimeout = 45_000;
const pacing = 200;

type Request = { job: HistoryJob; batch?: HistoryBatch };

// One request at a time per connection. A batch is committed only on its
// matching end, and an interrupted catch-up retains the previous checkpoint.
export class IrcHistorySession {
  private readonly plan: HistoryPlan;
  private readonly since: number | null;
  private readonly supported: boolean;
  private readonly awaitingJoin = new Set<string>();
  private readonly peers = new Set<string>();
  private readonly queue: HistoryJob[] = [];
  private readonly droppedBatches = new Set<string>();
  private readonly timedOutTargets = new Set<string>();
  private readonly recentReplays = new Map<string, number>();
  private active?: Request;
  private startTimer?: NodeJS.Timeout;
  private joinTimer?: NodeJS.Timeout;
  private timer?: NodeJS.Timeout;
  private discoveryPending = false;
  private incomplete = false;
  private closed = false;
  private pageCount = 0;
  private idsRejected = false;
  private timeouts = 0;
  private nextSend = 0;
  private through = Date.now();
  private hasServerTime = false;
  private lastSave = Date.now();

  constructor(private readonly connection: IrcLifecycleContext, private readonly store: HistoryPersistence) {
    const { capabilities } = connection.lifecycle;
    this.supported = hasChatHistoryCapability(capabilities) && capabilities.negotiated.has('batch');
    this.plan = store.plan(connection.profile.id);
    this.since = this.plan.position?.through ?? this.plan.targets.reduce<number | null>(
      (latest, target) => target.ts === null ? latest : Math.max(latest ?? 0, target.ts), null);
    connection.lifecycle.historyRecovery = undefined;
    if (this.since === null) {
      this.save();
      return;
    }
    // Keep an upgrade's starting point across a crash between history pages.
    // Otherwise an already inserted page could hide an older, still missing one.
    if (!this.plan.position) {
      store.checkpoint(connection.profile.id, { through: this.since, nick: connection.lifecycle.currentNick });
    }
    if (!this.supported) {
      connection.lifecycle.historyRecovery = 'unsupported';
      return;
    }
    connection.lifecycle.historyRecovery = 'recovering';
    this.discoveryPending = true;
    for (const channel of connection.listReconnectChannels()) this.awaitingJoin.add(channel);
    // Give multi-line ISUPPORT a chance to supply the server's page limit.
    this.startTimer = setTimeout(() => this.discover(), 500).unref();
    this.joinTimer = setTimeout(() => {
      if (this.awaitingJoin.size || this.discoveryPending) this.incomplete = true;
      this.awaitingJoin.clear();
      this.discoveryPending = false;
      this.pump();
    }, joinTimeout).unref();
  }

  private key(target: string) {
    return normalizeIrcIdentifier(target, this.connection.lifecycle.serverSupport.rules.caseMapping);
  }

  private previous(target: string) {
    return this.plan.targets.find(entry => this.key(entry.target) === this.key(target));
  }

  private get busy() {
    return this.discoveryPending || this.awaitingJoin.size > 0 || this.queue.length > 0 || !!this.active;
  }

  private save() {
    if (this.busy || this.incomplete) return;
    this.store.checkpoint(this.connection.profile.id, { through: this.through, nick: this.connection.lifecycle.currentNick });
    this.lastSave = Date.now();
  }

  // On servers without IDs, a timed live message can race its history copy.
  // Match exact occurrences only, keeping a bounded tail of the current session.
  private fingerprint(message: MessageInput) {
    return JSON.stringify([this.key(message.target), message.ts, message.nick, message.kind, message.body]);
  }

  consumeReplay(message: MessageInput) {
    if (!this.recentReplays.size) return false;
    const key = this.fingerprint(message);
    const count = this.recentReplays.get(key);
    if (!count) return false;
    if (count === 1) this.recentReplays.delete(key);
    else this.recentReplays.set(key, count - 1);
    return true;
  }

  activity(serverTime: number | null) {
    const firstServerTime = !this.hasServerTime && serverTime !== null;
    if (serverTime !== null) {
      this.through = this.hasServerTime ? Math.max(this.through, serverTime) : serverTime;
      this.hasServerTime = true;
    } else if (!this.hasServerTime) {
      this.through = Date.now();
    }
    if (firstServerTime || Date.now() - this.lastSave >= 60_000) this.save();
  }

  close() {
    if (this.closed) return;
    this.closed = true;
    clearTimeout(this.timer);
    clearTimeout(this.startTimer);
    clearTimeout(this.joinTimer);
    this.save();
    if (this.busy && this.since !== null) this.connection.lifecycle.historyRecovery = 'partial';
  }

  discover() {
    if (!this.discoveryPending || this.closed || this.connection.lifecycle.pendingNickservAutoJoinTarget) return;
    this.discoveryPending = false;
    clearTimeout(this.startTimer);
    if (this.since !== null) {
      this.queue.push({ kind: 'targets', since: Math.max(0, this.since - 1), before: Math.max(this.through, this.since) + 1 });
      // Some servers implement per-peer history but reject TARGETS.
      for (const entry of this.plan.targets) if (entry.kind === 'query') this.addPeer(entry.target);
    }
    this.pump();
  }

  private addPeer(target: string) {
    const { serverSupport, currentNick } = this.connection.lifecycle;
    const key = this.key(target);
    if (this.peers.has(key) || key === 'server' || key === this.key(currentNick) || isServiceNick(target)
        || isServerChannel(target, serverSupport.rules)) return;
    if (!safeHistoryToken(target) || this.peers.size >= pageBudget) { this.incomplete = true; return; }
    this.peers.add(key);
    const previous = this.previous(target);
    this.queue.push({ kind: 'messages', target, previous, since: this.since ?? undefined });
  }

  private resolveJoin(channel: string) {
    for (const target of this.awaitingJoin) {
      if (this.key(target) === this.key(channel)) return this.awaitingJoin.delete(target);
    }
    return false;
  }

  left(channel: string) {
    if (this.closed || !this.supported) return;
    const matches = (job: HistoryJob) => job.kind === 'messages' && this.key(job.target) === this.key(channel);
    if (this.active && matches(this.active.job)) {
      this.fail();
      return;
    }
    const queued = this.queue.findIndex(matches);
    if (queued >= 0) {
      const [job] = this.queue.splice(queued, 1);
      if (job?.since !== undefined) this.incomplete = true;
      this.pump();
    } else if (this.resolveJoin(channel)) {
      this.incomplete = true;
      this.pump();
    }
  }

  joined(channel: string) {
    if (this.closed || !this.supported) return false;
    const returning = this.resolveJoin(channel);
    const previous = this.previous(channel);
    const since = previous && returning ? this.since ?? undefined : undefined;
    if (!safeHistoryToken(channel)) {
      this.incomplete = true;
      this.pump();
      return false;
    }
    const matches = (job: HistoryJob) => job.kind === 'messages' && this.key(job.target) === this.key(channel);
    if ((this.active && matches(this.active.job)) || this.queue.some(matches)) return false;
    this.queue.push({ kind: 'messages', target: channel, previous, since });
    this.pump();
    return true;
  }

  private status(value?: HistoryRecovery) {
    if (this.connection.lifecycle.historyRecovery === value) return;
    this.connection.lifecycle.historyRecovery = value;
    emitState(this.connection);
  }

  private pump() {
    if (this.closed || this.active) return;
    if ((this.pageCount >= pageBudget || this.timeouts >= 2) && this.queue.length) {
      this.incomplete = true;
      this.queue.length = 0;
    }
    if (!this.queue.length) {
      if (!this.busy) {
        clearTimeout(this.joinTimer);
        this.pageCount = this.timeouts = 0;
        this.save();
        if (this.since !== null) this.status(this.incomplete ? 'partial' : undefined);
      }
      return;
    }
    clearTimeout(this.timer);
    const wait = this.nextSend - Date.now();
    if (wait > 0) {
      this.timer = setTimeout(() => this.pump(), wait).unref();
      return;
    }
    const job = this.queue.shift()!;
    const limit = resolveChatHistoryLimit(this.connection);
    const command = historyCommand(job, limit);
    this.active = { job };
    this.pageCount++;
    this.nextSend = Date.now() + pacing;
    if (Buffer.byteLength(command) > maxIrcCommandBytes || !this.connection.sendRaw(command)) {
      this.fail();
      return;
    }
    this.timer = setTimeout(() => {
      this.timeouts++;
      if (job.kind === 'messages' && !this.active?.batch) this.timedOutTargets.add(this.key(job.target));
      this.fail();
    }, requestTimeout).unref();
  }

  private fail() {
    clearTimeout(this.timer);
    if (this.active?.batch) this.droppedBatches.add(this.active.batch.id);
    if (this.active?.job.since !== undefined) this.incomplete = true;
    this.active = undefined;
    this.pump();
  }

  rejected(command: string, params: string[]) {
    if (!this.active) return false;
    const fail = command === 'FAIL' && params[0]?.toUpperCase() === 'CHATHISTORY';
    const numeric = ['421', '461', '263'].includes(command) && params[1]?.toUpperCase() === 'CHATHISTORY';
    if (!fail && !numeric) return false;
    const { job, batch } = this.active;
    if (!batch && fail && params[1] === 'INVALID_MSGREFTYPE' && job.kind === 'messages' && job.fallback) {
      clearTimeout(this.timer);
      this.idsRejected = true;
      this.active = undefined;
      this.queue.unshift({ ...job, before: job.fallback, fallback: undefined });
      this.pump();
      return true;
    }
    this.fail();
    return true;
  }

  startBatch(id: string, kind: string, target: string | undefined, end: boolean) {
    const request = this.active;
    const targets = kind === 'draft/chathistory-targets' || kind === 'chathistory-targets';
    const messages = kind === 'chathistory' && !!target;
    if (!messages && !targets) return;
    const matches = request?.job.kind === 'targets' ? targets : request && messages
      && isSameIrcIdentifier(request.job.target, target, this.connection.lifecycle.serverSupport.rules.caseMapping);
    const late = messages && this.timedOutTargets.delete(this.key(target));
    if (!request || request.batch || !matches) {
      // A late reply must not fall through to ordinary, already-read history.
      // Otherwise the next successful retry will discard it as a duplicate.
      if (late || targets) this.droppedBatches.add(id);
      return;
    }
    request.batch = { id, end, rows: [], targets: [], incomplete: false };
  }

  collect(line: ParsedLine) {
    if (line.tags.batch && this.droppedBatches.has(line.tags.batch)) return true;
    const request = this.active;
    if (!request?.batch || request.batch.id !== line.tags.batch) return false;
    collectHistoryLine(this.connection, request.batch, request.job, line, this.plan.position?.nick);
    return true;
  }

  endBatch(id: string) {
    this.droppedBatches.delete(id);
    const request = this.active;
    if (!request?.batch || request.batch.id !== id) return;
    const { job, batch } = request;
    clearTimeout(this.timer);
    this.active = undefined;
    this.timeouts = 0;
    if (job.kind === 'targets') {
      if (batch.incomplete) this.incomplete = true;
      for (const { target, ts } of batch.targets) {
        if (ts > job.since) this.addPeer(target);
      }
      if (!batch.end && batch.targets.length) {
        const before = Math.min(...batch.targets.map(target => target.ts));
        if (before >= job.before) this.incomplete = true;
        else if (before > job.since) this.queue.push({ ...job, before });
      }
    } else {
      const { lifecycle, profile } = this.connection;
      const references = this.idsRejected ? ['timestamp'] : lifecycle.serverSupport.historyReferences;
      const result = finishMessagePage(job, batch, references);
      if (result.incomplete && job.since !== undefined) this.incomplete = true;
      if (result.messages.length) {
        const altNicks = [...profile.altNicks, profile.nick];
        if (this.plan.position?.nick) altNicks.push(this.plan.position.nick);
        const inserted = this.store.append({ messages: result.messages, missed: job.since !== undefined,
          networkId: profile.id, currentNick: lifecycle.currentNick, altNicks });
        for (const message of inserted) {
          if (isTaggedMessageId(message.id)) continue;
          const key = this.fingerprint(message);
          this.recentReplays.set(key, (this.recentReplays.get(key) ?? 0) + 1);
          if (this.recentReplays.size > 256) this.recentReplays.delete(this.recentReplays.keys().next().value!);
        }
      }
      if (result.next) this.queue.push(result.next);
    }
    this.pump();
  }
}
