import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  addContactNotificationChannel,
  addContactNotificationContact,
  canPlayContactNotificationCue,
  isContactNotificationAllowed,
  isMessageArrivalNotificationAllowed,
  removeContactNotificationChannel,
  removeContactNotificationContact,
  type ContactNotificationChannel,
  type ContactNotificationContact,
  type ContactNotificationSound,
} from './settings.js';
import type {
  ContactNotificationsController,
  ContactNotificationsInput,
} from './controller-types.js';
import {
  getAudioContextConstructor,
  getNotificationPermission,
  playCue,
  shouldShowSystemNotification,
} from './browser.js';
import {
  closeContactSystemNotification,
  showContactSystemNotification,
  type ContactSystemNotificationHandle,
} from './system-notification.js';
import { NotificationOwner } from './notification-owner.js';
import { createMessageBatches } from './message-batches.js';
export type { ContactNotificationsController } from './controller-types.js';

export function useContactNotifications(
  input: ContactNotificationsInput,
): ContactNotificationsController {
  const settings = input.settings;
  const [systemPermission, setSystemPermission] = useState<
    NotificationPermission | 'unsupported'
  >(getNotificationPermission);
  const lastPlayedAtRef = useRef(-Infinity);
  const audioContextRef = useRef<AudioContext | null>(null);
  const [notificationOwner] = useState(() => new NotificationOwner<string, ContactSystemNotificationHandle>({
    close: closeContactSystemNotification,
  }));

  useEffect(() => {
    const refreshPermission = () => {
      setSystemPermission(getNotificationPermission());
    };
    refreshPermission();
    if (typeof window === 'undefined' || typeof document === 'undefined') {
      return;
    }
    window.addEventListener('focus', refreshPermission);
    document.addEventListener('visibilitychange', refreshPermission);
    return () => {
      window.removeEventListener('focus', refreshPermission);
      document.removeEventListener('visibilitychange', refreshPermission);
    };
  }, []);

  const setEnabled = useCallback((enabled: boolean) => {
    if (settings.enabled !== enabled) {
      input.onSettingsChange({ ...settings, enabled });
    }
  }, [input.onSettingsChange, settings]);

  const setSystemEnabled = useCallback((enabled: boolean) => {
    if (settings.systemEnabled !== enabled) {
      input.onSettingsChange({ ...settings, systemEnabled: enabled });
    }
  }, [input.onSettingsChange, settings]);

  const setSound = useCallback((sound: ContactNotificationSound) => {
    if (settings.sound !== sound) {
      input.onSettingsChange({ ...settings, sound });
    }
  }, [input.onSettingsChange, settings]);

  const addChannel = useCallback((channel: ContactNotificationChannel) => {
    input.onSettingsChange(addContactNotificationChannel(settings, channel));
  }, [input.onSettingsChange, settings]);

  const addContact = useCallback((contact: ContactNotificationContact) => {
    input.onSettingsChange(addContactNotificationContact(settings, contact));
  }, [input.onSettingsChange, settings]);

  const removeChannel = useCallback((channel: ContactNotificationChannel) => {
    input.onSettingsChange(removeContactNotificationChannel(settings, channel));
  }, [input.onSettingsChange, settings]);

  const removeContact = useCallback((contact: ContactNotificationContact) => {
    input.onSettingsChange(removeContactNotificationContact(settings, contact));
  }, [input.onSettingsChange, settings]);

  const requestSystemPermission = useCallback(async () => {
    if (typeof window === 'undefined' || typeof window.Notification === 'undefined') {
      setSystemPermission('unsupported');
      return 'unsupported';
    }
    try {
      const permission = await window.Notification.requestPermission();
      setSystemPermission(permission);
      return permission;
    } catch {
      const permission = getNotificationPermission();
      setSystemPermission(permission);
      return permission;
    }
  }, []);

  const ensureAudioContext = useCallback(() => {
    const AudioContextClass = getAudioContextConstructor();
    if (!AudioContextClass) {
      return null;
    }
    try {
      audioContextRef.current ??= new AudioContextClass();
    } catch {
      // An unavailable audio device must not interrupt the arrival stream.
      return null;
    }
    return audioContextRef.current;
  }, []);

  const prime = useCallback(() => {
    const audioContext = ensureAudioContext();
    if (!audioContext) {
      return;
    }
    void audioContext.resume().catch(() => undefined);
  }, [ensureAudioContext]);

  const preview = useCallback((sound: ContactNotificationSound) => {
    const audioContext = ensureAudioContext();
    if (!audioContext) {
      return;
    }
    void playCue(audioContext, sound);
  }, [ensureAudioContext]);

  useEffect(() => () => {
    if (audioContextRef.current) {
      void audioContextRef.current.close().catch(() => undefined);
    }
    notificationOwner.closeAll();
  }, [notificationOwner]);

  const currentInput = useRef(input);
  currentInput.current = input;
  useEffect(() => {
    const batches = createMessageBatches((arrival, arrivalCount) => {
      const current = currentInput.current;
      const { buffer, message } = arrival;
      // The window or notification settings may have changed during the burst.
      if (!current.settings.systemEnabled || !shouldShowSystemNotification()
        || getNotificationPermission() !== 'granted'
        || !isContactNotificationAllowed(current.settings, buffer, message)) return;
      showContactSystemNotification({
        arrivalCount,
        avatarIconUrl: current.getAvatarIconUrl?.(buffer),
        buffer,
        iconsEnabled: current.systemNotificationIconsEnabled,
        latestMessage: message,
        networkNamesById: current.networkNamesById,
        notificationOwner,
        onSelectBuffer: () => currentInput.current.onOpenMessage(arrival),
      });
    });
    const unsubscribe = input.subscribeMessageArrivals(arrival => {
      const { settings, selectedBufferId } = currentInput.current;
      const background = shouldShowSystemNotification();
      if (!isMessageArrivalNotificationAllowed({
        arrival, settings, selectedBufferId, appVisibleAndFocused: !background,
      })) return;
      if (settings.systemEnabled && background && getNotificationPermission() === 'granted') {
        batches.add(arrival);
      }
      if (!settings.enabled) return;
      const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
      if (!canPlayContactNotificationCue(now, lastPlayedAtRef.current)) return;
      lastPlayedAtRef.current = now;
      void playCue(ensureAudioContext(), settings.sound);
    });
    return () => {
      unsubscribe();
      batches.clear();
    };
  }, [input.subscribeMessageArrivals, notificationOwner, ensureAudioContext]);

  return useMemo(() => ({
    settings,
    systemPermission,
    setEnabled,
    setSystemEnabled,
    setSound,
    addChannel,
    addContact,
    removeChannel,
    removeContact,
    preview,
    prime,
    requestSystemPermission,
  }), [
    settings, systemPermission, setEnabled, setSystemEnabled, setSound,
    addChannel, addContact, removeChannel, removeContact,
    preview, prime, requestSystemPermission,
  ]);
}
