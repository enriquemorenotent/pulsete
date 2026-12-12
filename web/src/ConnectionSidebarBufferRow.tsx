import { useEffect, useRef, type ComponentType } from 'react';
import { CircleAlert, X } from 'lucide-react';
import { ContextMenu } from 'radix-ui';
import type { BufferState, PresenceStatus } from '../../shared/protocol-chat.js';
import { cn } from '@/lib/utils.js';
import { containOverlayKeyDown } from './components/ui/overlay-keyboard.js';
import { resolveBufferActivityState } from './transcript/unread-state.js';
import {
	connectionSidebarLabelClass,
	connectionSidebarRowClass,
} from './connection-sidebar-label-class.js';
import { resolveUserAvatarTarget } from './user-avatars/override-model.js';
import { useUserAvatarOverrideUrl } from './user-avatars/query-overrides.js';
import { UserAvatar } from './user-avatars/UserAvatar.js';

type BufferPresenceDisplay = PresenceStatus | 'pending';

type ConnectionSidebarBufferRowProps = {
	buffer: BufferState;
	dimmed: boolean;
	selected: boolean;
	sendUnconfirmed?: boolean;
	icon: ComponentType<{ className?: string }>;
	presence: BufferPresenceDisplay | null;
	userAvatarsVisible?: boolean;
	emoji?: string | null;
	onSelect: () => void;
	onClose: () => void;
};

export function ConnectionSidebarBufferRow(
	props: ConnectionSidebarBufferRowProps,
) {
	const rowRef = useRef<HTMLDivElement>(null);
	useEffect(() => {
		if (props.selected) rowRef.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
	}, [props.selected, props.buffer.id]);
	const Icon = props.icon;
	const activity = resolveBufferActivityState(props.buffer);
	const avatarTarget = props.buffer.kind === 'query'
		? resolveUserAvatarTarget(props.buffer.networkId, {
				identity: props.buffer.peerIdentity,
				nick: props.buffer.target,
			})
		: null;
	const customAvatarUrl = useUserAvatarOverrideUrl(avatarTarget, {
		allowNickFallback: true,
		legacyBufferId: props.buffer.id,
	});
	const visibleCustomAvatarUrl =
		props.userAvatarsVisible === false ? null : customAvatarUrl;
	const isQuery = props.buffer.kind === 'query';
	const unreadCount = Math.max(props.buffer.unread, props.buffer.priorityUnread);

	return (
		<div
			ref={rowRef}
			className={connectionSidebarRowClass(activity, {
				dimmed: props.dimmed,
				selected: props.selected,
				variant: 'selector',
			})}
		>
			<ContextMenu.Root>
				<ContextMenu.Trigger asChild aria-haspopup="menu">
					<button
						type="button"
						className="flex min-h-9 min-w-0 flex-1 items-center gap-3 rounded-lg py-1 pl-2.5 pr-1.5 text-left outline-none focus-visible:ring-1 focus-visible:ring-primary/55"
						onClick={props.onSelect}
						aria-description={props.sendUnconfirmed ? 'Send unconfirmed' : undefined}
						title={props.sendUnconfirmed ? 'Send unconfirmed' : undefined}
						aria-label={resolveBufferAriaLabel(
							props.buffer.target,
							props.presence,
							activity.hasUnread,
						)}
					>
						<span className={cn('relative flex shrink-0 items-center justify-center', isQuery ? 'size-7' : 'size-4')}>
							{isQuery ? (
								<UserAvatar
									className={cn(
										'size-7 rounded-md text-[10px] font-semibold text-[#111318]',
										avatarTone(props.buffer.target),
									)}
									customAvatarUrl={visibleCustomAvatarUrl}
									enabled={props.userAvatarsVisible !== false}
									placeholder="initial"
									shape="square"
									showPlaceholderWhenDisabled
									user={{
										account: null,
										host: null,
										identity: props.buffer.peerIdentity,
										ircCloudAvatarId: props.buffer.ircCloudAvatarId,
										nick: props.buffer.target,
										username: null,
									}}
								/>
							) : (
								<Icon
									className={cn(
										'size-4 shrink-0',
										props.selected ? 'text-primary' : 'text-[#929aa5]',
									)}
								/>
							)}
							{activity.hasUnread ? (
								<span aria-hidden className="absolute -right-2.5 -top-1.5 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-[#3a414b] px-1 font-mono text-[9px] font-semibold leading-none text-[#dce1e6] shadow-[0_0_0_2px_#15181d]">
									{unreadCount}
								</span>
							) : null}
							{isQuery && props.presence && props.presence !== 'pending' ? (
								<span
									aria-hidden
									className={cn(
										'absolute -bottom-0.5 -right-0.5 size-2.5 rounded-full shadow-[0_0_0_2px_#15181d]',
										presenceDotTone(props.presence),
									)}
								/>
							) : null}
						</span>
						<span
							className={cn(
								connectionSidebarLabelClass(activity, {
									selected: props.selected,
								}),
								'block min-w-0 flex-1 text-[13px]',
							)}
						>
							{displayBufferTarget(props.buffer)}
							{props.emoji ? (
								<span className="ml-1 text-[12px] leading-none" aria-hidden>
									{props.emoji}
								</span>
							) : null}
						</span>
						{props.sendUnconfirmed && <CircleAlert aria-hidden className="size-3.5 shrink-0 text-amber-300" />}
					</button>
				</ContextMenu.Trigger>
				<ContextMenu.Portal>
					<ContextMenu.Content
						aria-label={`Actions for ${props.buffer.target}`}
						collisionPadding={8}
						onKeyDown={containOverlayKeyDown}
						className="z-50 min-w-32 rounded-xl border border-border bg-popover p-1 text-popover-foreground shadow-lg outline-none"
					>
						<ContextMenu.Item
							onSelect={props.onClose}
							className="flex cursor-pointer select-none items-center gap-2 rounded-lg px-2.5 py-2 text-xs outline-none data-[highlighted]:bg-accent"
						>
							<X aria-hidden className="size-3.5" />
							Close
						</ContextMenu.Item>
					</ContextMenu.Content>
				</ContextMenu.Portal>
			</ContextMenu.Root>
			<button
				type="button"
				aria-label={`Close ${props.buffer.target}`}
				onClick={props.onClose}
				className="invisible mr-1.5 flex size-6 shrink-0 items-center justify-center self-center rounded-md text-muted-foreground group-hover:visible group-focus-within:visible hover:bg-white/[0.06] hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary/45"
			>
				<X aria-hidden className="size-3.5" />
			</button>
		</div>
	);
}

const displayBufferTarget = (buffer: BufferState) =>
	buffer.kind === 'channel' ? buffer.target.replace(/^#/, '') : buffer.target;

const avatarTones = [
	'bg-[#f1a086]',
	'bg-[#e9c77f]',
	'bg-[#8fc8b9]',
	'bg-[#91add8]',
	'bg-[#b8a0cf]',
] as const;

const avatarTone = (nick: string) => {
	let hash = 0;
	for (const character of nick) {
		hash = (hash * 31 + character.charCodeAt(0)) | 0;
	}
	return avatarTones[Math.abs(hash) % avatarTones.length];
};

const presenceDotTone = (presence: BufferPresenceDisplay) => {
	if (presence === 'online') return 'bg-[#8cc9b7]';
	if (presence === 'away') return 'bg-[#e0bc68]';
	return 'bg-[#505762]';
};

const presenceLabel = (presence: BufferPresenceDisplay) =>
	presence === 'pending' ? 'checking status' : presence;

const resolveBufferAriaLabel = (
	target: string,
	presence: BufferPresenceDisplay | null,
	hasUnread: boolean,
) => {
	if (presence) {
		return hasUnread
			? `Open ${target} (${presenceLabel(presence)}, unread)`
			: `Open ${target} (${presenceLabel(presence)})`;
	}
	return hasUnread ? `Open ${target} (unread)` : `Open ${target}`;
};
