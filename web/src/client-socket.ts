import { clientMessageLimitBytes, clientMessageSchema, decodeServer, encode } from '../../shared/protocol-messages.js';
import type { ClientMessage, ServerMessage } from '../../shared/protocol-messages.js';
import { GatewaySocketClosedError, isGatewaySocketClosedError } from './gateway.js';

export type SocketHandle = {
  send: (message: ClientMessage) => void;
  close: () => void;
};

export type SocketCallbacks = {
  onMessage: (message: ServerMessage) => void;
  onOpen?: () => void;
  onClose?: () => void;
};

export type ClientSocketInstrumentation = {
  onClose?: () => void;
  onCreate?: () => void;
  onInvalidReceive?: (payloadCharacters: number) => void;
  onOpen?: () => void;
  onReceive?: (type: ServerMessage['type'], payloadCharacters: number) => void;
  onSend?: (type: ClientMessage['type'], payloadCharacters: number) => void;
};

type WebSocketLocation = Pick<Location, 'host' | 'protocol'>;
type PulseteImportMeta = ImportMeta & {
  env?: {
    VITE_PULSETE_WS_ORIGIN?: string;
  };
};

const normalizeWebSocketOrigin = (origin: string) => origin.replace(/\/$/, '');

const resolveConfiguredWebSocketOrigin = () => {
  const origin = (import.meta as PulseteImportMeta).env?.VITE_PULSETE_WS_ORIGIN;
  if (!origin) {
    return null;
  }
  return normalizeWebSocketOrigin(origin);
};

export const resolveWebSocketUrl = (
  location: WebSocketLocation,
  configuredOrigin = resolveConfiguredWebSocketOrigin(),
) => {
  if (configuredOrigin) {
    return `${normalizeWebSocketOrigin(configuredOrigin)}/ws`;
  }
  const protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${location.host}/ws`;
};

const closeSocket = (socket: WebSocket) => {
  try {
    socket.close();
  } catch {
    // Ignore browser close failures; callers only need the transport retired.
  }
};

export const connectSocket = ({
  onMessage,
  onOpen,
  onClose,
}: SocketCallbacks, instrumentation?: ClientSocketInstrumentation): SocketHandle => {
  const socket = new WebSocket(resolveWebSocketUrl(window.location));
  instrumentation?.onCreate?.();
  let closed = false;

  const cleanup = () => {
    window.removeEventListener('online', handleOnline);
    socket.removeEventListener('open', handleOpen);
    socket.removeEventListener('message', handleMessage);
    socket.removeEventListener('close', handleClose);
  };
  const retireSocket = () => {
    if (closed) {
      return;
    }
    closed = true;
    cleanup();
    instrumentation?.onClose?.();
    onClose?.();
  };
  const closeAndRetireSocket = () => {
    closeSocket(socket);
    retireSocket();
  };
  function handleOpen() {
    if (!closed) {
      window.addEventListener('online', handleOnline);
      instrumentation?.onOpen?.();
      onOpen?.();
    }
  }
  function handleOnline() {
    if (closed || socket.readyState !== WebSocket.OPEN) return;
    try {
      handle.send({ type: 'network.available' });
    } catch (error) {
      if (!isGatewaySocketClosedError(error)) throw error;
    }
  }
  function handleMessage(event: MessageEvent) {
    if (closed) {
      return;
    }
    const payload = String(event.data);
    try {
      const message = decodeServer(payload);
      instrumentation?.onReceive?.(message.type, payload.length);
      onMessage(message);
    } catch (error) {
      instrumentation?.onInvalidReceive?.(payload.length);
      console.error('Invalid websocket payload', error);
      closeAndRetireSocket();
    }
  }
  function handleClose() {
    retireSocket();
  }

  socket.addEventListener('open', handleOpen);
  socket.addEventListener('message', handleMessage);
  socket.addEventListener('close', handleClose);

  const handle: SocketHandle = {
    send(message) {
      const parsed = clientMessageSchema.parse(message);
      if (socket.readyState !== WebSocket.OPEN) {
        closeAndRetireSocket();
        throw new GatewaySocketClosedError();
      }
      const payload = encode(parsed);
      if (new TextEncoder().encode(payload).byteLength > clientMessageLimitBytes) {
        throw new Error('Message too long to send. Shorten it or send it in parts.');
      }
      try {
        socket.send(payload);
      } catch (cause) {
        closeAndRetireSocket();
        throw new GatewaySocketClosedError({ cause });
      }
      instrumentation?.onSend?.(parsed.type, payload.length);
    },
    close() {
      closeAndRetireSocket();
    },
  };
  return handle;
};
