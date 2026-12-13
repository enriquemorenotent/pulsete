<p align="center">
  <img src="public/pulsete-logo.svg" width="280" alt="Pulsete">
</p>

<p align="center">
  <strong>A local-first IRC client that keeps your workspace and history alive through disconnects.</strong>
</p>

<p align="center">
  <a href="https://github.com/enriquemorenotent/pulsete/releases/latest">
    <img alt="Latest release" src="https://img.shields.io/github/v/release/enriquemorenotent/pulsete?style=flat-square">
  </a>
  <a href="https://github.com/enriquemorenotent/pulsete/releases/download/v0.1.70/pulsete_0.1.70_amd64.deb">
    <img alt="Ubuntu deb package" src="https://img.shields.io/badge/Ubuntu%2024.04-.deb-E95420?style=flat-square&logo=ubuntu&logoColor=white">
  </a>
  <a href="./LICENSE">
    <img alt="MIT license" src="https://img.shields.io/badge/license-MIT-2ea44f?style=flat-square">
  </a>
</p>

<p align="center">
  <a href="https://enriquemorenotent.github.io/pulsete/">Website</a>
  ·
  <a href="https://github.com/enriquemorenotent/pulsete/releases/latest">Download</a>
  ·
  <a href="./docs/product-model.md">Product model</a>
  ·
  <a href="./.github/workflows/desktop-release.yml">Release workflow</a>
</p>

Pulsete is built for IRC users who want a desktop workspace that belongs to
them, not to the current socket connection. Networks can disconnect, reconnect,
or stay offline without hiding the local transcript and workspace state.

The current packaged desktop target is Ubuntu 24.04 on amd64. Windows and macOS
packaging are planned, but not part of the current release flow yet.

## Highlights

| | |
| --- | --- |
| Durable workspace | Saved networks, buffers, watchlist entries, muted nicks, and history survive restarts. |
| Local-first history | Transcripts are stored in SQLite and remain readable without an IRC connection. |
| Unified inbox | See unread private messages, mentions and keyword matches across all networks. Keep pinned messages in **Saved**. |
| Desktop notifications | Each chat groups new messages in one alert. Click it to jump to the message in the preview without clearing earlier unread messages. |
| Resume on startup | Turn on **Resume where I left off** in **Preferences → General** to reopen your last chat and reconnect active networks. |
| Automatic reconnect | Pulsete keeps trying after a connection drops. Use **Retry now** to skip the countdown or **Stop** to stay offline. |
| Sending messages | Messages appear in chat immediately. If the server takes over 300 ms to confirm, one spinner appears beside the newest pending message. |
| Unconfirmed messages | On networks that confirm sends, Pulsete keeps unconfirmed text after a disconnect or restart. Edit it, retry it, or dismiss it without sending. |
| Offline catch-up | On supported networks, Pulsete checks for missed messages when you reconnect and adds them to the inbox without sending alerts. |
| Encrypted backups | Protect your backup with a password. Pulsete checks that it can restore the file before you download it. |
| Offline-friendly UI | Disconnected networks stay visible, with channel and query logs still selectable. |
| Native Ubuntu package | GitHub Releases ship an Electron desktop app as a `.deb` for Ubuntu 24.04. |
| APT updates | The `.deb` registers the Pulsete APT repository so later updates arrive through `apt upgrade`. |
| Browser-fast development | The day-to-day development loop runs in the browser before packaging the desktop app. |

## Install On Ubuntu

Download the latest package from [GitHub Releases][latest-release], or install
the current amd64 package directly:

```sh
curl -fLO https://github.com/enriquemorenotent/pulsete/releases/download/v0.1.70/pulsete_0.1.70_amd64.deb
sudo apt install ./pulsete_0.1.70_amd64.deb
```

Installing the `.deb` also installs the Pulsete APT source and signing key.
Future releases can be installed with the normal Ubuntu update flow:

```sh
sudo apt update
sudo apt upgrade
```

[latest-release]: https://github.com/enriquemorenotent/pulsete/releases/latest

## Desktop Zoom

Use **Ctrl++** (or **Ctrl+=**) to enlarge the whole app, **Ctrl+-** to shrink it,
and **Ctrl+0** to return to 100%. Number-pad plus and minus also work. Zoom ranges
from 50% to 200% and is remembered on this computer in `desktop-zoom.json` in the
app's data folder. These shortcuts do not require a menu bar.

## Development

Pulsete is built with React, Vite, Node.js, Electron, and SQLite.

Use Node.js 24:

```sh
nvm use
npm ci
```

Run the browser-based development environment:

```sh
npm run dev
```

Development clears React timing records every five seconds to avoid accumulating
serialized component props. To keep those records for a dedicated profiling session,
run `VITE_RETAIN_REACT_TIMINGS=1 npm run dev`. Production is unaffected.

The dev server uses a local Node process on port `18487` and a Vite web client
on port `18473`.

## Validation

Run the main checks before committing changes:

```sh
npm run typecheck
npm test
npm run lint:file-length
```

Build the Ubuntu desktop package locally:

```sh
npm run dist:linux
```

The generated `.deb` is written to `release/`.

## Backup and Restore

Open **Preferences → Backup → Export Backup**. Enter and confirm a password
of at least 12 characters. **Keep the password somewhere safe. Pulsete can’t
recover it.** The encrypted file includes your chat history, drafts, settings,
networks, and the key for saved passwords.

Before downloading a backup, Pulsete decrypts it and opens a temporary copy.
It checks the database, saved credentials, and workspace without connecting to
IRC or replacing your profile. The finished file must fit the 512 MiB restore
limit. Large histories can take a while to check.

To restore, select **Choose Backup**, enter the password if prompted, then
select **Replace and import**. Pulsete checks the file before disconnecting
or replacing any data. An incorrect password or damaged file leaves the
current profile intact. A successful restore keeps a local, unencrypted copy
of the previous database and key in `backups/pre-restore-*` in the app’s
data folder.

New exports use the encrypted `pulsete.backup.v3` format. Versions through
0.1.66 cannot open these files. Pulsete still imports older unencrypted v1
and v2 backups without a password. Creating a new export leaves existing
backup files unchanged.

## Data Locations

New or previously empty app profiles include Libera.Chat and OFTC as saved
networks, using TLS on port 6697. They do not connect or join channels until
you choose to connect. You can edit the generated guest nickname first.
Existing network lists are preserved, and deleted defaults stay deleted.
Development networks and history are never included in the installer.

The browser development environment stores data in `./data` by default. You can
override that with `PULSETE_DATA_DIR`.

The packaged desktop app uses Electron's `userData` directory instead. On Linux,
that is normally under `~/.config/Pulsete`. This keeps installed app data
separate from development data.

## Release Flow

Build and test a candidate before publishing:

```sh
npm version patch --no-git-tag-version
git add package.json package-lock.json
git commit -m "Prepare release candidate"
git push origin main
gh workflow run desktop-release.yml --ref main
```

`Desktop Release` builds one candidate package. It downloads the currently
published release and runs two disposable Ubuntu 24.04 containers: a fresh
candidate install, and an upgrade from the published version. Both must start
Pulsete, show a desktop window, serve its page and JavaScript, and stay running.
The upgrade also starts the old version first and preserves its profile.
Nothing is installed on your computer.

When the run succeeds, copy the SHA-256 from its summary and promote it:

```sh
gh workflow run promote-release.yml --ref main \
  -f candidate_run_id=RUN_ID -f expected_sha256=SHA256
```

Keep the candidate commit at a branch tip until promotion completes; if `main`
has advanced, push a release branch pointing to that commit. Promotion requires
a successful candidate run on `main`, matching verification results, commit,
package metadata and checksum. It refuses promotion if the published baseline
has changed: build and test a new candidate in that case. Existing release
records and tags cannot be replaced. Direct tag pushes no longer publish.
The candidate build runs the shared CI checks. Promotion reuses that result
only when its commit matches the successful candidate and the package checksum matches.

Promotion uploads the exact tested package, then publishes that same version
and checksum to signed APT. A final Ubuntu container installs the retained old
release, uses its installed signing key and repository configuration, waits up
to five minutes for APT availability, checks the downloaded package checksum,
and runs normal `apt-get upgrade` followed by the startup check. A failed final
check makes promotion fail, but does not undo or replace the published release.
Inspect the results before retrying; a full promotion rerun deliberately refuses
an existing tag. GitHub Actions can rerun only failed jobs after publication.

Candidate packages, the baseline package, checksums, startup logs and exit
statuses are retained as run artifacts for 90 days (`pulsete-linux-amd64-deb`,
`release-verification`, and `published-release-verification`). Expired candidate
artifacts require a new build. The `Pages` workflow also republishes the landing
page on pushes to `main`, keeping APT on the latest published release.

To test the installation scripts locally without installing on the host, use
Docker and two existing packages (candidate version must be newer):

```sh
bash scripts/release-checks/verify.sh candidate /path/to/candidate.deb /path/to/old.deb /tmp/pulsete-results
```

The containers use a virtual 1280×820 display and Electron's `--no-sandbox`
flag because they run as root. These are package/startup smoke checks; they do
not test host desktop integration, sandbox policy, or interactive IRC behavior.
GitHub artifact handoff, release creation, signing secrets, Pages deployment,
and public APT propagation need a real release to verify end to end. Running
`verify.sh published` only reads the existing public repository and tests it
inside a container; it never publishes anything.

## Repository Layout

- `web/` - React client
- `server/` - local API server, persistence, and IRC integration
- `desktop/` - Electron shell
- `site/` - GitHub Pages landing page
- `shared/` - shared types and protocol helpers
- `tests/` - Node test suite
- `docs/` - product and code organization notes
- `scripts/` - build and maintenance scripts

## License

Pulsete is released under the [MIT License](./LICENSE).

### NordVPN proxies

In a network's editor, use **Servers → NordVPN proxy** to select a location.
Enter the **service username and password** from Nord Account's manual setup page;
these differ from your normal Nord Account login. Credentials are stored encrypted
locally and shared by all connections. Leave both credential fields blank to keep
saved credentials. Each connection saves its own location; choose **Direct
connection** to stop using a proxy. Saving a different location reconnects an active
connection.

The dropdown offers 111 VPN countries from the pinned Gluetun v3.41.3 server
catalog, plus the existing SOCKS5 locations. Country selections need Docker Engine
running locally, permission to use Docker, and `/dev/net/tun` (Linux). Each IRC
connection gets its own Gluetun container with a firewall, a randomly assigned
loopback-only proxy port, and a random proxy password. Pulsete waits for the VPN
health check before sending IRC traffic. Your host NordVPN settings are not changed.

The first country connection downloads the pinned Gluetun image. Startup can take a
few minutes. Service credentials are passed in temporary owner-only files, not
command arguments; normal disconnect and application shutdown remove the container
and these files. Failed cleanup stays tracked and retries every five seconds while
Pulsete is running, with another attempt during shutdown. If Pulsete is forcibly
killed or Docker remains unavailable when it exits, cleanup may not finish: inspect containers labeled `org.pulsete.vpn=true` and
remove only the unused `pulsete-vpn-*` containers. Temporary credential directories
are named `pulsete-vpn-*` under the OS temporary directory and can be removed after
their containers have stopped.

Available servers and countries can change, and simultaneous tunnels count toward
your NordVPN account's connection limits. Selecting a country does not guarantee
that a working server is available. A failed tunnel never falls back to direct IRC.
Keep **Use TLS** enabled for encryption between the VPN server and IRC server.

The country list is generated from:
`docker run --rm qmcgaw/gluetun:v3.41.3 format-servers -nordvpn -format json`
(filter OpenVPN servers with UDP support). Update the catalog and pinned image
together. Provider setup: https://github.com/qdm12/gluetun-wiki/blob/main/setup/providers/nordvpn.md

### External content and account VPNs

Images, avatars, videos, and page previews are fetched by Pulsete for their owning
account. VPN accounts use their existing tunnel (including DNS via encrypted DNS
through that tunnel); SOCKS5 accounts use their configured proxy. A stopped or
unavailable route blocks loading, with no direct fallback. Preview caches are
separate by account and connection state. Requests forward neither browser
cookies nor referrers, and responses are not cached by the browser.

Remote content without an identifiable account is blocked when any saved account
uses a VPN or proxy. Local uploaded images remain available. External content is
limited to public HTTP/HTTPS destinations and supported image/video formats up
to 20 MiB; SVG and embedded webpages are not loaded. Redirect destinations are
checked again before being fetched.

Opening an external link asks for confirmation: the browser uses its own network
connection and cookies, not the account's VPN. This routing does not hide IRC
account names, real-name fields, or other information sent to the IRC network.

When Real name is blank, registration sends the neutral value `IRC user`, never
the saved connection label. Explicit real names are sent unchanged. This applies
on the next connection; it does not erase values already seen by an IRC server.
The account editor warns about matching usernames, explicit real names, or
NickServ/SASL accounts among profiles using the same server address. The warning
does not block saving and cannot detect aliases for other servers on that network.
