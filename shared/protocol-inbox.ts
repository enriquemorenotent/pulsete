import { z } from 'zod';
import type { ChatMessage } from './protocol-chat.js';

export const inboxTabs = ['unread', 'direct', 'mentions', 'keywords', 'saved'] as const;
export type InboxTab = typeof inboxTabs[number];
// Keep the combined view available to older clients.
export const inboxFilters = [...inboxTabs, 'all'] as const;
export type InboxFilter = typeof inboxFilters[number];
export const inboxPageSize = 40;

export type InboxCursor = { ts: number; id: string };
export type InboxQuery = { filter: InboxFilter; before?: InboxCursor; limit: number };
export type InboxItem = {
  message: ChatMessage;
  networkName: string;
  conversation: 'channel' | 'query';
  direct: boolean;
  mention: boolean;
  keyword: string | null;
};

export type InboxPage = {
  items: InboxItem[];
  next: InboxCursor | null;
  unreadCount: number;
  counts: Record<InboxTab, number>;
};

export const maxInboxKeywords = 32;
export const maxInboxKeywordLength = 64;
export const normalizeInboxKeyword = (value: string) => value.normalize().trim().replace(/\s+/gu, ' ');
export const inboxKeywordsSchema = z.array(
  z.string().transform(normalizeInboxKeyword).pipe(z.string().min(1).max(maxInboxKeywordLength)
    .regex(/^[^\u0000-\u001f\u007f]+$/u)),
).max(maxInboxKeywords).refine(
  terms => new Set(terms.map(term => term.toLowerCase())).size === terms.length,
  'Keywords must be unique',
);
