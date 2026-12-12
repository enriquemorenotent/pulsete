import { useEffect, useId, useLayoutEffect, useRef, type ReactNode } from 'react';
import { maxDraftCharacters } from '../../shared/protocol-preferences.js';
import { SendHorizonal, Terminal } from 'lucide-react';
import { Button } from '@/components/ui/button.js';
import { Input } from '@/components/ui/input.js';
import { cn } from '@/lib/utils.js';
import {
  getComposerCompletionResult,
  type ComposerCompletionDirection,
  type ComposerCompletionSession,
} from './composer-completion.js';
import { resolveChatPaneComposerPrompt } from './chat-pane-composer-prompt.js';
import type { ComposerMode } from './workspace-types.js';

type ChatPaneComposerKeyEvent = {
  key: string;
  shiftKey: boolean;
  altKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  nativeEvent: {
    isComposing?: boolean;
  };
};

export const getChatPaneComposerKeyAction = (
  event: ChatPaneComposerKeyEvent,
  draft: string,
): 'recall-older' | 'recall-newer' | 'retain-focus' | 'send' | null => {
  if (event.key === 'ArrowUp' && !event.altKey && !event.ctrlKey && !event.metaKey) {
    return 'recall-older';
  }
  if (event.key === 'ArrowDown' && !event.altKey && !event.ctrlKey && !event.metaKey) {
    return 'recall-newer';
  }
  if (event.key === 'Tab' && !event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey && draft.length > 0) {
    return 'retain-focus';
  }
  if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
    return 'send';
  }
  return null;
};

export const shouldAutoFocusChatPaneComposer = (
  previousContextKey: string | null,
  nextContextKey: string | null,
) => !!nextContextKey && previousContextKey !== nextContextKey;

export const shouldFocusChatPaneComposerFromRequest = (
  previousRequestId: number,
  nextRequestId: number,
) => previousRequestId !== nextRequestId;

export type DraftNavigation = { count: number; position: number; selectedId?: string };

type ChatPaneComposerProps = {
  draft: string;
  draftNavigation?: DraftNavigation;
  replySuggestion?: string | null;
  sendFile?: ReactNode;
  onDismissReplySuggestion?: () => void;
  onTakeReplySuggestion?: (displayed: string) => boolean;
  mode: ComposerMode;
  disabled?: boolean;
  placeholder: string;
  disabledPlaceholder?: string;
  focusContextKey?: string | null;
  focusRequestId?: number;
  completionEnabled?: boolean;
  completionContextKey?: string | null;
  completionCandidates?: string[];
  completionCommandCandidates?: string[];
  onDraftChange: (value: string) => void;
  onRecallOlderDraft: () => void;
  onRecallNewerDraft: () => void;
  onSend: () => Promise<boolean>;
};

export function ChatPaneComposer(props: ChatPaneComposerProps) {
  const inputRef = useRef<HTMLInputElement | null>(null);
  const completionSessionRef = useRef<ComposerCompletionSession | null>(null);
  const pendingSelectionRef = useRef<{ start: number; end: number } | null>(null);
  const previousFocusContextKeyRef = useRef<string | null>(props.focusContextKey ?? null);
  const previousFocusRequestIdRef = useRef(props.focusRequestId ?? 0);
  const prompt = resolveChatPaneComposerPrompt({ mode: props.mode });
  const suggestionId = useId();
  const suggestion = !props.disabled && props.mode === 'normal' && props.draft === ''
    ? props.replySuggestion
    : null;

  useEffect(() => {
    completionSessionRef.current = null;
  }, [props.completionCandidates, props.completionCommandCandidates, props.completionContextKey]);

  useEffect(() => {
    const nextFocusContextKey = props.focusContextKey ?? null;
    const previousFocusContextKey = previousFocusContextKeyRef.current;
    previousFocusContextKeyRef.current = nextFocusContextKey;
    if (!shouldAutoFocusChatPaneComposer(previousFocusContextKey, nextFocusContextKey)) {
      return;
    }
    focusInputAtEnd(inputRef.current);
  }, [props.disabled, props.focusContextKey]);

  useEffect(() => {
    const nextFocusRequestId = props.focusRequestId ?? 0;
    const previousFocusRequestId = previousFocusRequestIdRef.current;
    previousFocusRequestIdRef.current = nextFocusRequestId;
    if (!shouldFocusChatPaneComposerFromRequest(previousFocusRequestId, nextFocusRequestId)) {
      return;
    }
    focusInputAtEnd(inputRef.current);
  }, [props.disabled, props.focusRequestId]);

  useLayoutEffect(() => {
    const pendingSelection = pendingSelectionRef.current;
    if (!pendingSelection || !inputRef.current) {
      return;
    }
    inputRef.current.setSelectionRange(pendingSelection.start, pendingSelection.end);
    pendingSelectionRef.current = null;
  }, [props.draft]);

  const handleCompletionKey = (
    direction: ComposerCompletionDirection,
    selectionStart: number | null,
    selectionEnd: number | null,
  ) => {
    const completionContextKey = props.completionContextKey;
    if (!completionContextKey) {
      completionSessionRef.current = null;
      return;
    }
    const result = getComposerCompletionResult({
      candidates: props.completionCandidates ?? [],
      commandCandidates: props.completionCommandCandidates ?? [],
      contextKey: completionContextKey,
      direction,
      draft: props.draft,
      selectionStart,
      selectionEnd,
      session: completionSessionRef.current,
    });
    completionSessionRef.current = result?.session ?? null;
    if (!result) {
      pendingSelectionRef.current = null;
      return;
    }
    pendingSelectionRef.current = {
      start: result.selectionStart,
      end: result.selectionEnd,
    };
    props.onDraftChange(result.draft);
  };

  const navigation = props.draftNavigation;
  useEffect(() => {
    if (navigation?.selectedId) focusInputAtEnd(inputRef.current);
  }, [navigation?.selectedId]);
  const switchDraft = (recall: () => void) => {
    completionSessionRef.current = null;
    props.onDismissReplySuggestion?.();
    recall();
    inputRef.current?.focus();
  };
  return (
    <footer className={cn('flex shrink-0 items-center gap-2 border-t border-border bg-[#171c25] px-5 py-4',
      navigation && 'flex-wrap')}>
      {navigation ? (
        <div className="flex w-full shrink-0 items-center gap-3 text-xs text-muted-foreground">
          <span>{navigation.position === 0 ? 'Main draft' : navigation.count === 1
            ? 'Recovered draft' : `Recovered draft ${navigation.position} of ${navigation.count}`}</span>
          {navigation.position < navigation.count ? (
            <button type="button" className="text-sky-300 hover:underline"
              onClick={() => switchDraft(props.onRecallOlderDraft)}>
              ↑ {navigation.position ? 'Older draft' : 'View recovered draft'}
            </button>
          ) : null}
          {navigation.position > 0 ? (
            <button type="button" className="text-sky-300 hover:underline"
              onClick={() => switchDraft(props.onRecallNewerDraft)}>
              ↓ {navigation.position === 1 ? 'Back to main draft' : 'Newer draft'}
            </button>
          ) : null}
        </div>
      ) : null}
      {prompt.prefixSymbol ? (
        <div
          className="flex h-10 min-w-9 shrink-0 items-center justify-center rounded-lg bg-amber-300/12 px-2 font-mono text-[12px] font-semibold text-amber-300 ring-1 ring-inset ring-amber-300/20"
          aria-hidden="true"
        >
          {prompt.prefixSymbol}
        </div>
      ) : null}
      {props.sendFile}
      <div className="relative min-w-0 flex-1">
        <Input
          ref={inputRef}
          value={props.draft}
          maxLength={maxDraftCharacters}
          disabled={props.disabled && !navigation?.selectedId}
          className={cn(
            'h-10 w-full min-w-0 border-[#2a2e34] bg-[#283140] px-3 hover:border-white/15 focus-visible:border-ring/60',
            prompt.variant === 'commands' && 'border-amber-300/15 bg-amber-400/[0.045]'
          )}
          onBlur={() => {
            completionSessionRef.current = null;
            pendingSelectionRef.current = null;
          }}
          onChange={(event) => {
            completionSessionRef.current = null;
            pendingSelectionRef.current = null;
            props.onDismissReplySuggestion?.();
            props.onDraftChange(event.target.value);
          }}
          onKeyDown={(event) => {
            if (suggestion && !event.nativeEvent.isComposing && !event.shiftKey && !event.altKey
              && !event.ctrlKey && !event.metaKey && (event.key === 'Tab' || event.key === 'Escape')) {
              event.preventDefault();
              if (event.key === 'Escape') props.onDismissReplySuggestion?.();
              else if (props.onTakeReplySuggestion?.(suggestion)) {
                completionSessionRef.current = null;
                pendingSelectionRef.current = { start: suggestion.length, end: suggestion.length };
                props.onDraftChange(suggestion);
              }
              return;
            }
            if (
              props.completionEnabled
              && event.key === 'Tab'
              && !event.altKey
              && !event.ctrlKey
              && !event.metaKey
              && !event.nativeEvent.isComposing
            ) {
              event.preventDefault();
              handleCompletionKey(
                event.shiftKey ? 'backward' : 'forward',
                event.currentTarget.selectionStart,
                event.currentTarget.selectionEnd,
              );
              return;
            }
            const action = getChatPaneComposerKeyAction(event, props.draft);
            if (!action) {
              return;
            }
            event.preventDefault();
            if (action === 'recall-older') {
              switchDraft(props.onRecallOlderDraft);
              return;
            }
            if (action === 'recall-newer') {
              switchDraft(props.onRecallNewerDraft);
              return;
            }
            if (action === 'send' && !props.disabled) {
              void props.onSend();
            }
          }}
          aria-label={prompt.variant === 'commands' ? 'Server command' : 'Message'}
          aria-describedby={suggestion ? suggestionId : undefined}
          placeholder={suggestion ? '' : props.disabled ? props.disabledPlaceholder ?? 'Reconnect to send messages' : props.placeholder}
        />
        {suggestion ? (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-0 flex items-center gap-2 px-3 text-sm text-muted-foreground"
          >
            <span className="min-w-0 flex-1 truncate">{suggestion}</span>
            <kbd className="shrink-0 rounded border border-white/15 px-1.5 py-0.5 text-xs">Tab</kbd>
          </div>
        ) : null}
        <span id={suggestionId} role="status" className="sr-only">
          {suggestion ? `Suggested reply: ${suggestion}. Press Tab to accept or Escape to dismiss.` : ''}
        </span>
      </div>
      <Button
        size="sm"
        variant={prompt.variant === 'commands' ? 'secondary' : 'default'}
        className="h-10 shrink-0 px-3"
        disabled={props.disabled}
        onClick={() => void props.onSend()}
      >
        {prompt.actionIcon === 'terminal' ? <Terminal /> : <SendHorizonal />}
        {prompt.actionLabel}
      </Button>
    </footer>
  );
}

function focusInputAtEnd(input: HTMLInputElement | null) {
  if (!input || input.disabled) {
    return;
  }
  input.focus({ preventScroll: true });
  const caret = input.value.length;
  input.setSelectionRange(caret, caret);
}
