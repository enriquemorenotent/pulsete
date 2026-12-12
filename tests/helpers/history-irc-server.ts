import assert from 'node:assert/strict';
import net from 'node:net';

export const stamp = (seconds: number) => new Date(Date.UTC(2026, 0, 3) + seconds * 1000).toISOString();

type Responder = (request: string, send: (...lines: string[]) => void, session: number) => void;

export const historyIrcServer = async (respond: Responder, options: {
  limit?: number; support?: boolean; capabilities?: string[];
} = {}) => {
  let session = 0;
  let latest: net.Socket | undefined;
  const sockets = new Set<net.Socket>();
  const received: string[] = [];
  const server = net.createServer(socket => {
    sockets.add(socket);
    latest = socket;
    const visit = ++session;
    let nick = '';
    let buffer = '';
    let user = false;
    let ready = false;
    let sent = false;
    const send = (...lines: string[]) => socket.write(lines.join('\r\n') + '\r\n');
    socket.setEncoding('utf8');
    socket.on('error', () => {});
    socket.on('close', () => sockets.delete(socket));
    socket.on('data', chunk => {
      const lines = (buffer + chunk).split('\r\n');
      buffer = lines.pop()!;
      for (const line of lines) {
        received.push(line);
        if (line === 'CAP LS 302') {
          const history = options.support === false ? '' : 'batch draft/chathistory ';
          send(':irc.example CAP * LS :' + history + ['message-tags', 'server-time', ...options.capabilities ?? []].join(' '));
        } else if (line.startsWith('CAP REQ :')) {
          send(':irc.example CAP * ACK :' + line.slice(9));
        } else if (line === 'CAP END') ready = true;
        else if (line.startsWith('NICK ')) nick = line.slice(5);
        else if (line.startsWith('USER ')) user = true;
        else if (line.startsWith('JOIN ')) send(':' + nick + '!user@example ' + line);
        else if (line.startsWith('CHATHISTORY ')) respond(line, send, visit);
        if (ready && user && nick && !sent) {
          sent = true;
          send('@time=' + stamp(visit * 100) + ' :irc.example 001 ' + nick + ' :Welcome',
            ':irc.example 005 ' + nick + ' CHATHISTORY=' + (options.limit ?? 3) + ' :are supported by this server',
            ':irc.example 376 ' + nick + ' :End of MOTD');
        }
      }
    });
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  return {
    port: address.port,
    received,
    drop() { latest?.destroy(); },
    get visits() { return session; },
    send(...lines: string[]) { latest!.write(lines.join('\r\n') + '\r\n'); },
    close() {
      for (const socket of sockets) socket.destroy();
      return new Promise<void>(resolve => server.close(() => resolve()));
    },
  };
};

export const batch = (target: string, ...lines: string[]) => [
  '@draft/chathistory-end :irc.example BATCH +log chathistory ' + target,
  ...lines, ':irc.example BATCH -log',
];

export const replay = (at: number, id: string, from: string, target: string, text: string) =>
  '@batch=log;time=' + stamp(at) + (id ? ';msgid=' + id : '') +
  ' :' + from + '!user@' + from + '.example PRIVMSG ' + target + ' :' + text;
