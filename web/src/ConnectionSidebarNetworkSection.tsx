import { Hash, MessageSquareMore, Plug, Unplug, X } from 'lucide-react';
import type { PresenceStatus } from '../../shared/protocol-chat.js';
import { cn } from '@/lib/utils.js';
import { resolveBufferActivityState } from './transcript/unread-state.js';
import { ConnectionSidebarBufferRow } from './ConnectionSidebarBufferRow.js';
import { ConnectionSidebarServerIcon } from './ConnectionSidebarServerIcon.js';
import { ConnectionSidebarPendingChannelRow } from './ConnectionSidebarPendingChannelRow.js';
import {
	connectionSidebarLabelClass,
	connectionSidebarRowClass,
} from './connection-sidebar-label-class.js';
import { connectionControl, type SidebarConnectionView } from './connection-sidebar-view.js';
import type { ConnectionSidebarProps } from './connection-sidebar-types.js';
import { findNickEmoji } from './nick-emoji-utils.js';
import type { NetworkRuntimeState } from './workspace.js';

type QueryPresenceDisplay = PresenceStatus | 'pending';

type ConnectionSidebarNetworkSectionProps = {
	connection: SidebarConnectionView;
	index: number;
	showMedia?: boolean;
	nickEmojis: ConnectionSidebarProps['nickEmojis'];
	queryPresence: Record<string, PresenceStatus>;
	onSelectNetwork: ConnectionSidebarProps['onSelectNetwork'];
	onSelectBuffer: ConnectionSidebarProps['onSelectBuffer'];
	onSelectPendingChannel: ConnectionSidebarProps['onSelectPendingChannel'];
	onReconnectNetwork: ConnectionSidebarProps['onReconnectNetwork'];
	onDisconnectNetwork: ConnectionSidebarProps['onDisconnectNetwork'];
	onCloseConnection: ConnectionSidebarProps['onCloseConnection'];
	onCloseChannel: ConnectionSidebarProps['onCloseChannel'];
	onCloseBuffer: ConnectionSidebarProps['onCloseBuffer'];
	variant?: 'default' | 'server-switcher';
};

export function ConnectionSidebarNetworkSection(
	props: ConnectionSidebarNetworkSectionProps,
) {
	const { connection } = props;
	const control = connectionControl(connection.runtime, 'Reconnect');
	const serverActivity = resolveBufferActivityState(connection.serverBuffer);
	const userAvatarsVisible = props.showMedia !== false;
	const channelBuffers = connection.childBuffers.filter(
		({ buffer }) => buffer.kind === 'channel',
	);
	const queryBuffers = connection.childBuffers.filter(
		({ buffer }) => buffer.kind === 'query',
	);

	return (
		<section
			className={cn(
				'space-y-1',
				props.index > 0 && 'border-t border-white/6 pt-1.5',
			)}
		>
			{props.variant === 'server-switcher' ? null : <div
				className={connectionSidebarRowClass(serverActivity, {
					selected: connection.selectedServer,
				})}
			>
				<button
					className="flex min-w-0 flex-1 items-center gap-2 rounded-sm px-2.5 py-2 text-left outline-none focus-visible:ring-1 focus-visible:ring-primary/45"
					onClick={() => props.onSelectNetwork(connection.network)}
					aria-label={
						serverActivity.hasUnread
							? `Open ${connection.labelParts.name} (unread)`
							: `Open ${connection.labelParts.name}`
					}
				>
					<span className="relative flex size-4 shrink-0 items-center justify-center">
						<ConnectionSidebarServerIcon
							className="size-3.5"
							iconUrl={null}
							runtime={connection.runtime}
						/>
						{serverActivity.hasUnread ? (
							<span
								aria-hidden
								className={cn(
									'absolute -bottom-0.5 -right-0.5 rounded-full shadow-[0_0_0_2px_rgba(8,8,10,0.95)]',
									unreadBadgeTone(serverActivity),
								)}
							/>
						) : null}
					</span>
					<div className="min-w-0 flex-1">
						<div className="flex min-w-0 flex-1 items-center gap-2">
							<span
								className={cn(
									connectionSidebarLabelClass(serverActivity, {
										selected: connection.selectedServer,
										variant: 'network',
									}),
									'block min-w-0 flex-1',
								)}
							>
								{connection.labelParts.name}
							</span>
						</div>
					</div>
				</button>
				<div className="pointer-events-none flex shrink-0 items-center gap-0.5 px-1 opacity-0 transition-opacity duration-150 group-hover:pointer-events-auto group-hover:opacity-100 group-focus-within:pointer-events-auto group-focus-within:opacity-100">
						<button
							className="rounded-sm p-1.5 text-muted-foreground transition-colors hover:bg-white/8 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary/45 disabled:pointer-events-none disabled:opacity-50"
							onClick={() =>
								control.kind !== 'connect'
									? props.onDisconnectNetwork(
											connection.network.id,
										)
									: props.onReconnectNetwork(connection.network)
							}
							aria-label={`${control.label} ${connection.label}`}
						>
							{control.kind === 'cancel' ? <X className="size-3" /> : connection.runtime?.phase === 'connected' ? (
								<Unplug className="size-3" />
							) : (
								<Plug
									className={cn(
										'size-3',
									)}
								/>
							)}
						</button>
						<button
							className="rounded-sm p-1.5 text-muted-foreground transition-colors hover:bg-white/8 hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary/45"
							onClick={() =>
								props.onCloseConnection(connection.network)
							}
							aria-label={`Close ${connection.label}`}
						>
							<X className="size-3" />
						</button>
				</div>
			</div>}
			{connection.childBuffers.length > 0 || connection.pendingChannels.length > 0 ? (
				<div
					className={cn(
						'min-w-0',
						props.variant === 'server-switcher'
							? 'w-full'
							: 'ml-3 border-l border-white/7 pl-2',
					)}
				>
					<SidebarBufferGroup label="Channels">
						{channelBuffers.map(({ buffer, selected, sendUnconfirmed }) => (
							<ConnectionSidebarBufferRow
								key={buffer.id}
								buffer={buffer}
								dimmed={connection.childBuffersDimmed}
								selected={selected}
								sendUnconfirmed={sendUnconfirmed}
								icon={Hash}
								presence={null}
								userAvatarsVisible={userAvatarsVisible}
								onSelect={() => props.onSelectBuffer(buffer)}
								onClose={() =>
									props.onCloseChannel(
										connection.network.id,
										buffer.target,
									)
								}
								/>
						))}
						{connection.pendingChannels.map(
							({ pendingChannel, selected }) => (
								<ConnectionSidebarPendingChannelRow
									key={`${pendingChannel.networkId}:${pendingChannel.channel}`}
									pendingChannel={pendingChannel}
									selected={selected}
									onSelect={() =>
										props.onSelectPendingChannel(
											pendingChannel.networkId,
											pendingChannel.channel,
										)
									}
								/>
							),
						)}
					</SidebarBufferGroup>
					{queryBuffers.length > 0 ? (
						<SidebarBufferGroup label="Direct messages" className="mt-4">
							{queryBuffers.map(({ buffer, selected, sendUnconfirmed }) => (
								<ConnectionSidebarBufferRow
								key={buffer.id}
								buffer={buffer}
								dimmed={connection.childBuffersDimmed}
								selected={selected}
								sendUnconfirmed={sendUnconfirmed}
								icon={MessageSquareMore}
								presence={resolveQueryPresence(
									connection.runtime,
									props.queryPresence,
									buffer.id,
								)}
								userAvatarsVisible={userAvatarsVisible}
								emoji={
									findNickEmoji(
										props.nickEmojis,
										connection.network.id,
										buffer.target,
									)?.emoji ?? null
								}
								onSelect={() => props.onSelectBuffer(buffer)}
								onClose={() => props.onCloseBuffer(buffer)}
							/>
							))}
						</SidebarBufferGroup>
					) : null}
				</div>
			) : null}
		</section>
	);
}

function SidebarBufferGroup(props: {
	children: React.ReactNode;
	className?: string;
	label: string;
}) {
	return (
		<section className={props.className}>
			<h2 className="mb-1.5 px-2.5 text-[11px] font-medium uppercase tracking-[0.1em] text-muted-foreground">
				{props.label}
			</h2>
			<div className="space-y-0.5">{props.children}</div>
		</section>
	);
}

const resolveQueryPresence = (
	runtime: NetworkRuntimeState | null,
	queryPresence: Record<string, PresenceStatus>,
	bufferId: string,
) : QueryPresenceDisplay | null => {
	if (!(bufferId in queryPresence)) {
		return runtime?.phase === 'connected' ? 'pending' : null;
	}
	return queryPresence[bufferId] ?? null;
};

const unreadBadgeTone = (activity: { priority: boolean }) =>
	activity.priority
		? 'size-2.5 bg-primary ring-2 ring-primary/25'
		: 'size-2 bg-primary/70';
