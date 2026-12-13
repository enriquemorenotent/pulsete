import type { BufferState } from '../../../shared/protocol-chat.js';
import type { MessageArrival } from '../../../shared/protocol-messages.js';
import type {
  ContactNotificationChannel,
  ContactNotificationContact,
  ContactNotificationSettings,
  ContactNotificationSound,
} from './settings.js';

export type ContactNotificationsInput = {
  subscribeMessageArrivals: (listener: (arrival: MessageArrival) => void) => () => void;
  getAvatarIconUrl?: (buffer: BufferState) => string | null;
  networkNamesById: ReadonlyMap<string, string>;
  onOpenMessage: (arrival: MessageArrival) => void;
  selectedBufferId: string | null;
  systemNotificationIconsEnabled?: boolean;
  settings: ContactNotificationSettings;
  onSettingsChange: (settings: ContactNotificationSettings) => void;
};

export type ContactNotificationsController = {
  settings: ContactNotificationSettings;
  systemPermission: NotificationPermission | 'unsupported';
  setEnabled: (enabled: boolean) => void;
  setSystemEnabled: (enabled: boolean) => void;
  setSound: (sound: ContactNotificationSound) => void;
  addChannel: (channel: ContactNotificationChannel) => void;
  addContact: (contact: ContactNotificationContact) => void;
  removeChannel: (channel: ContactNotificationChannel) => void;
  removeContact: (contact: ContactNotificationContact) => void;
  preview: (sound: ContactNotificationSound) => void;
  prime: () => void;
  requestSystemPermission: () => Promise<NotificationPermission | 'unsupported'>;
};
