import type { BannerOptions, UpdateBanner } from './banner.js';
import type { ServerMessage } from '../../shared/protocol-messages.js';
import type { ApplyServerMessages } from './app-actions-types.js';

type MutationResult = {
  messages?: readonly ServerMessage[];
};

type AppMutationExecutorOptions<TResult, TValue> = {
  request(): Promise<TResult>;
  signal?: AbortSignal;
  failureValue: TValue;
  mapResult?(result: TResult): TValue;
  onSuccess?(result: TResult): void;
  successMessage?: string | null | ((result: TResult) => string | null);
  errorMessage: string;
  formatError?(error: unknown, fallback: string): string;
  errorOptions?(error: unknown): BannerOptions | undefined;
};

type AppMutationExecutorParams = {
  applyServerMessages: ApplyServerMessages;
  updateBanner: UpdateBanner;
};

const readMutationMessages = (result: unknown): readonly ServerMessage[] => {
  if (!result || typeof result !== 'object' || !('messages' in result)) {
    return [];
  }
  const { messages } = result as MutationResult;
  return Array.isArray(messages) ? messages : [];
};

const toErrorMessage = (error: unknown, fallback: string) =>
  error instanceof Error ? error.message : fallback;

export const createAppMutationExecutor = ({
  applyServerMessages,
  updateBanner,
}: AppMutationExecutorParams) => async <TResult, TValue = TResult>({
  request,
  signal,
  failureValue,
  mapResult,
  onSuccess,
  successMessage,
  errorMessage,
  formatError = toErrorMessage,
  errorOptions,
}: AppMutationExecutorOptions<TResult, TValue>): Promise<TValue> => {
  try {
    const result = await request();
    if (signal?.aborted) return failureValue;
    applyServerMessages(readMutationMessages(result));
    onSuccess?.(result);
    const notice = typeof successMessage === 'function' ? successMessage(result) : successMessage;
    if (notice) {
      updateBanner('notice', notice);
    }
    return mapResult ? mapResult(result) : (result as TValue);
  } catch (error) {
    if (signal?.aborted) return failureValue;
    updateBanner('error', formatError(error, errorMessage), errorOptions?.(error));
    return failureValue;
  }
};
