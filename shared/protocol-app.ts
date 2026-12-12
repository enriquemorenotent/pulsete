import { stateRevisionSchema } from './protocol-sync.js';
import { z } from 'zod';
import { dccStateSchema } from './dcc.js';
import {
  bufferSchema,
  channelSchema,
  chatMessageSchema,
  friendSchema,
  mutedNickSchema,
  networkRuntimeStateSchema,
  networkSchema,
  nickEmojiSchema,
  pendingChannelSchema,
  presenceStatusSchema,
} from './protocol-chat.js';
import {
  bufferDraftSchema,
  defaultWorkspacePreferences,
  userAvatarOverrideSchema,
  workspacePreferencesSchema,
} from './protocol-preferences.js';

export const appSnapshotSchema = z.object({
  sync: stateRevisionSchema.optional(),
  inboxUnread: z.number().int().nonnegative().optional(),
  dcc: dccStateSchema.optional(),
  networks: z.array(networkSchema),
  friends: z.array(friendSchema),
  mutedNicks: z.array(mutedNickSchema).default([]),
  nickEmojis: z.array(nickEmojiSchema).default([]),
  friendOnlineSince: z.record(z.string(), z.number()).optional(),
  friendPresence: z.record(z.string(), presenceStatusSchema),
  queryPresence: z.record(z.string(), presenceStatusSchema).default({}),
  buffers: z.array(bufferSchema),
  channels: z.array(channelSchema),
  pendingChannels: z.array(pendingChannelSchema).default([]),
  messages: z.array(chatMessageSchema),
  networkStates: z.record(z.string(), networkRuntimeStateSchema),
  preferences: workspacePreferencesSchema.default(defaultWorkspacePreferences),
  resumeBufferId: z.string().min(1).optional(),
  userAvatarOverrides: z.array(userAvatarOverrideSchema).default([]),
  drafts: z.array(bufferDraftSchema).default([]),
  browserStorageImportPending: z.boolean().default(false),
});
export type AppSnapshot = z.infer<typeof appSnapshotSchema>;
