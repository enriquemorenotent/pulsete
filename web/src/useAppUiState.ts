import { useCallback, useRef, useState } from 'react';
import type { SocketHandle } from './client.js';
import type { MessageJump, MessageTarget } from './useMessageJump.js';

export type AppTransientUiState = {
  closeCommandPalette: () => void;
  closeLogInspector: () => void;
  closePreferences: () => void;
  commandPaletteOpen: boolean;
  didAutoOpenManagerRef: { current: boolean };
  inboxOpen: boolean;
  setInboxOpen: (open: boolean) => void;
  logInspectorOpen: boolean;
  logInspectorTarget?: MessageTarget;
  openLogInspectorAt: (item: MessageTarget) => void;
  openCommandPalette: () => void;
  openLogInspector: () => void;
  openPreferences: () => void;
  preferencesOpen: boolean;
  socketRef: { current: SocketHandle | null };
};

export type AppUiState = AppTransientUiState & {
  messageJump: MessageJump;
  hideOfflineFriends: boolean;
  toggleHideOfflineFriends: () => void;
};

export const HIDE_OFFLINE_FRIENDS_STORAGE_KEY =
  'pulsete.hideOfflineFriends';

export const parseHideOfflineFriendsPreference = (
  value: string | null,
) => value === 'true';

export function useAppUiState(): AppTransientUiState {
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [inboxOpen, setInboxOpen] = useState(false);
  const [logInspector, setLogInspector] = useState<{ target?: MessageTarget } | null>(null);
  const [preferencesOpen, setPreferencesOpen] = useState(false);
  const socketRef = useRef<SocketHandle | null>(null);
  const didAutoOpenManagerRef = useRef(false);

  const closeCommandPalette = useCallback(() => setCommandPaletteOpen(false), []);
  const closeLogInspector = useCallback(() => setLogInspector(null), []);
  const closePreferences = useCallback(() => setPreferencesOpen(false), []);
  const openCommandPalette = useCallback(() => setCommandPaletteOpen(true), []);
  const openLogInspector = useCallback(() => setLogInspector({}), []);
  const openLogInspectorAt = useCallback((target: MessageTarget) => setLogInspector({ target }), []);
  const openPreferences = useCallback(() => setPreferencesOpen(true), []);

  return {
    closeCommandPalette,
    closeLogInspector,
    closePreferences,
    commandPaletteOpen,
    didAutoOpenManagerRef,
    inboxOpen,
    setInboxOpen,
    logInspectorOpen: logInspector !== null,
    logInspectorTarget: logInspector?.target,
    openLogInspectorAt,
    openCommandPalette,
    openLogInspector,
    openPreferences,
    preferencesOpen,
    socketRef,
  };
}
