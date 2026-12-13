import { stateRevisionSchema } from './protocol-sync.js';
import { z } from 'zod';
import { dccStateSchema } from './dcc.js';
import { appSnapshotSchema } from './protocol-app.js';
import {
  bufferSchema,
  channelListEntrySchema,
  channelSchema,
  channelUserSchema,
  chatMessageSchema,
  friendSchema,
  mutedNickSchema,
  networkRuntimeStateSchema,
  networkSchema,
  nickEmojiSchema,
  pendingChannelSchema,
  presenceStatusSchema,
} from './protocol-chat.js';
import { networkUserIdentitySchema } from './user-identity.js';
import {
  bufferDraftSchema,
  userAvatarOverrideSchema,
  workspacePreferencesSchema,
} from './protocol-preferences.js';

export const clientMessageLimitBytes = 64 * 1024;

const baseClientSchema = z.object({
  type: z.string(),
});

const baseServerSchema = baseClientSchema.extend({
  mutationId: z.string().optional(),
  inboxUnread: z.number().int().nonnegative().optional(),
  sync: stateRevisionSchema.optional(),
});

export const clientMessageSchema = z.discriminatedUnion('type', [
  baseClientSchema.extend({ type: z.literal('state.sync') }),
  baseClientSchema.extend({ type: z.literal('session.select'), bufferId: z.string().min(1) }),
  baseClientSchema.extend({ type: z.literal('network.available') }),
  baseClientSchema.extend({ type: z.literal('network.connect'), networkId: z.string() }),
  baseClientSchema.extend({ type: z.literal('network.disconnect'), networkId: z.string() }),
  baseClientSchema.extend({
    type: z.literal('channel.join'),
    networkId: z.string(),
    channel: z.string(),
    sourceBufferId: z.string().optional(),
  }),
  baseClientSchema.extend({
    type: z.literal('channel.part'),
    networkId: z.string(),
    channel: z.string(),
    sourceBufferId: z.string().optional(),
  }),
  baseClientSchema.extend({
    type: z.literal('query.open'),
    networkId: z.string(),
    target: z.string(),
    peerIdentity: networkUserIdentitySchema.nullable().optional(),
  }),
  baseClientSchema.extend({
    type: z.literal('message.send'),
    networkId: z.string(),
    target: z.string(),
    body: z.string(),
    kind: z.enum(['message', 'action']).default('message'),
    sourceBufferId: z.string().optional(),
  }),
  baseClientSchema.extend({
    type: z.literal('message.resolve'),
    bufferId: z.string().min(1),
    id: z.string().uuid(),
    action: z.enum(['retry', 'edit', 'dismiss']),
  }),
  baseClientSchema.extend({
    type: z.literal('raw.send'),
    networkId: z.string(),
    raw: z.string(),
    sourceBufferId: z.string().optional(),
  }),
  baseClientSchema.extend({ type: z.literal('channel.list.request'), networkId: z.string() }),
  baseClientSchema.extend({ type: z.literal('channel.list.cancel'), networkId: z.string() }),
]);
export type ClientMessage = z.infer<typeof clientMessageSchema>;

export const serverMessageSchema = z.discriminatedUnion('type', [
  baseServerSchema.extend({ type: z.literal('state.ready'), snapshot: appSnapshotSchema }),
  baseServerSchema.extend({ type: z.literal('dcc.updated'), dcc: dccStateSchema }),
  baseServerSchema.extend({
    type: z.literal('network.state'),
    networkId: z.string(),
    ...networkRuntimeStateSchema.shape,
  }),
  baseServerSchema.extend({ type: z.literal('network.remove'), networkId: z.string() }),
  baseServerSchema.extend({ type: z.literal('network.upsert'), network: networkSchema }),
  baseServerSchema.extend({ type: z.literal('friend.upsert'), friend: friendSchema }),
  baseServerSchema.extend({ type: z.literal('friend.remove'), friendId: z.string() }),
  baseServerSchema.extend({ type: z.literal('muted-nick.upsert'), mutedNick: mutedNickSchema }),
  baseServerSchema.extend({ type: z.literal('muted-nick.remove'), mutedNickId: z.string() }),
  baseServerSchema.extend({ type: z.literal('nick-emoji.upsert'), nickEmoji: nickEmojiSchema }),
  baseServerSchema.extend({ type: z.literal('nick-emoji.remove'), nickEmojiId: z.string() }),
  baseServerSchema.extend({
    type: z.literal('preferences.updated'),
    preferences: workspacePreferencesSchema,
  }),
  baseServerSchema.extend({
    type: z.literal('avatar-override.upsert'),
    avatarOverride: userAvatarOverrideSchema,
  }),
  baseServerSchema.extend({
    type: z.literal('avatar-override.remove'),
    avatarOverrideId: z.string(),
  }),
  baseServerSchema.extend({ type: z.literal('draft.upsert'), draft: bufferDraftSchema }),
  baseServerSchema.extend({ type: z.literal('draft.remove'), bufferId: z.string() }),
  baseServerSchema.extend({ type: z.literal('browser-storage-import.completed') }),
  baseServerSchema.extend({
    type: z.literal('friend.presence'),
    onlineSince: z.number().optional(),
    friendId: z.string(),
    presence: presenceStatusSchema,
  }),
  baseServerSchema.extend({
    type: z.literal('query.presence'),
    bufferId: z.string(),
    presence: presenceStatusSchema,
  }),
  baseServerSchema.extend({
    type: z.literal('buffer.upsert'),
    buffer: bufferSchema,
    onlyIfOpen: z.boolean().optional(),
  }),
  baseServerSchema.extend({
    type: z.literal('buffer.remove'),
    networkId: z.string(),
    bufferId: z.string(),
    replacementBufferId: z.string().optional(),
  }),
  baseServerSchema.extend({ type: z.literal('channel.snapshot'), channel: channelSchema }),
  baseServerSchema.extend({ type: z.literal('channel.pending'), pendingChannel: pendingChannelSchema }),
  baseServerSchema.extend({
    type: z.literal('channel.pending.remove'),
    networkId: z.string(),
    channel: z.string(),
  }),
  baseServerSchema.extend({
    type: z.literal('channel.list.started'),
    networkId: z.string(),
    requestId: z.string(),
  }),
  baseServerSchema.extend({
    type: z.literal('channel.list.entry'),
    networkId: z.string(),
    requestId: z.string(),
    entry: channelListEntrySchema,
  }),
  baseServerSchema.extend({
    type: z.literal('channel.list.entries'),
    networkId: z.string(),
    requestId: z.string(),
    entries: z.array(channelListEntrySchema),
  }),
  baseServerSchema.extend({
    type: z.literal('channel.list.completed'),
    networkId: z.string(),
    requestId: z.string(),
    totalEntries: z.number().int().nonnegative().optional(),
    truncated: z.boolean().optional(),
  }),
  baseServerSchema.extend({
    type: z.literal('channel.list.failed'),
    networkId: z.string(),
    requestId: z.string(),
    message: z.string(),
  }),
  baseServerSchema.extend({
    type: z.literal('message.append'),
    message: chatMessageSchema,
    outgoingId: z.string().uuid().optional(),
    arrival: z.object({ buffer: bufferSchema }).optional(),
  }),
  baseServerSchema.extend({ type: z.literal('message.upsert'), message: chatMessageSchema }),
  baseServerSchema.extend({ type: z.literal('message.pin.updated'), message: chatMessageSchema }),
  baseServerSchema.extend({
    type: z.literal('message.remove'),
    cleared: z.literal(true).optional(),
    bufferId: z.string().optional(),
    networkId: z.string(),
    target: z.string(),
    messageIds: z.array(z.string()),
  }),
  baseServerSchema.extend({
    type: z.literal('presence.update'),
    networkId: z.string(),
    channel: z.string(),
    users: z.array(channelUserSchema),
  }),
  baseServerSchema.extend({
    type: z.literal('notice'),
    networkId: z.string().nullable(),
    message: z.string(),
  }),
  baseServerSchema.extend({
    type: z.literal('error'),
    networkId: z.string().nullable(),
    message: z.string(),
    retryDraft: z.object({ bufferId: z.string(), body: z.string() }).optional(),
  }),
]);
export type ServerMessage = z.infer<typeof serverMessageSchema>;

export const encode = (message: ClientMessage | ServerMessage) => JSON.stringify(message);
export const decodeClient = (payload: string) => clientMessageSchema.parse(JSON.parse(payload));
export const decodeServer = (payload: string) => serverMessageSchema.parse(JSON.parse(payload));

// An eligible live arrival, separate from history and unread-count changes.
export type MessageArrival = {
  message: z.infer<typeof chatMessageSchema>;
  buffer: z.infer<typeof bufferSchema>;
};
