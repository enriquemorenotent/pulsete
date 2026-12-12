import assert from 'node:assert/strict';
import test from 'node:test';
import { renderToStaticMarkup } from 'react-dom/server';
import type { NetworkProfile } from '../shared/protocol-chat.js';
import { PreferencesNotificationsPanel } from '../web/src/PreferencesNotificationsPanel.js';
import { PreferencesNotificationAllowedChannels } from '../web/src/PreferencesNotificationAllowedChannels.js';
import { PreferencesNotificationMutedNicks } from '../web/src/PreferencesNotificationMutedNicks.js';
import { PreferencesBackupSection } from '../web/src/PreferencesBackupSection.js';
import { PreferencesDialogBody } from '../web/src/PreferencesDialogBody.js';
import type { ContactNotificationSettings } from '../web/src/contact-notifications/settings.js';
import type { MediaVisibilitySettings } from '../web/src/media-visibility-settings.js';
import type { UserAvatarSettings } from '../web/src/user-avatars/settings.js';

const networks: NetworkProfile[] = [{
  id: 'network-1',
  workspaceOpen: true,
  name: 'TestNet',
  host: 'irc.example.test',
  port: 6697,
  tls: true,
  nick: 'tester',
  altNicks: ['tester_'],
  realName: 'Tester',
  hasPassword: false,
  favorite: false,
  autoJoin: [],
}];

const contactNotifications: ContactNotificationSettings = {
  enabled: true,
  systemEnabled: false,
  sound: 'bell',
  contacts: [{ networkId: 'network-1', nick: 'Alice' }],
  channels: [{ networkId: 'network-1', channel: '#help' }],
};

const userAvatarSettings: UserAvatarSettings = {
  externalAvatarsEnabled: false,
};

const mediaVisibilitySettings: MediaVisibilitySettings = {
  mode: 'show-media',
};

test('settings categories preserve notification, media and backup controls', () => {
  const settings = (
    <PreferencesDialogBody
      resumeSession={false}
      onSetResumeSession={() => {}}
      aiReplySuggestionsEnabled={false}
      onSetAiReplySuggestionsEnabled={() => {}}
      developerMode={false}
      onSetDeveloperMode={() => {}}
      contactNotifications={contactNotifications}
      mediaVisibilitySettings={mediaVisibilitySettings}
      userAvatarSettings={userAvatarSettings}
      mutedNicks={[{ id: 'mute-1', networkId: 'network-1', nick: 'MissD' }]}
      networks={networks}
      onSetContactNotificationSoundEnabled={() => {}}
      contactNotificationSystemPermission="default"
      onSetContactNotificationSystemEnabled={() => {}}
      onRequestContactNotificationSystemPermission={async () => 'default'}
      onSetContactNotificationSound={() => {}}
      onPreviewContactNotificationSound={() => {}}
      onRemoveContactNotificationChannel={() => {}}
      onRemoveContactNotificationContact={() => {}}
      onRemoveMutedNick={async () => true}
      onSetMediaVisibilityMode={() => {}}
      onSetExternalAvatarsEnabled={() => {}}
      onExportBackup={async () => {}}
      onImportBackup={async () => {}}
    />
  );

  const networkNameById = new Map(networks.map((network) => [network.id, network.name]));
  const markup = renderToStaticMarkup(settings)
    + renderToStaticMarkup(<PreferencesNotificationsPanel {...settings.props} />)
    + renderToStaticMarkup(<PreferencesNotificationAllowedChannels channels={contactNotifications.channels} networkNameById={networkNameById} onRemoveChannel={() => {}} />)
    + renderToStaticMarkup(<PreferencesNotificationMutedNicks mutedNicks={settings.props.mutedNicks} networkNameById={networkNameById} onRemoveMutedNick={async () => true} />)
    + renderToStaticMarkup(<PreferencesBackupSection onExportBackup={async () => {}} onImportBackup={async () => {}} />);
  assert.match(markup, /aria-label="Preferences categories"/);
  assert.match(markup, />General<\/button>/);
  assert.match(markup, />Startup<\/h3>/);
  assert.match(markup, />Resume where I left off<\/label>/);
  assert.match(markup, /Networks you disconnected stay offline/);
  assert.match(markup, />Display<\/h3>/);
  assert.match(markup, />Backup<\/button>/);
  assert.match(markup, />Advanced<\/button>/);
  assert.match(markup, /Media/);
  assert.match(markup, /Media display/);
  assert.match(markup, /aria-label="Media display"/);
  assert.match(markup, /Show or hide artwork, avatars, and previews/);
  assert.match(markup, /External avatars/);
  assert.match(markup, /Show external IRCCloud avatars/);
  assert.match(markup, /IRCCloud/);
  assert.match(markup, /Notifications/);
  assert.match(markup, /Desktop notifications/);
  assert.match(markup, /For new unread messages/);
  assert.match(markup, /Play sound cues for allowed conversations/);
  assert.match(markup, /Show system notifications/);
  assert.match(markup, /Allow notifications in the browser first/);
  assert.match(markup, />Allow in Browser</);
  assert.match(markup, /Notification sound/);
  assert.match(markup, /aria-label="Notification sound"/);
  assert.match(markup, /Preview notification sound/);
  assert.match(markup, />Preview</);
  assert.match(markup, /Contacts with notifications enabled/);
  assert.match(markup, /manage them here/);
  assert.match(markup, />Alice</);
  assert.match(markup, /Channels with notifications enabled/);
  assert.match(markup, />#help</);
  assert.match(markup, />TestNet</);
  assert.match(markup, /Muted nicks stay stored in history/);
  assert.match(markup, />MissD</);
  assert.match(markup, /Backup &amp; Restore/);
  assert.match(markup, /Export Backup/);
  assert.match(markup, /Choose Backup/);
});
