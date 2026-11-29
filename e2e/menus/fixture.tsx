import { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Hash } from 'lucide-react';
import { NicklistPanel } from '../../web/src/NicklistPanel.js';
import { makeBuffer, makeNetwork } from '../../tests/chat-pane.test.fixtures.js';
import { noopContactRuleHandlers } from '../../tests/chat-pane.test.renderers.js';
import { AssistantIndexIndicator } from '../../web/src/AssistantIndexIndicator.js';
import { ConnectionSidebarFriends } from '../../web/src/ConnectionSidebarFriends.js';
import { ConnectionSidebarBufferRow } from '../../web/src/ConnectionSidebarBufferRow.js';
import { DesktopShellLayout } from '../../web/src/DesktopShellLayout.js';
import { ChatPaneHeaderActionMenu } from '../../web/src/ChatPaneHeaderActionMenu.js';
import { QueryAvatarOptionsMenu } from '../../web/src/QueryAvatarOptionsMenu.js';
import { NickEmojiEditorControl } from '../../web/src/NickEmojiEditorControl.js';
import { Dialog, DialogContent, DialogTitle, DialogDescription, DialogTrigger } from '../../web/src/components/ui/dialog.js';
import { Button } from '../../web/src/components/ui/button.js';
import { createDesktopShellLayoutProps } from '../../tests/desktop-shell-layout.fixture.js';
import '../../web/src/globals.css';

function Fixture() {
  const [jumps, setJumps] = useState(0);
  const [palette, setPalette] = useState(0);
  const [action, setAction] = useState('none');
  const actions = ['First action', 'Second action'].map(label => ({ id: label, label, onSelect: () => setAction(label) }));
  return <DesktopShellLayout {...createDesktopShellLayoutProps({
    indexProgress: new URLSearchParams(location.search).has('index-progress') ? <AssistantIndexIndicator /> : undefined,
    onJumpChatToLatest: () => setJumps(n => n + 1),
    commandPalette: { open: false, onOpen: () => setPalette(n => n + 1) },
    ...(new URLSearchParams(location.search).has('buffer-menu') ? {
      sidebar: <>{[makeBuffer({ target: '#help', unread: 12 }), makeBuffer({ kind: 'query', target: 'Alice', unread: 12 })].map(buffer => <ConnectionSidebarBufferRow
        key={buffer.target}
        buffer={buffer}
        dimmed={false} selected={false} icon={Hash} presence={null}
        onSelect={() => setAction(`open ${buffer.target}`)}
        onClose={() => setAction(`close ${buffer.target}`)}
      />)}</>,
    } : {}),
    ...(new URLSearchParams(location.search).has('watchlist') ? {
      sidebar: <ConnectionSidebarFriends friends={['Mira', 'Alex', 'Jules', 'Ren', 'Bea'].map(nick => ({ id: nick, nick }))}
        friendOnlineSince={{ Mira: Date.now() - 135 * 60_000 }}
        friendPresence={{ Mira: 'online', Jules: 'away' }} nickEmojis={[]} onRemoveFriend={async () => true}
        onSelectFriend={async () => {}} onToggleHideOfflineFriends={() => {}} />,
    } : {}),
    chat: <div className="flex flex-col gap-6 p-8">
      <h1>Menu regression fixture</h1>
      <output>{`jumps=${jumps}; palette=${palette}; action=${action}`}</output>
      <div className="flex gap-4">
        <ChatPaneHeaderActionMenu actions={actions} />
        <QueryAvatarOptionsMenu networkId="test" user={{ nick: 'Reader' }} externalAvatarsEnabled={false} />
        <NickEmojiEditorControl nick="Reader" emoji={null} onSave={async () => true} />
      </div>
      {new URLSearchParams(location.search).has('voice') && <NicklistPanel
        channel={{ id: 'channel', networkId: 'net', name: '#test', topic: '', users: [
          { nick: 'Owner', mode: 'owner', away: false },
          { nick: 'Guest', mode: 'normal', away: false },
          { nick: 'Operator', mode: 'op', modes: ['op', 'voice'], away: false },
        ] }}
        runtime={{ nick: new URLSearchParams(location.search).get('voice')!, phase: 'connected', serverName: 'test' }}
        network={makeNetwork({ id: 'net' })}
        friends={[]} mutedNicks={[]} nickEmojis={[]} showMedia={false} externalAvatarsEnabled={false}
        contactNotificationSettings={{ contacts: [] }} contactRuleHandlers={noopContactRuleHandlers}
        onSaveNickEmoji={async () => true}
        onSelectNick={(_, nick) => setAction(`select ${nick}`)}
        onSetVoice={(nick, enabled) => setAction(`${enabled ? '+v' : '-v'} ${nick}`)}
      />}
      <Button>Outside button</Button>
      <Dialog>
        <DialogTrigger asChild><Button>Open test dialog</Button></DialogTrigger>
        <DialogContent>
          <DialogTitle>Test dialog</DialogTitle>
          <DialogDescription>Test nested keyboard handling.</DialogDescription>
          <input aria-label="Dialog input" />
          <ChatPaneHeaderActionMenu actions={actions} />
        </DialogContent>
      </Dialog>
    </div>,
  })} />;
}
createRoot(document.getElementById('root')!).render(<Fixture />);
