import type { MessageInput } from './storage-types.js';

export type HistoryPosition = { through: number; nick: string };
export type HistoryTarget = {
  target: string;
  kind: 'channel' | 'query';
  id: string | null;
  ts: number | null;
};
export type HistoryPlan = { position: HistoryPosition | null; targets: HistoryTarget[] };
export type HistoryPage = {
  networkId: string;
  currentNick: string;
  altNicks: string[];
  missed: boolean;
  messages: MessageInput[];
};

// The IRC session owns the request lifetime. Storage owns deduplication and
// unread state. Only complete batches cross this boundary.
export type HistoryPersistence = {
  plan(networkId: string): HistoryPlan;
  checkpoint(networkId: string, position: HistoryPosition): void;
  /** Returns only newly stored rows, excluding overlaps with live traffic. */
  append(page: HistoryPage): readonly MessageInput[];
};
