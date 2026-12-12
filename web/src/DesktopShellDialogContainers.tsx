import { memo, useMemo } from 'react';
import { NetworkEditorDialog } from './NetworkEditorDialog.js';
import { NetworkManagerDialog } from './NetworkManagerDialog.js';
import { PreferencesDialog } from './PreferencesDialog.js';
import {
  selectManagedNetworkModel,
  selectMutedNicks,
  selectPreferences,
  selectNetworkManagerState,
  selectNetworks,
  selectVisibleNetworks,
} from './app-selectors.js';
import { useAppDispatch, useAppSelector } from './app-store.js';
import { useNetworkEditorController } from './useNetworkEditorController.js';
import { useNetworkManagerController } from './useNetworkManagerController.js';
import type { AppActions } from './useAppActions.js';
import type { ContactNotificationsController } from './contact-notifications/controller.js';
import type { MediaVisibilityMode } from './media-visibility-settings.js';
import type { AppUiState } from './useAppUiState.js';

type PreferencesDialogContainerProps = {
  actions: AppActions;
  contactNotifications: ContactNotificationsController;
  externalAvatarsEnabled: boolean;
  mediaVisibilityMode: MediaVisibilityMode;
  onSetExternalAvatarsEnabled: (enabled: boolean) => void;
  onSetMediaVisibilityMode: (mode: MediaVisibilityMode) => void;
  ui: AppUiState;
};

export const PreferencesDialogContainer = memo(function PreferencesDialogContainer({
  actions,
  contactNotifications,
  externalAvatarsEnabled,
  mediaVisibilityMode,
  onSetExternalAvatarsEnabled,
  onSetMediaVisibilityMode,
  ui,
}: PreferencesDialogContainerProps) {
  const { developerMode, aiReplySuggestionsEnabled, resumeSession } = useAppSelector(selectPreferences);
  const mutedNicks = useAppSelector(selectMutedNicks);
  const networks = useAppSelector(selectNetworks);
  const model = useMemo(() => ({
    open: ui.preferencesOpen,
    resumeSession,
    onSetResumeSession: (enabled: boolean) => { void actions.updatePreferences({ resumeSession: enabled }); },
    developerMode,
    aiReplySuggestionsEnabled,
    onSetAiReplySuggestionsEnabled: (enabled: boolean) => {
      void actions.updatePreferences({ aiReplySuggestionsEnabled: enabled });
    },
    onSetDeveloperMode: (enabled: boolean) => { void actions.updatePreferences({ developerMode: enabled }); },
    contactNotifications: contactNotifications.settings,
    mediaVisibilitySettings: { mode: mediaVisibilityMode },
    userAvatarSettings: { externalAvatarsEnabled },
    mutedNicks,
    networks,
    onClose: ui.closePreferences,
    onSetContactNotificationSoundEnabled: (enabled: boolean) => {
      contactNotifications.setEnabled(enabled);
      if (enabled) {
        contactNotifications.prime();
      }
    },
    contactNotificationSystemPermission: contactNotifications.systemPermission,
    onSetContactNotificationSystemEnabled: contactNotifications.setSystemEnabled,
    onRequestContactNotificationSystemPermission:
      contactNotifications.requestSystemPermission,
    onSetContactNotificationSound: contactNotifications.setSound,
    onPreviewContactNotificationSound: contactNotifications.preview,
    onRemoveContactNotificationChannel: contactNotifications.removeChannel,
    onRemoveContactNotificationContact: contactNotifications.removeContact,
    onRemoveMutedNick: actions.removeMutedNick,
    onSetMediaVisibilityMode,
    onSetExternalAvatarsEnabled,
    onExportBackup: actions.exportBackup,
    onImportBackup: actions.importBackup,
  }), [
    resumeSession,
    aiReplySuggestionsEnabled,
    developerMode,
    actions,
    contactNotifications,
    externalAvatarsEnabled,
    mediaVisibilityMode,
    mutedNicks,
    networks,
    ui.closePreferences,
    ui.preferencesOpen,
    onSetExternalAvatarsEnabled,
    onSetMediaVisibilityMode,
  ]);
  return <PreferencesDialog {...model} />;
});

export const NetworkManagerDialogContainer = memo(function NetworkManagerDialogContainer({
  actions,
  externalAvatarsEnabled,
  showMedia,
}: {
  actions: AppActions;
  externalAvatarsEnabled: boolean;
  showMedia: boolean;
}) {
  const dispatch = useAppDispatch();
  const managedNetworkModel = useAppSelector(selectManagedNetworkModel);
  const networkManager = useAppSelector(selectNetworkManagerState);
  const visibleNetworks = useAppSelector(selectVisibleNetworks);
  const model = useNetworkManagerController({
    actions,
    dispatch,
    managedRuntime: managedNetworkModel.managedRuntime,
    managedRuntimes: managedNetworkModel.managedRuntimes,
    networkManager,
    visibleManagedNetwork: managedNetworkModel.visibleManagedNetwork,
    visibleNetworks,
  });

  return model.open ? (
    <NetworkManagerDialog
      externalAvatarsEnabled={externalAvatarsEnabled}
      serverImagesVisible={showMedia}
      networks={model.networks}
      selected={model.selected}
      runtime={model.runtime}
      runtimes={model.runtimes}
      showFavoritesOnly={model.showFavoritesOnly}
      onSelect={model.onSelect}
      onToggleFavorites={model.onToggleFavorites}
      onClose={model.onClose}
      onAdd={model.onAdd}
      onEdit={model.onEdit}
      onDuplicate={model.onDuplicate}
      onRemove={model.onRemove}
      onConnect={model.onConnect}
      onFavorite={model.onFavorite}
    />
  ) : null;
});

export const NetworkEditorDialogContainer = memo(function NetworkEditorDialogContainer({
  actions,
  externalAvatarsEnabled,
}: {
  actions: AppActions;
  externalAvatarsEnabled: boolean;
}) {
  const dispatch = useAppDispatch();
  const networks = useAppSelector(selectNetworks);
  const networkManager = useAppSelector(selectNetworkManagerState);
  const model = useNetworkEditorController({
    actions,
    dispatch,
    editor: networkManager.editor,
    mode: networkManager.mode,
  });

  return model.open ? (
    <NetworkEditorDialog
      networks={networks}
      activeTab={model.activeTab}
      externalAvatarsEnabled={externalAvatarsEnabled}
      form={{ ...model.form, hasNordVpnCredentials: model.form.hasNordVpnCredentials || networks.some(network => network.hasNordVpnCredentials) }}
      onTabChange={model.onTabChange}
      onClose={model.onClose}
      onSubmit={model.onSubmit}
      onChange={model.onChange}
    />
  ) : null;
});
