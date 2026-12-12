import { History, Info, LoaderCircle } from 'lucide-react';
import type { HistoryRecovery } from '../../shared/protocol-chat.js';
import { useAppSelector } from './app-store.js';
import { cn } from '@/lib/utils.js';

const states = {
  recovering: { icon: LoaderCircle, label: 'Checking for missed messages' },
  partial: { icon: History, label: 'Some messages may be missing' },
  unsupported: { icon: Info, label: 'Offline history is unavailable' },
} satisfies Record<HistoryRecovery, unknown>;

export function InboxRecoveryStatus() {
  const networks = useAppSelector(state => state.domain.networks);
  const runtime = useAppSelector(state => state.domain.networkStates);
  const groups = new Map<HistoryRecovery, string[]>();
  for (const network of networks) {
    const status = runtime[network.id]?.historyRecovery;
    if (!status || !network.workspaceOpen) continue;
    const names = groups.get(status) ?? [];
    names.push(network.name);
    groups.set(status, names);
  }
  if (!groups.size) return null;
  return (
    <div role="status" aria-label="Offline history" className="max-h-24 shrink-0 space-y-1.5 overflow-y-auto border-b border-border bg-black/10 px-6 py-2.5">
      {Array.from(groups, ([status, names]) => {
        const { icon: Icon, label } = states[status];
        return (
          <p key={status} className="flex items-start gap-2 text-xs leading-5 text-muted-foreground">
            <Icon aria-hidden className={cn('mt-0.5 size-4 shrink-0', status === 'recovering' && 'motion-safe:animate-spin text-primary',
              status === 'partial' && 'text-amber-300')} />
            <span className="min-w-0 break-words">{label} on <strong className="font-medium text-foreground">{names.join(', ')}</strong>.</span>
          </p>
        );
      })}
    </div>
  );
}
