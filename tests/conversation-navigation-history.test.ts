import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getConversationNavigationKeyDirection,
} from '../web/src/conversation-navigation-history.js';
import { createAppStore } from '../web/src/app-store.js';
import {
  emptySnapshot,
  makeBuffer,
  makeNetwork,
  makePendingChannel,
} from './helpers/app-state-test-helpers.js';
import {
  attachHistory,
  DeferredPopStateHistory,
  FakeHistory,
  makeReadyState,
  selection,
} from './helpers/conversation-navigation-history-test-helpers.js';

test('back and forward revisit conversation tabs in selection order', () => {
  const buffers = [
    makeBuffer({ id: 'server' }),
    makeBuffer({ id: 'channel', kind: 'channel', target: '#help' }),
    makeBuffer({ id: 'query', kind: 'query', target: 'alice' }),
  ];
  const store = createAppStore(makeReadyState({
    buffers,
    selection: selection('server'),
  }));
  const navigation = attachHistory(store);

  store.dispatch({ type: 'select', selection: selection('channel') });
  store.dispatch({ type: 'select', selection: selection('query') });
  assert.equal(navigation.history.entries.length, 3);

  assert.equal(navigation.controller.navigate('back'), true);
  assert.deepEqual(store.getState().transient.selection, selection('channel'));
  assert.equal(navigation.controller.navigate('back'), true);
  assert.deepEqual(store.getState().transient.selection, selection('server'));
  assert.equal(navigation.controller.navigate('forward'), true);
  assert.deepEqual(store.getState().transient.selection, selection('channel'));

  navigation.dispose();
});

test('Back follows a PM merged while another chat was open without adding a visit', () => {
  const server = makeBuffer({ id: 'server' });
  const first = makeBuffer({ id: 'first', kind: 'query', target: 'Alice' });
  const second = makeBuffer({ id: 'second', kind: 'query', target: 'OtherNick' });
  const surviving = makeBuffer({ id: 'third', kind: 'query', target: 'NewNick' });
  const store = createAppStore(makeReadyState({
    buffers: [server, first, second, surviving], selection: selection(server.id),
  }));
  const navigation = attachHistory(store);
  store.dispatch({ type: 'select', selection: selection(first.id) });
  store.dispatch({ type: 'select', selection: selection(server.id) });
  for (const [from, to] of [[first, second], [second, surviving]] as const) {
    store.dispatch({ type: 'remove-buffer', networkId: first.networkId, bufferId: from.id, replacementBufferId: to.id });
  }
  assert.equal(navigation.history.entries.length, 3);
  navigation.history.back();
  assert.deepEqual(store.getState().transient.selection, selection(surviving.id));
  navigation.history.forward();
  assert.deepEqual(store.getState().transient.selection, selection(server.id));
  navigation.dispose();
});

test('same-tab selections do not add entries and a new choice clears forward history', () => {
  const buffers = [
    makeBuffer({ id: 'server' }),
    makeBuffer({ id: 'channel', kind: 'channel', target: '#help' }),
    makeBuffer({ id: 'query', kind: 'query', target: 'alice' }),
  ];
  const store = createAppStore(makeReadyState({
    buffers,
    selection: selection('server'),
  }));
  const navigation = attachHistory(store);

  store.dispatch({ type: 'select', selection: selection('channel') });
  store.dispatch({ type: 'select', selection: selection('channel') });
  store.dispatch({ type: 'select', selection: selection('query') });
  assert.equal(navigation.history.entries.length, 3);

  navigation.history.back();
  store.dispatch({ type: 'select', selection: selection('server') });
  assert.equal(navigation.history.entries.length, 3);
  assert.equal(navigation.controller.navigate('forward'), false);
  assert.deepEqual(store.getState().transient.selection, selection('server'));

  navigation.dispose();
});

test('Back respects both the start of Pulsete history and the oldest remaining browser entry', () => {
  const history = new FakeHistory();
  history.pushState({ unrelated: true }, '');
  const store = createAppStore(makeReadyState({
    buffers: [
      makeBuffer({ id: 'server' }),
      makeBuffer({ id: 'alice', kind: 'query', target: 'Alice' }),
      makeBuffer({ id: 'bob', kind: 'query', target: 'Bob' }),
    ],
    selection: selection('server'),
  }));
  const navigation = attachHistory(store, history);
  assert.equal(history.canGoBack, true);
  assert.equal(navigation.controller.navigate('back'), false);

  store.dispatch({ type: 'select', selection: selection('alice') });
  store.dispatch({ type: 'select', selection: selection('bob') });
  history.entries.splice(0, history.index);
  history.index = 0;
  assert.equal(navigation.controller.navigate('back'), false);
  store.dispatch({ type: 'remove-buffer', bufferId: 'bob', networkId: 'network-1' });
  assert.deepEqual(store.getState().transient.selection, selection('server'));
  navigation.dispose();
});

test('switching networks records the remembered conversation and replaces a forward branch', () => {
  const first = makeNetwork({ workspaceOpen: true });
  const second = makeNetwork({ id: 'second', workspaceOpen: true });
  const store = createAppStore(makeReadyState({
    networks: [first, second],
    buffers: [
      makeBuffer({ id: 'server' }),
      makeBuffer({ id: 'other-server', networkId: second.id }),
      makeBuffer({ id: 'alice', kind: 'query', target: 'Alice' }),
      makeBuffer({ id: 'bob', networkId: second.id, kind: 'query', target: 'Bob' }),
    ],
    selection: selection('server'),
  }));
  const navigation = attachHistory(store);
  const switchTo = (networkId: string) => store.dispatch({ type: 'switch-network', networkId });

  store.dispatch({ type: 'select', selection: selection('alice') });
  switchTo(second.id);
  store.dispatch({ type: 'select', selection: selection('bob') });
  switchTo(first.id);
  switchTo(first.id);
  assert.deepEqual(store.getState().transient.selection, selection('alice'));
  assert.equal(navigation.history.entries.length, 5);
  navigation.history.back();
  assert.deepEqual(store.getState().transient.selection, selection('bob'));
  navigation.history.forward();
  assert.deepEqual(store.getState().transient.selection, selection('alice'));

  navigation.history.back();
  navigation.history.back();
  assert.deepEqual(store.getState().transient.selection, selection('other-server'));
  switchTo(first.id);
  assert.deepEqual(store.getState().transient.selection, selection('alice'));
  assert.equal(navigation.history.entries.length, 4);
  assert.equal(navigation.controller.navigate('forward'), false);
  navigation.dispose();
});

test('closing the selected conversation restores the previous tab without a fallback render', () => {
  const buffers = [
    makeBuffer({ id: 'server' }),
    makeBuffer({ id: 'john', kind: 'query', target: 'JOHN' }),
    makeBuffer({ id: 'jane', kind: 'query', target: 'JANE' }),
  ];
  const store = createAppStore(makeReadyState({
    buffers,
    selection: selection('server'),
  }));
  const history = new DeferredPopStateHistory();
  const navigation = attachHistory(store, history);

  store.dispatch({ type: 'select', selection: selection('john') });
  store.dispatch({ type: 'select', selection: selection('jane') });
  const observedBufferIds = ['jane'];
  const unsubscribe = store.subscribe(() => {
    const selected = store.getState().transient.selection;
    const bufferId = selected?.kind === 'buffer' ? selected.bufferId : null;
    if (observedBufferIds.at(-1) !== bufferId) {
      observedBufferIds.push(bufferId ?? 'none');
    }
  });
  store.dispatch({
    type: 'remove-buffer',
    bufferId: 'jane',
    networkId: buffers[2]!.networkId,
  });

  assert.deepEqual(store.getState().transient.selection, selection('john'));
  assert.deepEqual(observedBufferIds, ['jane', 'john']);
  assert.equal(history.flushPopState(), true);
  assert.deepEqual(store.getState().transient.selection, selection('john'));
  assert.deepEqual(observedBufferIds, ['jane', 'john']);
  unsubscribe();
  navigation.dispose();
});

test('a joining channel becoming ready replaces its pending history entry', () => {
  const server = makeBuffer({ id: 'server' });
  const pending = makePendingChannel({ channel: '#help' });
  const store = createAppStore(makeReadyState({
    buffers: [server],
    pendingChannels: [pending],
    selection: selection(server.id),
  }));
  const navigation = attachHistory(store);

  store.dispatch({
    type: 'select',
    selection: {
      kind: 'pending-channel',
      networkId: pending.networkId,
      channel: pending.channel,
    },
  });
  store.dispatch({
    type: 'upsert-buffer',
    buffer: makeBuffer({
      id: 'channel',
      kind: 'channel',
      target: pending.channel,
    }),
  });
  assert.equal(navigation.history.entries.length, 2);
  assert.deepEqual(store.getState().transient.selection, selection('channel'));

  navigation.history.back();
  assert.deepEqual(store.getState().transient.selection, selection(server.id));
  navigation.history.forward();
  assert.deepEqual(store.getState().transient.selection, selection('channel'));

  navigation.dispose();
});

test('a background join resolves on the original network for Back, Forward and immediate close', () => {
  const pending = makePendingChannel({ channel: '#Help' });
  const other = makeNetwork({ id: 'other', workspaceOpen: true });
  const store = createAppStore(makeReadyState({
    networks: [makeNetwork({ workspaceOpen: true }), other],
    buffers: [
      makeBuffer({ id: 'server' }),
      makeBuffer({ id: 'other-help', kind: 'channel', networkId: other.id, target: '#help' }),
      makeBuffer({ id: 'alice', kind: 'query', target: 'Alice' }),
    ],
    selection: selection('server'),
    pendingChannels: [pending],
  }));
  const history = new DeferredPopStateHistory();
  const navigation = attachHistory(store, history);
  store.dispatch({ type: 'select', selection: { kind: 'pending-channel', ...pending } });
  store.dispatch({ type: 'select', selection: selection('alice') });
  store.dispatch({
    type: 'upsert-buffer',
    buffer: makeBuffer({ id: 'joined', kind: 'channel', target: '#help' }),
  });
  assert.deepEqual(store.getState().transient.selection, selection('alice'));
  store.dispatch({ type: 'remove-buffer', networkId: pending.networkId, bufferId: 'alice' });
  assert.deepEqual(store.getState().transient.selection, selection('joined'));
  assert.equal(history.flushPopState(), true);
  assert.deepEqual(store.getState().transient.selection, selection('joined'));
  history.back();
  assert.equal(history.flushPopState(), true);
  assert.deepEqual(store.getState().transient.selection, selection('server'));
  history.forward();
  assert.deepEqual(store.getState().transient.selection, selection('joined'));
  assert.equal(history.entries.length, 3);
  navigation.dispose();
});

test('stale historical tabs fall back to the server from the same network', () => {
  const firstNetwork = makeNetwork({
    id: 'network-1',
    workspaceOpen: true,
  });
  const secondNetwork = makeNetwork({
    id: 'network-2',
    name: 'OFTC',
    workspaceOpen: true,
  });
  const firstServer = makeBuffer({ id: 'server-1', networkId: firstNetwork.id });
  const secondServer = makeBuffer({ id: 'server-2', networkId: secondNetwork.id });
  const query = makeBuffer({
    id: 'query-2',
    kind: 'query',
    networkId: secondNetwork.id,
    target: 'alice',
  });
  const store = createAppStore(makeReadyState({
    networks: [firstNetwork, secondNetwork],
    buffers: [firstServer, secondServer, query],
    selection: selection(firstServer.id),
  }));
  const navigation = attachHistory(store);

  store.dispatch({ type: 'select', selection: selection(query.id) });
  navigation.history.back();
  store.dispatch({
    type: 'remove-buffer',
    bufferId: query.id,
    networkId: secondNetwork.id,
  });
  navigation.history.forward();

  assert.deepEqual(
    store.getState().transient.selection,
    selection(secondServer.id),
  );
  navigation.dispose();
});

test('current history state restores after reload without adding an entry', () => {
  const buffers = [
    makeBuffer({ id: 'server' }),
    makeBuffer({ id: 'channel', kind: 'channel', target: '#help' }),
  ];
  const firstStore = createAppStore(makeReadyState({
    buffers,
    selection: selection('server'),
  }));
  const firstNavigation = attachHistory(firstStore);
  firstStore.dispatch({ type: 'select', selection: selection('channel') });
  firstNavigation.dispose();

  const reloadedStore = createAppStore(makeReadyState({
    buffers,
    selection: selection('server'),
  }));
  const reloadedNavigation = attachHistory(
    reloadedStore,
    firstNavigation.history,
  );

  assert.deepEqual(
    reloadedStore.getState().transient.selection,
    selection('channel'),
  );
  assert.equal(reloadedNavigation.history.entries.length, 2);
  reloadedNavigation.dispose();
});

test('keyboard Forward keeps working after a reload in the middle of history', () => {
  const initial = makeReadyState({
    buffers: [
      makeBuffer({ id: 'server' }),
      makeBuffer({ id: 'channel', kind: 'channel', target: '#help' }),
      makeBuffer({ id: 'alice', kind: 'query', target: 'Alice' }),
    ],
    selection: selection('server'),
  });
  const store = createAppStore(initial);
  const first = attachHistory(store);
  store.dispatch({ type: 'select', selection: selection('channel') });
  store.dispatch({ type: 'select', selection: selection('alice') });
  first.history.back();
  first.dispose();

  const reloaded = createAppStore(initial);
  const navigation = attachHistory(reloaded, first.history);
  assert.deepEqual(reloaded.getState().transient.selection, selection('channel'));
  assert.equal(navigation.controller.navigate('forward'), true);
  assert.deepEqual(reloaded.getState().transient.selection, selection('alice'));
  assert.equal(navigation.controller.navigate('forward'), false);
  assert.equal(navigation.history.entries.length, 3);
  navigation.dispose();
});

test('a network switch takes precedence over a queued reload restoration', () => {
  const second = makeNetwork({ id: 'second', workspaceOpen: true });
  const initial = makeReadyState({
    networks: [makeNetwork({ workspaceOpen: true }), second],
    buffers: [
      makeBuffer({ id: 'server' }),
      makeBuffer({ id: 'alice', kind: 'query', target: 'Alice' }),
      makeBuffer({ id: 'other-server', networkId: second.id }),
    ],
    selection: selection('server'),
  });
  const store = createAppStore(initial);
  const first = attachHistory(store);
  store.dispatch({ type: 'select', selection: selection('alice') });
  first.dispose();

  const reloaded = createAppStore(initial);
  const queued: Array<() => void> = [];
  const navigation = attachHistory(reloaded, first.history, callback => queued.push(callback));
  assert.equal(queued.length, 1);
  reloaded.dispatch({ type: 'switch-network', networkId: second.id });
  queued[0]!();
  assert.deepEqual(reloaded.getState().transient.selection, selection('other-server'));
  navigation.history.back();
  assert.deepEqual(reloaded.getState().transient.selection, selection('alice'));
  navigation.dispose();
});

test('loading initialization replaces the first entry after the snapshot', () => {
  const network = makeNetwork({ workspaceOpen: true });
  const server = makeBuffer();
  const store = createAppStore();
  const navigation = attachHistory(store);

  store.dispatch({
    type: 'snapshot',
    snapshot: {
      ...emptySnapshot(),
      networks: [network],
      buffers: [server],
    },
  });

  assert.equal(navigation.history.entries.length, 1);
  assert.deepEqual(store.getState().transient.selection, selection(server.id));
  navigation.dispose();
});

test('navigation keyboard mappings use platform-standard shortcuts', () => {
  const base = {
    altKey: false,
    ctrlKey: false,
    defaultPrevented: false,
    isComposing: false,
    key: '',
    metaKey: false,
    shiftKey: false,
  };
  assert.equal(getConversationNavigationKeyDirection({
    ...base,
    altKey: true,
    key: 'ArrowLeft',
  }, false), 'back');
  assert.equal(getConversationNavigationKeyDirection({
    ...base,
    altKey: true,
    key: 'ArrowRight',
  }, false), 'forward');
  assert.equal(getConversationNavigationKeyDirection({
    ...base,
    code: 'BracketLeft',
    key: '[',
    metaKey: true,
  }, true), 'back');
  assert.equal(getConversationNavigationKeyDirection({
    ...base,
    code: 'BracketRight',
    key: ']',
    metaKey: true,
  }, true), 'forward');
  assert.equal(getConversationNavigationKeyDirection({
    ...base,
    altKey: true,
    ctrlKey: true,
    key: 'ArrowLeft',
  }, false), null);
});
