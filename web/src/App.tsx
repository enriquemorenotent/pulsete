import { createBanner, type UpdateBanner } from './banner.js';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AppEffects } from './AppEffects.js';
import { selectSelectedBufferId } from './app-selectors.js';
import { AppStoreProvider, createAppStore } from './app-store.js';
import { initialState } from './app-state.js';
import { AppBody } from './AppBody.js';
import { createComposerStore } from './composer-store.js';
import { createAiAssistantStore } from './ai-assistant-store.js';
import { createServerMessageBridge } from './server-message-bridge.js';
import { createAppActions } from './useAppActions.js';
import { useAppUiState } from './useAppUiState.js';

function App() {
  const ui = useAppUiState();
  const [store] = useState(() => createAppStore(initialState));
  const [assistantStore] = useState(createAiAssistantStore);
  useEffect(() => () => assistantStore.cancelAll(), [assistantStore]);
  const [composer] = useState(createComposerStore);
  const updateBanner = useCallback<UpdateBanner>(
    (kind, message, options) =>
      store.dispatch({
        type: 'set-banner',
        banner: createBanner(kind, message, options),
      }),
    [store],
  );
  const downloadDiagnostics = useCallback(async () => {
    const state = store.getState();
    updateBanner('notice', 'Capturing memory diagnostics...');
    try {
      const { downloadClientDiagnostics } = await import('./client-diagnostics.js');
      await downloadClientDiagnostics(state);
      updateBanner('notice', 'Memory diagnostics downloaded.');
    } catch {
      updateBanner('error', 'Could not create the memory diagnostics file.');
    }
  }, [store, updateBanner]);
  const serverMessages = useMemo(
    () => createServerMessageBridge(store, {
      onMessageArrival: store.publishMessageArrival,
      recoverRejectedDraft: composer.recoverRejectedDraft,
      requestSnapshot: () => {
        const socket = ui.socketRef.current;
        if (!socket) return false;
        try { socket.send({ type: 'state.sync' }); return true; }
        catch { return false; }
      },
    }),
    [store, composer, ui.socketRef],
  );
  const actions = useMemo(
    () =>
      createAppActions({
        applyServerMessages: serverMessages.applyMutationMessages,
        getDraft: composer.getDraft,
        getState: store.getState,
        subscribeActions: store.subscribeActions,
        batch: store.batch,
        dispatch: store.dispatch,
        socketRef: ui.socketRef,
        setDraft: (value, contextKey) =>
          composer.setDraft(
            contextKey ?? selectSelectedBufferId(store.getState()),
            value,
          ),
        recordComposerEntry: (value, contextKey) =>
          composer.recordComposerEntry(
            contextKey ?? selectSelectedBufferId(store.getState()),
            value,
          ),
        updateBanner,
      }),
    [composer, serverMessages.applyMutationMessages, store, ui.socketRef, updateBanner],
  );

  return (
    <AppStoreProvider store={store}>
      <AppEffects
        applyServerMessages={serverMessages.applyMutationMessages}
        applySocketMessage={serverMessages.applySocketMessage}
        assistantStore={assistantStore}
        composer={composer}
        saveDraft={actions.saveDraft}
        saveBufferNotes={actions.saveBufferNotes}
        ui={ui}
      />
      <AppBody
        actions={actions}
        applyServerMessages={serverMessages.applyMutationMessages}
        assistantStore={assistantStore}
        composer={composer}
        onDownloadDiagnostics={downloadDiagnostics}
        ui={ui}
      />
    </AppStoreProvider>
  );
}

export default App;
