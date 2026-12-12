import assert from 'node:assert/strict';
import test from 'node:test';
import net from 'node:net';
import tls from 'node:tls';
import { IrcConnection } from '../server/irc.js';
import { createNetworkInput, waitFor } from './helpers/runtime-test-common.js';

test('canceling a pending VPN connection aborts the tunnel and cannot schedule a reconnect', () => {
  const connection = new IrcConnection({ ...createNetworkInput(), id: 'cancel-test', workspaceOpen: true, hasPassword: false }, { onEvent: () => {} });
  const pending = new net.Socket();
  let stopped = 0;
  connection.openSocket(pending);
  connection.lifecycle.stopVpnTunnel = () => { stopped++; };
  connection.disconnect();
  assert.equal(stopped, 1);
  assert.equal(pending.destroyed, true);
  assert.equal(pending.writableLength, 0);
  assert.equal(connection.lifecycle.socket, null);
  assert.equal(connection.lifecycle.manualDisconnect, true);
  assert.equal(connection.state.phase, 'offline');
  connection.handleSocketClosed(pending);
  assert.equal(connection.lifecycle.reconnectTimer, null);
  assert.equal(connection.lifecycle.stopVpnTunnel, undefined);
});

test('a rejected TLS certificate does not cause a retry loop', t => {
  const socket = new tls.TLSSocket(new net.Socket());
  t.mock.method(tls, 'connect', () => socket);
  const connection = new IrcConnection(
    { ...createNetworkInput(), id: 'tls', tls: true, workspaceOpen: true, hasPassword: false },
    { onEvent() {} },
  );
  t.after(() => { connection.dispose(); socket.destroy(); });
  connection.connect();
  socket.authorizationError = new Error('certificate has expired');
  socket.emit('error', socket.authorizationError);
  socket.emit('close');
  connection.networkAvailable();
  assert.equal(connection.state.phase, 'offline');
  assert.equal(connection.state.reconnectAt, undefined);
  assert.equal(connection.lifecycle.reconnectTimer, null);
});

for (const location of ['country:Germany', 'amsterdam']) {
  test(`missing credentials for ${location} stop retries without a direct fallback`, async t => {
    const direct = t.mock.method(net, 'connect', () => assert.fail('Unexpected direct connection'));
    const connection = new IrcConnection(
      { ...createNetworkInput(), id: 'vpn', nordVpnLocation: location, workspaceOpen: true, hasPassword: false },
      { onEvent() {} },
    );
    t.after(() => connection.dispose());
    connection.connect();
    await waitFor(() => connection.state.phase === 'offline');
    assert.equal(connection.lifecycle.reconnectTimer, null);
    connection.networkAvailable();
    assert.equal(connection.state.phase, 'offline');
    assert.equal(direct.mock.callCount(), 0);
  });
}
