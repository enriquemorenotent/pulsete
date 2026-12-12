import { memo, type ReactNode } from 'react';
import {
  NotebookPen,
  PanelRightClose,
  Sparkles,
  Users,
  type LucideIcon,
} from 'lucide-react';
import { Button } from '@/components/ui/button.js';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs.js';
import { useAssistantReadingMode } from './assistant-reading-mode.js';
import { AiAssistantPanel } from './AiAssistantPanel.js';
import { NicklistPanel, type NicklistPanelProps } from './NicklistPanel.js';
import { QueryProfileSidebar } from './QueryProfileSidebar.js';
import { type PinnedMessagesLoadState } from './PinnedMessagesSidebar.js';
import { ServerProfileSidebar } from './ServerProfileSidebar.js';
import type { WorkspaceView } from './workspace-types.js';
import type { BufferState, ChatMessage, NetworkProfile } from '../../shared/protocol-chat.js';
import type { AiAssistantSelection } from '../../shared/protocol-ai.js';
import type { AiAssistantStoreApi } from './ai-assistant-store.js';
import type { ServerSidebarAccordionState } from './server-sidebar-accordion-state.js';

export type WorkspaceRightSidebarProps = {
  showMedia?: boolean;
  workspace: WorkspaceView;
  onReconnectNetwork?: () => Promise<boolean>;
  nicklist: Omit<NicklistPanelProps, 'channel' | 'network' | 'runtime'>;
  onCollapse?: () => void;
  assistant?: {
    buffer: BufferState | null;
    onSelectionChange?: (selection: AiAssistantSelection) => boolean | Promise<boolean>;
    onUseSuggestion: (value: string) => void;
    onOpenSource?: (bufferId: string, messageId: string) => Promise<boolean>;
    selection?: AiAssistantSelection;
    store?: AiAssistantStoreApi;
  };
  serverProfile?: {
    network: WorkspaceView['selectedNetwork'];
    onEdit: () => void;
    onSaveNotes: (
      network: NonNullable<WorkspaceView['selectedNetwork']>,
      notes: string,
    ) => Promise<NetworkProfile | null>;
    accordionState?: ServerSidebarAccordionState;
    onSetAccordionState?: (state: ServerSidebarAccordionState) => void;
  };
  queryProfile?: {
    buffer: BufferState | null;
    pinnedMessages?: ChatMessage[];
    pinnedMessagesLoadState?: PinnedMessagesLoadState;
    onJumpToPinnedMessage?: (bufferId: string, messageId: string) => Promise<boolean>;
    onRetryPinnedMessages?: () => void;
    onSaveNotes: (buffer: BufferState, notes: string) => Promise<BufferState | null>;
    onUnpinMessage?: (bufferId: string, messageId: string) => Promise<boolean>;
  };
};

const isServerProfileWorkspace = (workspace: WorkspaceView) =>
  workspace.selectedBuffer?.kind === 'server';

const isQueryProfileWorkspace = (workspace: WorkspaceView) =>
  workspace.selectedBuffer?.kind === 'query';

export const WorkspaceRightSidebar = memo(function WorkspaceRightSidebar(props: WorkspaceRightSidebarProps) {
  if (isServerProfileWorkspace(props.workspace)) {
    return (
      <ServerProfileSidebar
        network={props.serverProfile?.network ?? null}
        fallbackNetwork={props.workspace.selectedNetwork}
        runtime={props.workspace.selectedRuntime}
        onEdit={props.serverProfile?.onEdit ?? (() => undefined)}
        onSaveNotes={props.serverProfile?.onSaveNotes ?? (async () => null)}
        accordionState={props.serverProfile?.accordionState}
        onSetAccordionState={props.serverProfile?.onSetAccordionState}
        collapseControl={(
          <RightSidebarCollapseButton onCollapse={props.onCollapse ?? (() => undefined)} />
        )}
      />
    );
  }

  if (isQueryProfileWorkspace(props.workspace)) {
    const buffer = props.queryProfile?.buffer ?? props.workspace.selectedBuffer;
    return (
      <RightSidebarTabs
        key={buffer?.id}
        defaultValue="context"
        onCollapse={props.onCollapse ?? (() => undefined)}
        tabs={[
          {
            icon: NotebookPen,
            label: 'Context',
            value: 'context',
            content: (
              <QueryProfileSidebar
                buffer={buffer}
                onSaveNotes={props.queryProfile?.onSaveNotes ?? (async () => null)}
                pinned={{
                  messages: props.queryProfile?.pinnedMessages ?? [],
                  loadState: props.queryProfile?.pinnedMessagesLoadState ?? 'idle',
                  onJump: props.queryProfile?.onJumpToPinnedMessage ?? (async () => false),
                  onRetry: props.queryProfile?.onRetryPinnedMessages ?? (() => undefined),
                  onUnpin: props.queryProfile?.onUnpinMessage ?? (async () => false),
                }}
              />
            ),
          },
          {
            icon: Sparkles,
            label: 'Assistant',
            value: 'assistant',
            content: (
              <AiAssistantPanel
                buffer={props.assistant?.buffer ?? buffer}
                showMedia={props.showMedia}
                onSelectionChange={props.assistant?.onSelectionChange}
                onUseSuggestion={props.assistant?.onUseSuggestion ?? (() => undefined)}
                onOpenSource={props.assistant?.onOpenSource}
                selection={props.assistant?.selection}
                store={props.assistant?.store}
              />
            ),
          },
        ]}
      />
    );
  }

  if (props.workspace.selectedBuffer?.kind !== 'channel') {
    return null;
  }

  const runtime = props.workspace.selectedRuntime;
  const retrying = runtime?.reconnectAt !== undefined;
  const connected = runtime?.phase === 'connected';
  return (
    <RightSidebarTabs
      key={props.workspace.selectedBuffer.id}
      defaultValue="members"
      onCollapse={props.onCollapse ?? (() => undefined)}
      tabs={[
        {
          icon: Users,
          label: 'Members',
          value: 'members',
          content: (
            props.workspace.showNicklist && props.workspace.selectedChannel ? <NicklistPanel
              key={props.workspace.selectedBuffer?.id}
              network={props.workspace.selectedNetwork}
              channel={props.workspace.selectedChannel}
              runtime={props.workspace.selectedRuntime}
              onSetVoice={props.nicklist.onSetVoice}
              friends={props.nicklist.friends}
              mutedNicks={props.nicklist.mutedNicks}
              nickEmojis={props.nicklist.nickEmojis}
              contactNotificationSettings={props.nicklist.contactNotificationSettings}
              contactRuleHandlers={props.nicklist.contactRuleHandlers}
              externalAvatarsEnabled={props.nicklist.externalAvatarsEnabled}
              showMedia={props.nicklist.showMedia}
              onSaveNickEmoji={props.nicklist.onSaveNickEmoji}
              onSelectNick={props.nicklist.onSelectNick}
            /> : (
              <div className="flex h-full flex-col items-center justify-center gap-4 px-6 text-center">
                <Users className="size-12 text-muted-foreground" strokeWidth={1.5} aria-hidden />
                <h3 className="text-base font-semibold">Members are unavailable {connected ? 'until you join' : 'offline'}</h3>
                <p className="text-sm leading-6 text-muted-foreground">
                  {connected ? 'Join this channel to see who is here.'
                    : retrying ? 'The member list will return when Pulsete rejoins this channel.'
                    : 'Your conversation history is still here. Reconnect to see channel members.'}
                </p>
                {!connected && !retrying && props.onReconnectNetwork ? (
                  <Button variant="outline" onClick={() => void props.onReconnectNetwork?.()} disabled={runtime?.phase === 'connecting'}>
                    {runtime?.phase === 'connecting' ? 'Connecting…' : 'Reconnect'}
                  </Button>
                ) : null}
              </div>
            )
          ),
        },
        {
          icon: Sparkles,
          label: 'Assistant',
          value: 'assistant',
          content: (
            <AiAssistantPanel
              buffer={props.assistant?.buffer ?? props.workspace.selectedBuffer}
              showMedia={props.showMedia}
              onSelectionChange={props.assistant?.onSelectionChange}
              onUseSuggestion={props.assistant?.onUseSuggestion ?? (() => undefined)}
                onOpenSource={props.assistant?.onOpenSource}
              selection={props.assistant?.selection}
              store={props.assistant?.store}
            />
          ),
        },
      ]}
    />
  );
});

function RightSidebarTabs(props: {
  defaultValue: string;
  onCollapse: () => void;
  tabs: Array<{ content: ReactNode; icon: LucideIcon; label: string; value: string }>;
}) {
  const reading = useAssistantReadingMode();
  return (
    <Tabs onValueChange={() => reading?.setExpanded(false)} defaultValue={props.defaultValue} className="flex h-full min-h-0 flex-col bg-[#202733]">
      <div className="flex h-12 w-full shrink-0 items-stretch">
        <TabsList
          aria-label="Sidebar views"
          className="flex h-full min-w-0 flex-1 rounded-none border-0 bg-transparent p-0"
        >
          {props.tabs.map((tab) => {
            const TabIcon = tab.icon;
            return (
              <TabsTrigger
                key={tab.value}
                value={tab.value}
                aria-label={tab.label}
                title={tab.label}
                className="h-full min-w-0 flex-1 gap-2 rounded-none border-0 border-b-2 border-transparent px-2 text-muted-foreground hover:bg-white/5 hover:text-foreground data-[state=active]:border-primary data-[state=active]:bg-transparent data-[state=active]:text-primary"
              >
                <TabIcon aria-hidden className="size-4" />
                <span>{tab.label}</span>
              </TabsTrigger>
            );
          })}
        </TabsList>
        <RightSidebarCollapseButton onCollapse={props.onCollapse} />
      </div>
      {props.tabs.map((tab) => (
        <TabsContent
          key={tab.value}
          forceMount
          value={tab.value}
          className="mt-0 min-h-0 flex-1 overflow-hidden data-[state=inactive]:hidden"
        >
          {tab.content}
        </TabsContent>
      ))}
    </Tabs>
  );
}

function RightSidebarCollapseButton(props: { onCollapse: () => void }) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="hidden h-12 w-12 shrink-0 rounded-none text-muted-foreground/72 lg:inline-flex"
      aria-label="Collapse right sidebar"
      title="Collapse right sidebar"
      onClick={props.onCollapse}
    >
      <PanelRightClose className="size-4" />
    </Button>
  );
}
