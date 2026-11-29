import assert from 'node:assert/strict';
import test from 'node:test';
import {
  makeSidebarBuffer,
  makeSidebarNetwork,
  makeSidebarRuntime,
  renderConnectionSidebar,
} from './helpers/connection-sidebar-test-helpers.js';

test('conversation rows expose a context menu without an inline close button', () => {
  const network = makeSidebarNetwork();
  const server = makeSidebarBuffer({ id: 'server-1' });
  const channel = makeSidebarBuffer({
    id: 'channel-1',
    kind: 'channel',
    target: '#help',
  });
  const markup = renderConnectionSidebar({
    networks: [network],
    buffers: [server, channel],
    networkStates: { [network.id]: makeSidebarRuntime({ phase: 'connected' }) },
    selection: { kind: 'buffer', bufferId: server.id },
    friends: [{ id: 'friend-1', nick: 'alice' }],
    friendPresence: { 'friend-1': 'online' },
  });

  assert.match(markup, /aria-label="Disconnect Cuff-Link"/);
  assert.match(markup, /aria-label="Network actions for Cuff-Link"/);
  assert.match(markup, /aria-label="Remove alice from watchlist"/);
  const channelButton = markup.match(/<button[^>]*aria-label="Open #help"[^>]*>/)?.[0];
  assert.ok(channelButton);
  assert.match(channelButton, /aria-haspopup="menu"/);
  assert.doesNotMatch(markup, /aria-label="Close #help"/);
});
