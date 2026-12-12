import type { PickDccFile } from '../shared/dcc.js';
import { closeNordVpnTunnels } from './nordvpn-tunnel.js';
import { createServer, type Server } from 'node:http';
import { resolveAppPaths, type AppPathInput } from './app-paths.js';
import { createHttpHandler } from './http-router.js';
import { RuntimeHost } from './runtime-host.js';
import { attachWebSocketServer } from './ws-server.js';
import {
  createClientAuthentication,
  createClientBootstrapUrl,
} from './client-authentication.js';

export type PulseteServerOptions = AppPathInput & {
  assetRoot?: string;
  host?: string;
  port?: number;
};

export type PulseteServerHandle = {
  clientUrl: string;
  networkAvailable: () => void;
  close: () => Promise<void>;
  host: string;
  port: number;
  server: Server;
  url: string;
};

export const startPulseteServer = async (options: PulseteServerOptions = {}, pickDccFile?: PickDccFile): Promise<PulseteServerHandle> => {
  const listenHost = options.host ?? '127.0.0.1';
  const listenPort = options.port ?? Number(process.env.PORT ?? 18487);
  const runtimeHost = new RuntimeHost(resolveAppPaths(options), { seedDefaultNetworks: true, pickDccFile });
  const authentication = createClientAuthentication();
  const server = createServer(createHttpHandler(runtimeHost.http, {
    assetRoot: options.assetRoot,
    authentication,
  }));
  let closed = false;

  attachWebSocketServer(server, runtimeHost.ws, { authentication });
  server.on('close', () => {
    runtimeHost.close();
  });

  await listen(server, listenPort, listenHost, () => {
    closed = true;
    runtimeHost.close();
  });

  const port = resolveListeningPort(server, listenPort);
  const url = `http://${listenHost}:${port}`;
  runtimeHost.resumeOnStartup();
  return {
    clientUrl: createClientBootstrapUrl(url, authentication.bootstrapCredential),
    server,
    host: listenHost,
    port,
    url,
    networkAvailable: () => {
      if (!closed) runtimeHost.networkAvailable();
    },
    close: async () => {
      if (closed) {
        return;
      }
      closed = true;
      runtimeHost.close();
      await runtimeHost.http.dcc?.waitForIdle();
      await closeNordVpnTunnels();
      await closeServer(server);
    },
  };
};

const listen = (
  server: Server,
  port: number,
  host: string,
  onFailure: () => void
) => new Promise<void>((resolve, reject) => {
  const handleError = (error: Error) => {
    onFailure();
    reject(error);
  };
  server.once('error', handleError);
  server.listen(port, host, () => {
    server.off('error', handleError);
    resolve();
  });
});

const closeServer = (server: Server) => new Promise<void>((resolve, reject) => {
  server.close((error) => {
    if (error) {
      reject(error);
      return;
    }
    resolve();
  });
  // A closing renderer may stop consuming a large backup response. Do not wait
  // indefinitely for that HTTP transfer after its window has gone away.
  server.closeAllConnections();
});

const resolveListeningPort = (server: Server, fallback: number) => {
  const address = server.address();
  return typeof address === 'object' && address ? address.port : fallback;
};
