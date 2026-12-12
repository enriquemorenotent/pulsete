import { useRef, useState, type FormEvent } from 'react';
import { Plus, X } from 'lucide-react';
import { Button } from '@/components/ui/button.js';
import { Input } from '@/components/ui/input.js';
import {
  inboxKeywordsSchema, maxInboxKeywordLength, maxInboxKeywords, normalizeInboxKeyword,
} from '../../shared/protocol-inbox.js';
import type { AppActions } from './useAppActions.js';

export function InboxKeywords({ keywords, updatePreferences }: {
  keywords: string[];
  updatePreferences: AppActions['updatePreferences'];
}) {
  const input = useRef<HTMLInputElement>(null);
  const [draft, setDraft] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');
  const full = keywords.length >= maxInboxKeywords;

  const save = async (terms: string[], adding: boolean) => {
    if (pending) return;
    setError('');
    setPending(true);
    try {
      if (!await updatePreferences({ inboxKeywords: terms })) {
        setError('Could not save your keywords. Please try again.');
        return;
      }
      if (adding) setDraft('');
      input.current?.focus();
    } finally {
      setPending(false);
    }
  };

  const add = (event: FormEvent) => {
    event.preventDefault();
    const keyword = normalizeInboxKeyword(draft);
    if (!keyword || full) return;
    if (keywords.some(term => term.toLowerCase() === keyword.toLowerCase())) {
      setError('You already have this keyword.');
      return;
    }
    const result = inboxKeywordsSchema.safeParse([...keywords, keyword]);
    if (!result.success) {
      setError('Enter a word or phrase without control characters.');
      return;
    }
    void save(result.data, true);
  };

  return (
    <section aria-label="Manage keywords" className="shrink-0 space-y-3 border-b border-border bg-black/10 px-6 py-4">
      <form className="flex items-center gap-2" onSubmit={add}>
        <Input ref={input} autoFocus aria-label="New keyword" placeholder="Add a word or phrase"
          maxLength={maxInboxKeywordLength} value={draft} readOnly={pending}
          onChange={event => { setError(''); setDraft(event.currentTarget.value); }} />
        <Button type="submit" className="shrink-0" disabled={!draft.trim() || pending || full}>
          <Plus aria-hidden />Add
        </Button>
      </form>
      {keywords.length > 0 && (
        <div className="flex max-h-24 flex-wrap gap-1.5 overflow-y-auto">
          {keywords.map(term => (
            <button type="button" key={term} disabled={pending} aria-label={`Remove keyword ${term}`}
              onClick={() => void save(keywords.filter(other => other !== term), false)}
              className="inline-flex max-w-full items-center gap-1.5 rounded-md border border-white/10 bg-white/5 px-2 py-1 text-xs hover:bg-white/10 focus-visible:ring-2 focus-visible:ring-ring">
              <span className="truncate">{term}</span><X aria-hidden className="size-3 shrink-0 text-muted-foreground" />
            </button>
          ))}
        </div>
      )}
      <p className="text-xs text-muted-foreground">
        {full ? `You can follow up to ${maxInboxKeywords} keywords. Remove one to add another.`
          : 'Matches whole words and phrases in unread messages across all networks. Capitalization doesn’t matter.'}
      </p>
      {error && <p role="alert" className="text-xs text-rose-300">{error}</p>}
    </section>
  );
}
