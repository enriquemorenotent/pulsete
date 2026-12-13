# Product Model

Pulsete is a local IRC client with durable workspace state. The app should feel
like a chat workspace that can reconnect to IRC, but the transcript and local
organization belong to the user even when the network is offline.

This document captures product intent. It is not an API reference; it is the
behavior future changes should preserve.

## Core Concepts

**Saved network**

A saved network is the user's configured IRC identity and connection profile. It
can exist outside the active workspace. Deleting it is destructive because it
removes the saved profile and its local conversation data.

**Workspace network**

A workspace network is a saved network currently visible in the app workspace.
`workspaceOpen` means "show this network and its buffers in the workspace", not
"the socket is connected". A workspace network can be offline, connecting, or
connected.

Closing a workspace network should remove it from the active workspace without
deleting logs. Opening it again should restore the saved buffers and history.

**Buffer**

A buffer is the local conversation container for a network target. Buffers are
scoped to one network and one IRC target.

- `server` buffers represent network-level status and commands.
- `channel` buffers represent channel transcripts and channel-specific state.
- `query` buffers represent private-message transcripts.

Only channel and query buffers are searchable as conversation history. Server
buffers are operational context, not normal chat history.

**Message**

A message is a durable transcript row in a buffer. Messages keep the network,
target, body, timestamp, kind, author nick, and speaker attribution needed to
render old history after runtime state is gone.

## Workspace Behavior

The workspace should preserve user context across socket failures and app
restarts.

- A network being offline must not hide its logs.
- Offline channels and private chats keep their history visible. Users can edit
  recovered drafts while offline and send them once connected.
- Connecting networks remain visible while the socket handshake is in progress.
- Live IRC state can enrich the UI, but stored workspace state is the baseline.

This distinction matters: network visibility is a workspace decision; socket
phase is runtime state.

## Outgoing messages

On networks with `echo-message` or `labeled-response`, Pulsete saves a chat
message locally before writing it to the connection. The message appears
immediately in the chat. If confirmation takes more than 300 ms, one small
spinner appears beside the newest pending line.

A matching live echo or labeled acknowledgment replaces the pending line and
adds one message to history. A confirmed `/msg` to a channel you haven't joined
leaves the channel closed. Confirmation means the server accepted the message.
It cannot tell you whether another person read it.

After a timeout, disconnect or restart, **Send unconfirmed** keeps the original
text above the composer in the conversation where you typed it, newest first.
A warning in the sidebar helps you find it again. The server might already
have accepted the message. Pulsete never resends it automatically.

- **Retry** sends the original text again to the original target.
- **Edit** opens a separate recovered draft. A newer draft stays intact.
- **Dismiss** removes the local reminder without sending anything.

Networks that offer neither capability keep the existing local transcript and
error handling. Raw IRC commands and service commands stay out of this flow.

## History

History is local-first. The app stores transcript rows in SQLite and should be
able to read them without an IRC connection.

History loading should be buffer-scoped:

- opening a buffer loads recent messages for that buffer;
- loading older history paginates before the current oldest visible message;
- missing or unrelated buffers must not fall back to global history;
- equal timestamps preserve insertion order.

History search is also buffer-scoped. It searches message body, nick, and
speaker nick, returns newest hits first, and includes nearby context around each
hit. Empty searches return no results. Over-large limits are clamped by the
protocol defaults.

Search should remain literal enough for IRC text: punctuation, mixed casing, and
Unicode terms should behave like users expect from "find this text in this
buffer". The SQLite FTS index is an implementation detail for speed, not a
license to turn search into a different product.

## Queries And Nick Changes

IRC private-message identity is messy because users can change nicks. Pulsete
tries to preserve transcript continuity without merging unrelated people.

Query buffers are matched by stable peer identity when the server provides one,
then by network and IRC-case-normalized target. Stable peer identity means an
account identity first, then a userhost identity. Nick identity remains a weak
fallback, not proof that two conversations are the same person.

After a query buffer exists, the buffer id is the transcript identity. The
target nick may change during a PM, but live transcript state and stored logs
must continue to follow the same buffer.

Nick-change events can add aliases so opening a query by a recently observed
nick can return the existing transcript. Empty duplicate query buffers can be
merged away during migration or repair. Message-bearing conflicts may be merged
only when the app has strong evidence they represent the same conversation, such
as the same stable account identity or a directly observed nick-change event.

Nick-change continuity is convenience from directly observed IRC events, not
proof of a stable person identity. The app may retarget or merge private-message
buffers when it saw the nick change happen, but ambiguous alias matches should
stay separate.

Identity migrations are additive. Existing messages keep their raw nick, sender
identity fields, target-derived transcript, and buffer membership unless a later
strong identity match merges duplicate query buffers. When buffers merge,
messages and import batches move to the surviving buffer rather than being
deleted.

`selfNickAliases` records the user's historical self nicks for a query buffer.
This supports old imported or migrated history where "me" was known by a
different nick at the time.

## Speaker Attribution

Stored messages keep both the raw IRC nick and normalized speaker attribution.
The raw nick is what the event carried. The speaker fields describe how the app
should present that row:

- `self` for the local user;
- `peer` for the private-message counterpart;
- `other` for ordinary remote speakers;
- `unknown` when the app cannot be confident.

Runtime attribution can use current connection context, but stored attribution
must be good enough for history rendering after reconnects, imports, and app
restarts.

Stored authorship beats live context. If a row already carries attribution, the
app should render from that stored role and confidence instead of guessing from
the current nick or target. Ambiguous rows should remain unknown rather than
confidently wrong.

## Read State And Unread Counts

Unread state belongs to a buffer. Marking a buffer read clears generic and
priority unread counts and records the latest read message cursor. The app uses
that cursor to place unread dividers when history is visible.

Muted nicks still leave transcript rows in history. Muting hides unread messages
from the inbox and suppresses notifications and unread counts.

### Desktop notifications

When Pulsete is in the background, each channel or private chat with alerts
enabled gets its own notification. Messages that arrive together share one
alert. While the alert is active, new messages update its count and preview.
Pulsete plays at most one notification sound per second across all chats.

Click an alert to bring Pulsete forward and jump to the message in the preview.
As in the Inbox, earlier messages above the visible area stay unread. Closed
chats open in Chat history without reconnecting.

### Inbox

Open **Inbox** in the toolbar or press **Ctrl+K** and choose **Open inbox**.
It always opens on the newest **Unread** page. The badge counts unread private
messages, channel mentions and keyword matches across all networks. Each tab
shows its total across all pages. A message can appear in several tabs but
counts only once in **Unread**.

Select an entry to jump to that exact message. When a jump lands at the live
end of a chat, earlier unread messages above the visible area stay unread.
Closed conversations open in Chat history without reconnecting. Use the
check mark to mark just one message as read. Keyboard focus moves to the next
available message.

Pin a message to keep it in **Saved**. Pinning leaves the message in its
original position in **Unread** until you read it. Pins are local and follow
the lifetime of the original message.

Mentions match the nickname as it appears on screen, even with IRC colors
or formatting. Use **Manage keywords** to follow whole words or phrases.
Changes apply to unread messages, including ones received earlier. Matches
ignore capitalization.

### Resuming a session

Pulsete starts offline by default. Turn on **Resume where I left off** in
**Preferences → General** to reopen your last chat when Pulsete starts.
It reconnects networks that were online or waiting to retry, rejoins open
channels and checks for missed messages on servers that support it.

**Stop**, **Disconnect** and `/quit` keep a network offline. You can still
resume reading a saved chat on that network. Closing a chat or network removes
it from the saved session. Turning the preference off forgets the session and
leaves current connections alone. Importing a backup restores preferences
and history without starting connections from the backup.

### Reconnecting

If a connection drops, Pulsete waits 3 seconds before trying again. After
each failed attempt, the wait grows to 6, 12, 24 and 48 seconds, then stays
at one minute. Each network has its own countdown. A successful login resets it.

Use **Retry now** to skip the wait and keep the current chat open. **Stop**
and **Disconnect** leave that network offline until you connect it again.
If the server rejects your password, check your settings and reconnect manually.

When the computer wakes up or reports that it is back online, Pulsete retries
waiting connections straight away. It checks existing connections before
replacing them, then rejoins your channels after a new login.

### Catching up after a disconnect

On networks with [IRCv3 chat history](https://ircv3.net/specs/extensions/chathistory),
Pulsete checks rejoined channels and open private chats for messages you missed.
If the server can list recent conversations, Pulsete also checks for new private
chats. Recent history shown when you first join a channel stays read.

Missed private messages, mentions and keyword matches appear in **Inbox**
without triggering desktop alerts. Mutes still apply. Reconnecting again keeps
messages you already read marked as read.

The inbox shows which networks are still loading, which have no offline history
and where messages may be missing. Pulsete can only recover messages the server
keeps and allows you to see. If the connection drops during catch-up, Pulsete
tries again the next time it connects.

## Persistence Rules

SQLite is the source of truth for saved networks, workspace state, buffers,
messages, watchlist entries, muted nicks, and migration state. Runtime
connections can be recreated from storage, but storage should not depend on a
live socket to expose history or workspace structure.

Schema migrations must preserve transcripts first. When the local model changes,
prefer adding repair steps and idempotent invariants over assuming every local
database moved through the perfect migration path.

## Design Invariants

- User data should not disappear because IRC is disconnected.
- Closing a workspace network is not deletion.
- Watchlist entries are workspace-level nick watches. Any compatible active
  connection may observe presence for a watched nick.
- Network identity scopes buffers, muted nicks, and private-message matching.
- Server buffers are operational; channel and query buffers are conversational.
- Search, history windows, unread state, and query aliases are buffer-scoped.
- Tests should describe product scenarios, not just storage mechanics.

### Watchlist activity

The Activity button beside each watched nick opens a desktop view of its last
30 days of observed presence. The view combines observations from every
connection for the Watchlist entry, matching its global presence indicator.
Observations are stored locally in SQLite and removed when their Watchlist
entry or source connection is deleted. Old intervals are pruned at startup and hourly; long-running
intervals are clipped to the 30-day window when calculating statistics.

Only backend presence observations contribute. MONITOR replies confirm the
specific nicks they contain; a five-minute MONITOR status refresh restores a
baseline after gaps. ISON replies confirm snapshots, with a six-minute freshness
limit around the five-minute polling schedule. Detection times are approximate,
and polling can miss brief sessions. Thirty-second checkpoints preserve ongoing
observations. Process pauses longer than 90 seconds and restarts leave unknown
gaps rather than extending old observations across them. A crash can lose the
last uncheckpointed seconds.

Overlapping observations count once. Online takes precedence over away, and
either takes precedence over offline. Arrivals on another connection while the
nick is already connected do not count again. Raw observations keep their
connection IDs so existing data can be combined without a migration.

The heatmap divides connected time (online plus away) by observed time for each
local weekday/hour. It never uses disconnected time as offline evidence. Away
time is also available in each cell's details. Arrivals require an observed
offline-to-connected transition within continuous observation; an initial online
baseline is not an arrival. Typical connection times require at least seven
observed dates, five arrivals overall, and arrivals in the leading hour on at
least three separate dates. These describe observed patterns, not predictions.
