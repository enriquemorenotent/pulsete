import type { StoredNetworkProfile } from '../shared/network-model.js';
import type { SpeakerAttributionConfidence, SpeakerAttributionSource, SpeakerRole, BufferState, ChannelState, ChannelUserState, FriendState, MessageDelivery, MutedNickState, NetworkAuthMethod, NetworkProfile, NickEmojiState } from '../shared/protocol-chat.js';
import type { AppSnapshot } from '../shared/protocol-app.js';
import type { NetworkUserIdentity, UserIdentityKind } from '../shared/user-identity.js';

export type NetworkRow = {
  nordVpnLocation?: string;
  id: string;
  workspaceOpen: number;
  name: string;
  host: string;
  port: number;
  tls: number;
  nick: string;
  username: string;
  iconUrl: string;
  realName: string;
  password: string | null;
  authMethod: NetworkAuthMethod;
  authTarget: string;
  authAccount: string;
  favorite: number;
  notes: string;
  createdAt: number;
  updatedAt: number;
};

export type BufferRow = {
  id: string;
  networkId: string;
  kind: BufferState['kind'];
  target: string;
  notes: string;
  isOpen: number;
  unread: number;
  priorityUnread: number;
  lastReadTs: number | null;
  lastReadMessageId: string | null;
  targetKey?: string | null;
  firstUnreadMessageId?: string | null;
  ircCloudAvatarId: string | null;
  createdAt: number;
  updatedAt: number;
};

export type ChannelRow = {
  id: string;
  topic: string;
  users: string;
  createdAt: number;
  updatedAt: number;
};

export type MessageRow = {
  id: string;
  bufferId: string;
  networkId: string;
  target: string;
  nick: string | null;
  senderIdentityKind: UserIdentityKind | null;
  senderIdentityValue: string | null;
  speakerRole: SpeakerRole | null;
  speakerNick: string | null;
  attributionSource: SpeakerAttributionSource | null;
  attributionConfidence: SpeakerAttributionConfidence | null;
  importBatchId: string | null;
  delivery: MessageDelivery | null;
  body: string;
  kind: string;
  self: number;
  ts: number;
  pinnedAt: number | null;
};

export type FriendRow = {
  id: string;
  nick: string;
  createdAt: number;
  updatedAt: number;
};

export type MutedNickRow = {
  id: string;
  networkId: string;
  nick: string;
  identityKind: UserIdentityKind;
  identityValue: string;
  createdAt: number;
  updatedAt: number;
};

export type NickEmojiRow = {
  id: string;
  networkId: string;
  nick: string;
  identityKind: UserIdentityKind;
  identityValue: string;
  emoji: string;
  createdAt: number;
  updatedAt: number;
};

export type RuntimeNetworkProfile = StoredNetworkProfile & {
  nordVpnCredentials?: { username: string; password: string };
  password?: string;
};

type NetworkWriteInput = {
  nordVpnUsername?: string;
  nordVpnPassword?: string;
  id?: string;
  password?: string;
  clearPassword?: boolean;
};

export type NetworkInput = Omit<NetworkProfile, 'id' | 'hasPassword' | 'workspaceOpen' | 'username' | 'iconUrl'> &
  Partial<Pick<NetworkProfile, 'workspaceOpen' | 'username' | 'iconUrl'>> &
  NetworkWriteInput;

export type ChannelInput = Omit<ChannelState, 'id' | 'topic' | 'users'> &
  Partial<Pick<ChannelState, 'id' | 'topic' | 'users'>> & {
    unread?: number;
  };

export type BufferInput = Omit<BufferState, 'id' | 'unread' | 'priorityUnread' | 'lastReadTs' | 'lastReadMessageId'> &
  Partial<Pick<BufferState, 'id' | 'unread' | 'priorityUnread' | 'lastReadTs' | 'lastReadMessageId'>> & {
    isOpen?: boolean;
  };

export type FriendInput = Omit<FriendState, 'id'> & Partial<Pick<FriendState, 'id'>>;

export type MutedNickInput = Omit<MutedNickState, 'id' | 'identity'> &
  Partial<Pick<MutedNickState, 'id' | 'identity'>>;

export type NickEmojiInput = Omit<NickEmojiState, 'id' | 'identity'> &
  Partial<Pick<NickEmojiState, 'id' | 'identity'>>;

export type MessageInput = {
  id: string;
  networkId: string;
  target: string;
  nick: string | null;
  senderIdentity?: NetworkUserIdentity | null;
  ircCloudAvatarId?: string | null;
  speakerRole?: SpeakerRole;
  speakerNick?: string | null;
  attributionSource?: SpeakerAttributionSource;
  attributionConfidence?: SpeakerAttributionConfidence;
  importBatchId?: string | null;
  delivery?: MessageDelivery;
  body: string;
  kind: AppSnapshot['messages'][number]['kind'];
  self: boolean;
  historical?: boolean;
  ts: number;
};

export type MessageAttributionUpdate = {
  id: string;
  speakerRole: SpeakerRole;
  speakerNick: string | null;
  attributionSource: SpeakerAttributionSource;
  attributionConfidence: SpeakerAttributionConfidence;
  importBatchId?: string | null;
  self: boolean;
};

export type MessagePage = {
  messages: AppSnapshot['messages'];
  hasMore: boolean;
};

export type MessageSearchPage = MessagePage;

export type MessageWindowPage = MessagePage & {
  hasNewer: boolean;
};

export type MessageSearchFilters = {
  fromTs?: number;
  toTs?: number;
  beforeMessageId?: string;
  bufferId?: string;
  networkId?: string;
  target?: string;
};

export type StorageSnapshotSource = {
  listBuffers(networkId?: string): BufferState[];
  listChannels(networkId?: string): ChannelState[];
  listFriends(): FriendState[];
  listMutedNicks(networkId?: string): MutedNickState[];
  listNetworks(): StoredNetworkProfile[];
  listNickEmojis(networkId?: string): NickEmojiState[];
  listRecentMessages(limit?: number): AppSnapshot['messages'];
  listRecentMessagesForBufferIds(bufferIds: readonly string[], limit: number, totalLimit: number): AppSnapshot['messages'];
  getPreferences(): AppSnapshot['preferences'];
  isLegacyBrowserImportPending(): boolean;
  listDrafts(): AppSnapshot['drafts'];
  listAvatarOverrides(): AppSnapshot['userAvatarOverrides'];
};

export type ChannelUsers = ChannelUserState[];
