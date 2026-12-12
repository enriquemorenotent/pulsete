import type WebSocket from 'ws';
import type { NetworkRuntimeState } from '../shared/protocol-chat.js';
import type { RuntimeEvent } from './irc-types.js';
import { requireStoredNetwork } from './runtime-network-guard.js';
import type { RuntimeConnectionManager } from './runtime-connection-manager.js';
import type { RuntimeStore } from './runtime-store.js';

type RuntimeNetworkSessionServiceOptions = Pick<RuntimeStore, 'networks' | 'conversations' | 'session'> & {
  connectionManager: RuntimeConnectionManager;
  reportResumeFailure(networkId: string): void;
};

const isActive = (state: Pick<NetworkRuntimeState, 'phase' | 'reconnectAt'>) =>
  state.phase === 'connected' || state.reconnectAt !== undefined;

export class RuntimeNetworkSessionService {
  constructor(private readonly options: RuntimeNetworkSessionServiceOptions, public resumeEnabled: boolean) {}

  captureActiveNetworks() {
    for (const [id, connection] of this.options.connectionManager.connections) {
      if (isActive(connection.state)) this.options.session.setActive(id, true);
    }
  }

  rememberConnection(event: Extract<RuntimeEvent, { type: 'state' | 'status' }>) {
    if (!this.resumeEnabled) return;
    const { networkId } = event;
    // A server can reject a login and leave the socket open until timeout.
    // Forget that connection even if the user quits immediately.
    if (this.options.connectionManager.connections.get(networkId)?.lifecycle.reconnectBlocked) {
      this.options.session.setActive(networkId, false);
    } else if (event.type === 'state' && event.phase !== 'connecting') {
      // Keep the previous entry through handshakes. Stop, Disconnect and
      // manual QUIT all end offline without a retry deadline.
      this.options.session.setActive(networkId, isActive(event));
    }
  }

  rememberSelection(bufferId: string) {
    if (this.resumeEnabled) this.options.session.selectBuffer(bufferId);
  }

  resumeOnStartup() {
    if (!this.resumeEnabled) return;
    for (const networkId of this.options.session.networkIds()) {
      try {
        this.connect(networkId);
      } catch {
        // A broken profile must not prevent startup or block other networks.
        this.options.connectionManager.disconnect(networkId);
        this.options.session.setActive(networkId, false);
        this.options.reportResumeFailure(networkId);
      }
    }
  }

  networkAvailable() {
    this.options.connectionManager.networkAvailable();
  }

  connect(networkId: string) {
    requireStoredNetwork(this.options.networks, networkId);
    this.options.connectionManager.connect(
      networkId,
      this.options.conversations.listChannels(networkId).map((channel) => channel.name)
    );
    return { messages: [] };
  }

  disconnect(networkId: string) {
    requireStoredNetwork(this.options.networks, networkId);
    // An already-offline connection emits no state change on Disconnect.
    if (this.resumeEnabled) this.options.session.setActive(networkId, false);
    this.options.connectionManager.disconnect(networkId);
  }

  requestChannelList(networkId: string, requester?: WebSocket) {
    requireStoredNetwork(this.options.networks, networkId);
    return this.options.connectionManager.requestChannelList(networkId, requester);
  }

  cancelChannelList(networkId: string, requester: WebSocket) {
    this.options.connectionManager.cancelChannelList(networkId, requester);
  }
}
