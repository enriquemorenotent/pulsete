import { defaultIrcServerRules, type IrcServerRules } from '../shared/irc-server-rules.js';
import { normalizeIrcIdentifier } from '../shared/irc-identifiers.js';
import type { BufferState, FriendState, PresenceStatus } from '../shared/protocol-chat.js';
import type { ServerMessage } from '../shared/protocol-messages.js';
import type { RuntimeEvent } from './irc-types.js';

export class RuntimeFriendPresenceProjector {
  constructor(private readonly getRules: (networkId: string) => IrcServerRules = () => defaultIrcServerRules) {}
  private readonly friendPresenceByNetwork = new Map<string, Map<string, PresenceStatus>>();
  private readonly friendPresenceCache = new Map<string, PresenceStatus>();
  private readonly onlineSince = new Map<string, number>();
  private readonly queryPresenceCache = new Map<string, PresenceStatus>();
  private readonly disconnectedQueryNetworks = new Set<string>();

  clearAll() {
    this.friendPresenceByNetwork.clear();
    this.friendPresenceCache.clear();
    this.onlineSince.clear();
    this.queryPresenceCache.clear();
    this.disconnectedQueryNetworks.clear();
  }

  clearNetwork(networkId: string, friends: FriendState[], buffers: BufferState[]) {
    this.friendPresenceByNetwork.delete(networkId);
    this.disconnectedQueryNetworks.add(networkId);
    return this.collectDiffs(friends, buffers);
  }

  removeNetworks(networkIds: readonly string[], friends: FriendState[], buffers: BufferState[]) {
    for (const networkId of networkIds) {
      this.friendPresenceByNetwork.delete(networkId);
      this.disconnectedQueryNetworks.delete(networkId);
    }
    return this.collectDiffs(friends, buffers);
  }

  deleteFriendPresenceCache(friendId: string) {
    this.friendPresenceCache.delete(friendId);
    this.onlineSince.delete(friendId);
  }

  project(
    event: Extract<RuntimeEvent, { type: 'friend-presence' }>,
    friends: FriendState[],
    buffers: BufferState[],
  ) {
    this.disconnectedQueryNetworks.delete(event.networkId);
    this.friendPresenceByNetwork.set(
      event.networkId,
      new Map(
        Object.entries(event.presences).map(([nick, presence]) => [
          normalizeIrcIdentifier(nick, this.getRules(event.networkId).caseMapping),
          presence,
        ]),
      ),
    );
    return this.collectDiffs(friends, buffers);
  }

  markNickOffline(
    networkId: string,
    nick: string,
    friends: FriendState[],
    buffers: BufferState[],
  ) {
    const normalizedNick = normalizeIrcIdentifier(nick, this.getRules(networkId).caseMapping);
    const networkPresence = this.friendPresenceByNetwork.get(networkId) ?? new Map<string, PresenceStatus>();
    if (networkPresence.get(normalizedNick) !== 'offline') {
      networkPresence.set(normalizedNick, 'offline');
      this.friendPresenceByNetwork.set(networkId, networkPresence);
    }
    return this.collectDiffs(friends, buffers);
  }

  snapshot(friends: FriendState[]): Record<string, PresenceStatus> {
    return Object.fromEntries(
      friends.map((friend) => [friend.id, this.resolveNickPresenceAnywhere(friend.nick)])
    ) as Record<string, PresenceStatus>;
  }

  snapshotOnlineSince() {
    return Object.fromEntries(this.onlineSince);
  }

  snapshotQueries(buffers: BufferState[]): Record<string, PresenceStatus> {
    return Object.fromEntries(
      buffers
        .filter((buffer) => buffer.kind === 'query')
        .flatMap((buffer) => {
          const presence = buffer.queryTargetAvailable === false ? 'offline' : this.resolveQueryPresenceOnNetwork(buffer.networkId, buffer.target);
          return presence ? [[buffer.id, presence]] : [];
        })
    ) as Record<string, PresenceStatus>;
  }

  collectDiffs(friends: FriendState[], buffers: BufferState[]) {
    const nextPresence = this.snapshot(friends);
    const nextQueryPresence = this.snapshotQueries(buffers);
    const messages: ServerMessage[] = [];
    for (const friend of friends) {
      const presence = nextPresence[friend.id] ?? 'offline';
      if (this.friendPresenceCache.get(friend.id) === presence) {
        continue;
      }
      if (presence === 'offline') {
        this.onlineSince.delete(friend.id);
      } else if (!this.onlineSince.has(friend.id)) {
        this.onlineSince.set(friend.id, Date.now());
      }
      this.friendPresenceCache.set(friend.id, presence);
      messages.push({
        type: 'friend.presence',
        friendId: friend.id,
        onlineSince: this.onlineSince.get(friend.id),
        presence,
      });
    }
    for (const friendId of Array.from(this.friendPresenceCache.keys())) {
      if (friendId in nextPresence) {
        continue;
      }
      this.deleteFriendPresenceCache(friendId);
    }
    for (const [bufferId, presence] of Object.entries(nextQueryPresence)) {
      const previous = this.queryPresenceCache.get(bufferId) ?? null;
      if (previous === presence) {
        continue;
      }
      this.queryPresenceCache.set(bufferId, presence);
      messages.push({ type: 'query.presence', bufferId, presence });
    }
    for (const bufferId of Array.from(this.queryPresenceCache.keys())) {
      if (bufferId in nextQueryPresence) {
        continue;
      }
      this.queryPresenceCache.delete(bufferId);
    }
    return messages;
  }

  private resolveNickPresenceAnywhere(nick: string) {
    let aggregate: PresenceStatus = 'offline';
    for (const [networkId, presenceByNick] of this.friendPresenceByNetwork) {
      const normalized = normalizeIrcIdentifier(nick, this.getRules(networkId).caseMapping);
      const presence = presenceByNick.get(normalized) ?? 'offline';
      if (presence === 'online') {
        return 'online';
      }
      if (presence === 'away') {
        aggregate = 'away';
      }
    }
    return aggregate;
  }

  private resolveQueryPresenceOnNetwork(networkId: string, nick: string) {
    const networkPresence = this.friendPresenceByNetwork.get(networkId);
    const normalizedNick = normalizeIrcIdentifier(nick, this.getRules(networkId).caseMapping);
    if (networkPresence?.has(normalizedNick)) {
      return networkPresence.get(normalizedNick) ?? 'offline';
    }
    return this.disconnectedQueryNetworks.has(networkId) ? 'offline' : null;
  }
}
