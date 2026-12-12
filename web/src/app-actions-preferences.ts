import type { WorkspacePreferencesPatch } from '../../shared/protocol-preferences.js';
import type { NetworkUserIdentity } from '../../shared/user-identity.js';
import type { AppActionContext } from './app-actions-types.js';
import { api } from './client.js';
import { createAppMutationExecutor } from './app-mutation.js';
import { ApiRequestError } from './api-request.js';
import type { SaveResult } from './autosave-queue.js';

type PreferenceActionParams = Pick<AppActionContext, 'applyServerMessages' | 'updateBanner'>;

export const createPreferenceActions = ({
  applyServerMessages,
  updateBanner,
}: PreferenceActionParams) => {
  const executeMutation = createAppMutationExecutor({ applyServerMessages, updateBanner });
  return {
    updatePreferences: (patch: WorkspacePreferencesPatch) => executeMutation({
      request: () => api.updatePreferences(patch),
      errorMessage: 'Could not save preferences',
      failureValue: false,
      mapResult: () => true,
    }),
    async saveDraft(bufferId: string, body: string, signal?: AbortSignal, recoveryId?: string): Promise<SaveResult> {
      try {
        const result = await api.saveDraft(bufferId, body, signal, recoveryId);
        if (!signal?.aborted) applyServerMessages(result.messages);
        return true;
      } catch (error) {
        if (signal?.aborted) return 'rejected';
        updateBanner('error', error instanceof Error ? error.message : 'Could not save draft');
        // Retrying the same invalid body or a removed conversation cannot succeed.
        return error instanceof ApiRequestError && [400, 404, 413, 422].includes(error.status)
          ? 'rejected'
          : false;
      }
    },
    saveAvatarOverride: (payload: {
      networkId: string;
      nick: string;
      identity?: NetworkUserIdentity | null;
      dataUrl?: string;
      externalUrl?: string;
    }) => executeMutation({
      request: () => api.saveAvatarOverride(payload),
      errorMessage: 'Could not save custom avatar',
      failureValue: false,
      mapResult: () => true,
    }),
    removeAvatarOverride: (id: string) => executeMutation({
      request: () => api.removeAvatarOverride(id),
      errorMessage: 'Could not remove custom avatar',
      failureValue: false,
      mapResult: () => true,
    }),
  };
};
