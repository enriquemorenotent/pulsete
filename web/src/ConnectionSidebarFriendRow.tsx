import { useEffect, useState } from 'react';
import { Tooltip } from 'radix-ui';
import { X } from 'lucide-react';
import type { PresenceStatus } from '../../shared/protocol-chat.js';
import { cn } from '@/lib/utils.js';
import type { ConnectionSidebarProps } from './connection-sidebar-types.js';

type FriendRowProps = {
	onlineSince?: number;
	percent?: number | null;
	emoji: string | null;
	friend: ConnectionSidebarProps['friends'][number];
	presence: PresenceStatus;
	onOpen: () => void;
	onRemove: () => void;
	onActivity?: () => void;
};

const activityBarTone = ['text-muted-foreground/65', 'text-orange-400', 'text-yellow-400', 'text-emerald-400'] as const;

export function FriendRow(props: FriendRowProps) {
	const percent = props.percent;
	const bars = percent == null || percent === 0 ? 0 : percent < 10 ? 1 : percent < 25 ? 2 : 3;
	const description = percent === undefined ? 'Activity estimate unavailable' : percent === null
		? 'Still learning · Needs 24 observed hours'
		: percent > 0 && percent < 1 ? 'Online less than 1% of observed time'
		: `Online ${Math.floor(percent)}% of observed time`;
	const openButton = (
		<button
			type="button"
			className="flex min-w-0 flex-1 items-center gap-1.5 rounded-sm px-2 py-1 text-left outline-none focus-visible:ring-1 focus-visible:ring-primary/35"
			onClick={props.onOpen}
			aria-label={`Open ${props.friend.nick} (${props.presence})`}
		>
			<span
				aria-hidden
				className={cn(
					'size-2 shrink-0 rounded-full',
					friendPresenceTone(props.presence),
				)}
			/>
			<span
				className={cn(
					'truncate text-[12px]',
					props.presence !== 'offline'
						? 'text-muted-foreground/90'
						: 'text-muted-foreground/55',
				)}
			>
				{props.friend.nick}
			</span>
			{props.emoji ? (
				<span aria-hidden className="shrink-0 text-[12px] leading-none">
					{props.emoji}
				</span>
			) : null}
		</button>
	);
	return (
		<div className="group flex items-stretch rounded-sm transition-colors hover:bg-white/[0.025] focus-within:bg-white/[0.03]">
			{props.onlineSince !== undefined && props.presence !== 'offline' ? (
				<Tooltip.Root disableHoverableContent>
					<Tooltip.Trigger asChild>{openButton}</Tooltip.Trigger>
					<Tooltip.Portal>
						<Tooltip.Content side="right" sideOffset={6} collisionPadding={8}
							className="z-50 rounded-md border border-border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-md">
							<ConnectionTime since={props.onlineSince} />
						</Tooltip.Content>
					</Tooltip.Portal>
				</Tooltip.Root>
			) : openButton}

			<button
				type="button"
				className="flex w-6 shrink-0 items-center justify-center rounded-sm text-muted-foreground/45 transition-colors hover:bg-white/[0.05] hover:text-foreground focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary/35"
				aria-label={`Remove ${props.friend.nick} from watchlist`}
				onClick={props.onRemove}
			>
				<X className="size-3" />
			</button>
			{props.onActivity && <Tooltip.Root>
				<Tooltip.Trigger asChild>
					<button type="button" className="flex w-6 shrink-0 items-center justify-center rounded-sm hover:bg-white/5 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary/35"
						aria-label={`Activity for ${props.friend.nick}`} onClick={props.onActivity}>
						{percent == null ? (
							<span aria-hidden="true" className="text-muted-foreground">—</span>
						) : (
							<svg aria-hidden="true" width="16" height="16" viewBox="0 0 16 16">
								{[5, 9, 13].map((height, index) => <rect key={height} x={1 + index * 5} y={15 - height}
									width="3" height={height} rx="1" stroke="currentColor" fill={index < bars ? 'currentColor' : 'none'}
									className={activityBarTone[index < bars ? bars : 0]} />)}
							</svg>
						)}
					</button>
				</Tooltip.Trigger>
				<Tooltip.Portal>
					<Tooltip.Content side="right" sideOffset={6} collisionPadding={8}
						className="z-50 rounded-md border border-border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-md">
						<div>{description}</div>
						<div className="text-muted-foreground">Past 30 days · Click to view activity</div>
					</Tooltip.Content>
				</Tooltip.Portal>
			</Tooltip.Root>}
		</div>
	);
}

function ConnectionTime({ since }: { since: number }) {
	const [now, setNow] = useState(Date.now);
	useEffect(() => {
		const timer = setInterval(() => setNow(Date.now()), 60_000);
		return () => clearInterval(timer);
	}, []);
	const minutes = Math.max(0, Math.floor((now - since) / 60_000));
	const hours = Math.floor(minutes / 60);
	const days = Math.floor(hours / 24);
	const duration = [
		days && `${days}d`,
		hours % 24 && `${hours % 24}h`,
		!days && minutes % 60 && `${minutes % 60}m`,
	].filter(Boolean).join(' ');
	return <>Seen online for {duration || 'under a minute'}</>;
}

const friendPresenceTone = (presence: PresenceStatus) => {
	if (presence === 'online') {
		return 'bg-emerald-400';
	}
	if (presence === 'away') {
		return 'bg-yellow-400';
	}
	return 'bg-neutral-700/70';
};
