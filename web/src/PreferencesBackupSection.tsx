import { useId, useRef, useState, type ChangeEvent } from 'react';
import { CircleCheck, Download, LoaderCircle, LockKeyhole, Upload } from 'lucide-react';
import { Button } from '@/components/ui/button.js';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog.js';
import { Input } from '@/components/ui/input.js';
import { backupFileLimitLabel, backupPasswordError, minBackupPasswordLength } from '../../shared/backup.js';
import { inspectBackupFile } from './backup-client.js';

export type PreferencesBackupSectionProps = {
  onExportBackup: (password: string) => Promise<void>;
  onImportBackup: (file: Blob, password?: string) => Promise<void>;
};

type Task = { kind: 'export' } | { kind: 'import'; file: File; encrypted: boolean };

export function PreferencesBackupSection(props: PreferencesBackupSectionProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [task, setTask] = useState<Task | null>(null);
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  const handleImport = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = '';
    if (!file) return;
    setError('');
    setNotice('');
    setChecking(true);
    try {
      const format = await inspectBackupFile(file);
      setTask({ kind: 'import', file, encrypted: format === 'encrypted' });
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Could not read the backup file.');
    } finally {
      setChecking(false);
    }
  };

  return (
    <section className="space-y-4" aria-busy={checking}>
      <div className="space-y-1">
        <h3 className="text-sm font-semibold tracking-tight text-foreground">Backup &amp; Restore</h3>
        <p className="text-[13px] text-muted-foreground">
          Back up your networks, chat history, drafts, settings, and saved passwords.
        </p>
      </div>
      <div className="divide-y divide-white/6 border-y border-white/6">
        <div className="flex items-center gap-3 py-5">
          <Download aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0 flex-1 space-y-1">
            <h4 className="text-sm font-medium">Export backup</h4>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Set a password to encrypt your backup. Pulsete checks that it can restore the file before downloading it.
            </p>
          </div>
          <Button type="button" variant="secondary" size="sm" disabled={checking || !!task}
            onClick={() => { setError(''); setNotice(''); setTask({ kind: 'export' }); }}>
            Export Backup
          </Button>
        </div>
        <div className="flex items-center gap-3 py-5">
          <Upload aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0 flex-1 space-y-1">
            <h4 className="text-sm font-medium">Restore backup</h4>
            <p className="text-xs leading-relaxed text-muted-foreground">
              Choose a backup to replace your current data. Older backups still work without a password.
            </p>
          </div>
          <Button type="button" variant="outline" size="sm" disabled={checking || !!task}
            onClick={() => inputRef.current?.click()}>
            {checking ? 'Checking…' : 'Choose Backup'}
          </Button>
        </div>
      </div>
      <p className="text-xs text-muted-foreground">Maximum backup file size is {backupFileLimitLabel}.</p>
      {error ? <p role="alert" className="text-sm text-red-300">{error}</p> : null}
      {notice ? <p role="status" className="flex items-center gap-2 text-sm">
        <CircleCheck aria-hidden className="size-4 text-emerald-300" />{notice}
      </p> : null}
      {task ? <BackupDialog {...props} task={task} onClose={(message) => {
        setTask(null);
        if (message) setNotice(message);
      }} /> : null}
      <input ref={inputRef} type="file" accept=".pulsete-backup,application/octet-stream,application/gzip"
        className="hidden" onChange={handleImport} />
    </section>
  );
}

function BackupDialog({ task, onClose, onExportBackup, onImportBackup }: PreferencesBackupSectionProps & {
  task: Task;
  onClose: (message?: string) => void;
}) {
  const passwordId = useId();
  const passwordRef = useRef<HTMLInputElement>(null);
  const confirmRef = useRef<HTMLInputElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const exporting = task.kind === 'export';
  const needsPassword = exporting || task.encrypted;

  const run = async () => {
    if (running.current) return;
    const password = passwordRef.current?.value ?? '';
    if (needsPassword) {
      const problem = exporting ? backupPasswordError(password) : !password && 'Enter the backup password.';
      if (problem) {
        setError(problem);
        passwordRef.current?.focus();
        return;
      }
      if (exporting && password !== confirmRef.current?.value) {
        setError('The passwords do not match.');
        confirmRef.current?.select();
        return;
      }
    }
    running.current = true;
    setError('');
    setBusy(true);
    try {
      if (exporting) {
        await onExportBackup(password);
        onClose('Backup encrypted and verified. Download started.');
      } else {
        await onImportBackup(task.file, task.encrypted ? password : undefined);
        onClose('Backup restored. Reloading…');
      }
    } catch (error) {
      setError(error instanceof Error ? error.message : 'Backup action failed.');
      setBusy(false);
    } finally {
      running.current = false;
    }
  };

  return (
    <Dialog open onOpenChange={open => { if (!open && !running.current) onClose(); }}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md" onOpenAutoFocus={event => {
        event.preventDefault();
        (passwordRef.current ?? cancelRef.current)?.focus();
      }}>
        <DialogTitle className="flex items-center gap-2">
          {needsPassword ? <LockKeyhole aria-hidden className="size-4" /> : null}
          {exporting ? 'Encrypt your backup' : 'Replace your current data?'}
        </DialogTitle>
        <DialogDescription>
          {exporting
            ? 'Keep this password somewhere safe. You’ll need it to restore this file, and Pulsete can’t recover it.'
            : 'Restoring replaces all networks, messages, settings, and saved passwords. Pulsete will disconnect and reload.'}
        </DialogDescription>
        {busy ? (
          <div role="status" className="flex items-center gap-3 py-3 text-sm text-muted-foreground">
            <LoaderCircle aria-hidden className="size-5 shrink-0 animate-spin" />
            <p>{exporting ? 'Encrypting and verifying your backup…' : 'Checking and restoring your backup…'}
              {' '}Large histories may take a while. Keep Pulsete open.</p>
          </div>
        ) : (
          <form className="grid min-w-0 gap-4" onSubmit={event => {
            event.preventDefault();
            // Enter in a password field must never replace a profile.
            if (exporting) void run();
          }} onInput={() => setError('')}>
            {!exporting ? (
              <div className="min-w-0 space-y-1 rounded-lg bg-secondary px-3 py-2.5 text-sm">
                <p className="line-clamp-3 break-all font-medium" title={task.file.name}>{task.file.name}</p>
                <p className="text-xs text-muted-foreground">
                  {task.encrypted ? 'Encrypted backup' : 'Older unencrypted backup'} · {formatFileSize(task.file.size)}
                </p>
              </div>
            ) : null}
            {needsPassword ? (
              <div className="space-y-1.5">
                <label htmlFor={passwordId} className="text-sm font-medium">Backup password</label>
                <Input id={passwordId} ref={passwordRef} type="password" autoFocus
                  autoComplete={exporting ? 'new-password' : 'current-password'}
                  aria-describedby={exporting ? passwordId + '-hint' : undefined} />
                {exporting ? <p id={passwordId + '-hint'} className="text-xs text-muted-foreground">
                  Use at least {minBackupPasswordLength} characters.
                </p> : null}
              </div>
            ) : null}
            {exporting ? (
              <div className="space-y-1.5">
                <label htmlFor={passwordId + '-confirm'} className="text-sm font-medium">Confirm password</label>
                <Input id={passwordId + '-confirm'} ref={confirmRef} type="password" autoComplete="new-password" />
              </div>
            ) : (
              <p className="text-xs leading-relaxed text-muted-foreground">
                Pulsete keeps an unencrypted safety copy of your current data in the app’s local backups folder.
              </p>
            )}
            {error ? <p role="alert" className="text-sm text-red-300">{error}</p> : null}
            <DialogFooter>
              <Button ref={cancelRef} variant="outline" type="button" onClick={() => onClose()}>Cancel</Button>
              {exporting ? <Button type="submit">Encrypt and export</Button> : (
                <Button type="button" variant="destructive" onClick={() => void run()}>Replace and import</Button>
              )}
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

const formatFileSize = (bytes: number) => bytes < 1024 * 1024
  ? Math.ceil(bytes / 1024) + ' KiB'
  : (bytes / 1024 / 1024).toFixed(1) + ' MiB';
