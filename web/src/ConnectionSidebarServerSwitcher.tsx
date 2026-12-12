import { AccountMediaProvider } from './account-media.js';
import { ConnectionRouteBadge, connectionRouteLabel } from './ConnectionRouteBadge.js';
import { useEffect, useMemo, useRef } from 'react';
import { ConnectionSidebarServerIcon } from './ConnectionSidebarServerIcon.js';
import { resolveNetworkServerImage } from './network-server-image.js';
import { CircleAlert, Plug, Unplug, X } from 'lucide-react';
import { ScrollArea } from '@/components/ui/scroll-area.js';
import { cn } from '@/lib/utils.js';
import { resolveBufferActivityState } from './transcript/unread-state.js';
import { ConnectionSidebarFriends } from './ConnectionSidebarFriends.js';
import { ConnectionSidebarNetworkSection } from './ConnectionSidebarNetworkSection.js';
import { ConnectionSidebarAccountMenu } from './ConnectionSidebarAccountMenu.js';
import { connectionControl, type SidebarConnectionView } from './connection-sidebar-view.js';
import type { ConnectionSidebarProps } from './connection-sidebar-types.js';
import { useWatchlistHeight } from './use-watchlist-height.js';

type ConnectionSidebarServerSwitcherProps = ConnectionSidebarProps;

export function ConnectionSidebarServerSwitcher(
  props: ConnectionSidebarServerSwitcherProps,
) {
  const activeConnection = useMemo(
    () => resolveActiveConnection(props.connections),
    [props.connections],
  );
  const watchlistLayout = useWatchlistHeight(activeConnection?.network.id);

  return (
    <section className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <div className="flex max-h-[40%] min-h-0 shrink-0 flex-col border-b border-white/5 px-3 py-3">
        <h2 className="mb-2 text-[11px] font-medium uppercase tracking-[0.1em] text-muted-foreground">Networks</h2>
        <div className="flex min-h-0 flex-col gap-1 overflow-y-auto overflow-x-hidden p-0.5" role="group" aria-label="Open networks">
          {props.connections.map((connection) => (
            <ServerSwitcherButton key={connection.network.id} connection={connection} active={connection.network.id === activeConnection?.network.id} showMedia={props.showMedia} externalAvatarsEnabled={props.externalAvatarsEnabled} onSelect={() => (props.onSwitchNetwork ?? props.onSelectNetwork)(connection.network)} />
          ))}
        </div>
      </div>
      <div ref={watchlistLayout.containerRef} className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
        <ConnectionSwitcherDetail {...props} activeConnection={activeConnection} layout={watchlistLayout} />
        <ConnectionSidebarFriends
          sectionRef={watchlistLayout.watchlistRef}
          availableHeight={watchlistLayout.availableHeight}
          friends={props.friends}
          friendOnlineSince={props.friendOnlineSince}
          friendPresence={props.friendPresence}
          hideOfflineFriends={props.hideOfflineFriends}
          nickEmojis={props.nickEmojis}
          onRemoveFriend={props.onRemoveFriend}
          onSelectFriend={props.onSelectFriend}
          onToggleHideOfflineFriends={props.onToggleHideOfflineFriends}
        />
      </div>
    </section>
  );
}

function ConnectionSwitcherDetail(props: ConnectionSidebarServerSwitcherProps & {
  activeConnection: SidebarConnectionView | null;
  layout: ReturnType<typeof useWatchlistHeight>;
}) {
  const activeConnection = props.activeConnection;
  return (
    <AccountMediaProvider network={activeConnection?.network ?? null} runtime={activeConnection?.runtime}><section className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {activeConnection ? (
        <ServerSwitcherHeader
          headerRef={props.layout.channelHeaderRef}
          connection={activeConnection}
          externalAvatarsEnabled={props.externalAvatarsEnabled}
          showMedia={props.showMedia}
          onSelectNetwork={props.onSelectNetwork}
          onReconnectNetwork={props.onReconnectNetwork}
          onDisconnectNetwork={props.onDisconnectNetwork}
          onCloseConnection={props.onCloseConnection}
        />
      ) : null}
      <ScrollArea className="min-h-0 flex-1 [&_[data-radix-scroll-area-viewport]>div]:!block [&_[data-radix-scroll-area-viewport]>div]:!min-w-0 [&_[data-radix-scroll-area-viewport]>div]:!w-full">
        <div ref={props.layout.channelContentRef} className="min-w-0 px-2.5 pb-2 pt-1">
          {props.connections.length === 0 ? (
            <div className="rounded-md bg-black/10 px-2 py-1.5 text-[12px] text-muted-foreground ring-1 ring-white/5">
              No open connections. Use Networks to connect.
            </div>
          ) : null}
          {activeConnection ? (
            <ConnectionSidebarNetworkSection
              connection={activeConnection}
              index={0}
              nickEmojis={props.nickEmojis}
              queryPresence={props.queryPresence ?? {}}
              onSelectNetwork={props.onSelectNetwork}
              onSelectBuffer={props.onSelectBuffer}
              onSelectPendingChannel={props.onSelectPendingChannel}
              onReconnectNetwork={props.onReconnectNetwork}
              onDisconnectNetwork={props.onDisconnectNetwork}
              onCloseConnection={props.onCloseConnection}
              onCloseChannel={props.onCloseChannel}
              onCloseBuffer={props.onCloseBuffer}
              showMedia={props.showMedia}
              variant="server-switcher"
            />
          ) : null}
        </div>
      </ScrollArea>
    </section></AccountMediaProvider>
  );
}

function ServerSwitcherHeader(props: {
  headerRef: React.Ref<HTMLElement>;
  connection: SidebarConnectionView;
  externalAvatarsEnabled?: boolean;
  showMedia?: ConnectionSidebarProps['showMedia'];
  onSelectNetwork: ConnectionSidebarProps['onSelectNetwork'];
  onReconnectNetwork: ConnectionSidebarProps['onReconnectNetwork'];
  onDisconnectNetwork: ConnectionSidebarProps['onDisconnectNetwork'];
  onCloseConnection: ConnectionSidebarProps['onCloseConnection'];
}) {
  const phase = props.connection.runtime?.phase ?? 'offline';
  const serverImage = props.showMedia === false ? null : resolveNetworkServerImage(props.connection.network, props.externalAvatarsEnabled === true);
  const control = connectionControl(props.connection.runtime);
  return (
    <header ref={props.headerRef} className="flex shrink-0 items-center gap-2 px-4 py-2.5">
      <button
        type="button"
        className="min-w-0 flex-1 rounded-sm text-left outline-none focus-visible:ring-1 focus-visible:ring-primary/45"
        onClick={() => props.onSelectNetwork(props.connection.network)}
        aria-label={`Open ${props.connection.labelParts.name}`}
        aria-description={`${control.status} as ${props.connection.labelParts.nick}`}
        title={props.connection.serverSendUnconfirmed ? 'Send unconfirmed' : 'Open server'}
      >
        <span className="block truncate text-[13px] font-semibold text-foreground/90">
          {props.connection.labelParts.name}
          {props.connection.serverSendUnconfirmed && <CircleAlert aria-hidden className="ml-2 inline size-3.5 text-amber-300" />}
        </span>
      </button>
      <div className="flex shrink-0 items-center gap-0.5">
        <button
          type="button"
          className={cn('flex size-7 items-center justify-center rounded-md outline-none hover:bg-white/5 focus-visible:ring-1 focus-visible:ring-primary/45', phase === 'connected' ? 'text-muted-foreground hover:text-foreground' : control.kind === 'cancel' ? 'text-amber-300' : 'text-primary hover:text-primary/80')}
          onClick={() => control.kind !== 'connect' ? props.onDisconnectNetwork(props.connection.network.id) : props.onReconnectNetwork(props.connection.network)}
          aria-label={`${control.label} ${props.connection.labelParts.name}`}
          title={control.label}
        >
          {control.kind === 'cancel' ? <X className="size-3.5" /> : phase === 'connected' ? <Unplug className="size-3.5" /> : <Plug className="size-3.5" />}
        </button>
        <ConnectionSidebarAccountMenu
          key={props.connection.network.id}
          name={props.connection.labelParts.name}
          imageUrl={serverImage?.url}
          onClose={() => props.onCloseConnection(props.connection.network)}
        />
      </div>
    </header>
  );
}

function ServerSwitcherButton(props: {
  active: boolean;
  connection: SidebarConnectionView;
  showMedia?: boolean;
  externalAvatarsEnabled?: boolean;
  onSelect: () => void;
}) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (props.active) buttonRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [props.active]);
  const activity = resolveConnectionActivity(props.connection);
  const unconfirmed = !props.active && (props.connection.serverSendUnconfirmed
    || props.connection.childBuffers.some(child => child.sendUnconfirmed));
  const { name } = props.connection.labelParts;
  const initials = [...name].slice(0, 2).join('').toUpperCase();
  const phase = props.connection.runtime?.phase ?? 'offline';
  const control = connectionControl(props.connection.runtime);
  const serverImage = props.showMedia === false ? null : resolveNetworkServerImage(props.connection.network, props.externalAvatarsEnabled === true);
  return (
    <AccountMediaProvider network={props.connection.network} runtime={props.connection.runtime}>
      <button
        ref={buttonRef}
        type="button"
        className={cn(
          'relative flex w-full min-w-0 shrink-0 items-center gap-2.5 rounded-lg p-0 text-sm ring-1 ring-inset ring-border outline-none focus-visible:ring-2 focus-visible:ring-primary',
          props.active ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:bg-white/5 hover:text-foreground',
        )}
        onClick={props.onSelect}
        aria-label={`Open ${name}${activity.hasUnread ? ' (unread)' : ''}`}
        aria-description={[control.status, unconfirmed && 'Send unconfirmed',
          connectionRouteLabel(props.connection.network, phase, props.connection.runtime?.vpnServer)].filter(Boolean).join(' · ')}
        title={`${name} · ${control.status}${unconfirmed ? ' · Send unconfirmed' : ''}`}
        aria-pressed={props.active}
      >
        <span aria-hidden className={cn(
          'relative flex size-8 shrink-0 items-center justify-center overflow-hidden rounded-lg border text-sm font-semibold',
          props.active ? 'border-primary/60 bg-primary/20 text-primary' : 'border-border bg-secondary text-foreground',
        )}>
          {serverImage ? <ConnectionSidebarServerIcon networkId={props.connection.network.id} className="absolute inset-0 size-full" iconUrl={serverImage.url} runtime={props.connection.runtime} fallbackLabel={initials} /> : initials}
          <span className={cn('absolute bottom-1 right-1 size-1.5 rounded-full ring-2 ring-background', phase === 'connected' ? 'bg-emerald-300' : control.kind === 'cancel' ? 'bg-amber-300' : 'bg-slate-500')} />
        </span>
        <span className="min-w-0 flex-1 truncate text-left text-[13px] font-semibold text-foreground">{name}</span>
        {unconfirmed && <CircleAlert aria-hidden className="mr-1.5 size-3.5 shrink-0 text-amber-300" />}
        {activity.hasUnread ? <span className="size-2 shrink-0 rounded-full bg-primary last:mr-2.5" aria-hidden /> : null}
        <ConnectionRouteBadge network={props.connection.network} phase={phase} vpnServer={props.connection.runtime?.vpnServer} embedded />
      </button>
    </AccountMediaProvider>
  );
}

const resolveActiveConnection = (
  connections: readonly SidebarConnectionView[],
) =>
  connections.find((connection) =>
    connection.selectedServer
    || connection.childBuffers.some((child) => child.selected)
    || connection.pendingChannels.some((pending) => pending.selected),
  ) ?? connections[0] ?? null;

const resolveConnectionActivity = (connection: SidebarConnectionView) => {
  const activities = [
    resolveBufferActivityState(connection.serverBuffer),
    ...connection.childBuffers.map(({ buffer }) => resolveBufferActivityState(buffer)),
  ];
  return {
    hasUnread: activities.some((activity) => activity.hasUnread),
    priority: activities.some((activity) => activity.priority),
  };
};
