import { useId } from 'react';
import { Bell, History, Settings2, Sparkles, Archive, Wrench } from 'lucide-react';
import { Checkbox } from '@/components/ui/checkbox.js';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs.js';
import type { MutedNickState, NetworkProfile } from '../../shared/protocol-chat.js';
import type {
  ContactNotificationChannel,
  ContactNotificationContact,
  ContactNotificationSettings,
} from './contact-notifications/settings.js';
import { PreferencesAvatarSection } from './PreferencesAvatarSection.js';
import { PreferencesAiSection } from './PreferencesAiSection.js';
import { PreferencesBackupSection } from './PreferencesBackupSection.js';
import { PreferencesMediaSection } from './PreferencesMediaSection.js';
import { PreferencesNotificationsPanel } from './PreferencesNotificationsPanel.js';
import type { MediaVisibilitySettings } from './media-visibility-settings.js';
import type { UserAvatarSettings } from './user-avatars/settings.js';

export type PreferencesDialogBodyProps = {
  resumeSession: boolean;
  onSetResumeSession: (enabled: boolean) => void;
  aiReplySuggestionsEnabled: boolean;
  onSetAiReplySuggestionsEnabled: (enabled: boolean) => void;
  developerMode: boolean;
  onSetDeveloperMode: (enabled: boolean) => void;
  contactNotifications: ContactNotificationSettings;
  mediaVisibilitySettings: MediaVisibilitySettings;
  userAvatarSettings: UserAvatarSettings;
  mutedNicks: MutedNickState[];
  networks: NetworkProfile[];
  onSetContactNotificationSoundEnabled: (enabled: boolean) => void;
  contactNotificationSystemPermission: NotificationPermission | 'unsupported';
  onSetContactNotificationSystemEnabled: (enabled: boolean) => void;
  onRequestContactNotificationSystemPermission: () => Promise<
    NotificationPermission | 'unsupported'
  >;
  onSetContactNotificationSound: (sound: ContactNotificationSettings['sound']) => void;
  onPreviewContactNotificationSound: (sound: ContactNotificationSettings['sound']) => void;
  onRemoveContactNotificationChannel: (channel: ContactNotificationChannel) => void;
  onRemoveContactNotificationContact: (contact: ContactNotificationContact) => void;
  onRemoveMutedNick: (mutedNickId: string) => Promise<boolean>;
  onSetMediaVisibilityMode: (mode: MediaVisibilitySettings['mode']) => void;
  onSetExternalAvatarsEnabled: (enabled: boolean) => void;
  onExportBackup: () => Promise<void>;
  onImportBackup: (file: Blob) => Promise<void>;
};

const categories = [
  { value: 'general', label: 'General', icon: Settings2 },
  { value: 'notifications', label: 'Notifications', icon: Bell },
  { value: 'ai', label: 'AI assistant', icon: Sparkles },
  { value: 'backup', label: 'Backup', icon: Archive },
  { value: 'advanced', label: 'Advanced', icon: Wrench },
];

export function PreferencesDialogBody(props: PreferencesDialogBodyProps) {
  const resumeId = useId();
  return (
    <Tabs defaultValue="general" orientation="vertical" className="flex h-full min-h-0 min-w-0 flex-col sm:flex-row">
      <TabsList aria-label="Preferences categories" className="flex h-auto w-full min-w-0 shrink-0 justify-start gap-1 overflow-x-auto rounded-none border-0 border-b border-border bg-card p-3 sm:w-44 sm:flex-col sm:items-stretch sm:border-b-0 sm:border-r">
        {categories.map(({ value, label, icon: Icon }) => (
          <TabsTrigger key={value} value={value} className="min-w-0 shrink-0 justify-start gap-2 rounded-lg px-3 py-3 data-[state=active]:bg-primary/15 data-[state=active]:text-primary">
            <Icon className="size-4 shrink-0" />{label}
          </TabsTrigger>
        ))}
      </TabsList>
      <TabsContent value="general" className="m-0 min-h-0 min-w-0 flex-1 space-y-4 overflow-y-auto p-6">
        <h3 className="text-sm font-semibold tracking-tight">Startup</h3>
        <section className="flex items-center gap-3 border-y border-white/6 py-5">
          <History aria-hidden className="size-4 shrink-0 text-muted-foreground" />
          <div className="min-w-0 flex-1 space-y-1">
            <label htmlFor={resumeId} className="cursor-pointer text-sm font-medium">Resume where I left off</label>
            <p id={`${resumeId}-description`} className="max-w-md text-xs leading-relaxed text-muted-foreground">
              Reopen your last chat and reconnect to active networks when Pulsete starts.
              Networks you disconnected stay offline.
            </p>
          </div>
          <Checkbox id={resumeId} aria-describedby={`${resumeId}-description`} checked={props.resumeSession}
            onCheckedChange={checked => props.onSetResumeSession(checked === true)} />
        </section>
        <div className="space-y-1 pt-3">
          <h3 className="text-sm font-semibold tracking-tight">Display</h3>
          <p className="text-[13px] text-muted-foreground">Choose which images appear in your workspace.</p>
        </div>
        <div className="border-y border-white/6">
          <PreferencesMediaSection
            mode={props.mediaVisibilitySettings.mode}
            onSetMode={props.onSetMediaVisibilityMode}
          />
          <PreferencesAvatarSection
            settings={props.userAvatarSettings}
            onSetExternalAvatarsEnabled={props.onSetExternalAvatarsEnabled}
          />
        </div>
      </TabsContent>
      <TabsContent value="ai" className="m-0 min-h-0 min-w-0 flex-1 overflow-y-auto p-6">
        <PreferencesAiSection
          replySuggestionsEnabled={props.aiReplySuggestionsEnabled}
          onSetReplySuggestionsEnabled={props.onSetAiReplySuggestionsEnabled}
        />
      </TabsContent>
      <TabsContent value="notifications" className="m-0 min-h-0 min-w-0 flex-1 overflow-y-auto p-6">
      <PreferencesNotificationsPanel
        contactNotifications={props.contactNotifications}
        mutedNicks={props.mutedNicks}
        networks={props.networks}
        onSetContactNotificationSoundEnabled={props.onSetContactNotificationSoundEnabled}
        contactNotificationSystemPermission={props.contactNotificationSystemPermission}
        onSetContactNotificationSystemEnabled={props.onSetContactNotificationSystemEnabled}
        onRequestContactNotificationSystemPermission={props.onRequestContactNotificationSystemPermission}
        onSetContactNotificationSound={props.onSetContactNotificationSound}
        onPreviewContactNotificationSound={props.onPreviewContactNotificationSound}
        onRemoveContactNotificationChannel={props.onRemoveContactNotificationChannel}
        onRemoveContactNotificationContact={props.onRemoveContactNotificationContact}
        onRemoveMutedNick={props.onRemoveMutedNick}
      />
      </TabsContent>
      <TabsContent value="backup" className="m-0 min-h-0 min-w-0 flex-1 overflow-y-auto p-6">
      <PreferencesBackupSection
        onExportBackup={props.onExportBackup}
        onImportBackup={props.onImportBackup}
      />
      </TabsContent>
      <TabsContent value="advanced" className="m-0 min-h-0 min-w-0 flex-1 overflow-y-auto p-6">
        <section className="space-y-4">
          <h3 className="text-sm font-semibold text-foreground">Developer tools</h3>
          <label className="flex items-start justify-between gap-4 rounded-lg bg-secondary/50 p-4">
            <span className="space-y-1">
              <span className="block text-sm font-medium">Developer mode</span>
              <span className="block text-sm text-muted-foreground">Show memory diagnostics in the toolbar for troubleshooting.</span>
            </span>
            <Checkbox aria-label="Developer mode" checked={props.developerMode} onCheckedChange={(checked) => props.onSetDeveloperMode(checked === true)} />
          </label>
        </section>
      </TabsContent>
    </Tabs>
  );
}
