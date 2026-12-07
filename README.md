# Air Hockey

A touch-first air hockey prototype for two phones on shared Wi-Fi. The host
plays the near side and shows a QR invite. There is also an offline practice
mode against the computer. Drag anywhere on your half of the table to steer
your paddle. The first player to seven wins. Arrow keys work on desktop when the table has focus.

## Run it

```sh
./test
./run
```

Open `http://127.0.0.1:8080` on the same machine. The default listener is
loopback. Use two tabs to exercise Host → QR invite → Join in browser.

For actual phones, serve the same build and signaling routes on one HTTPS
origin the phones trust. The built-in server can terminate HTTPS.

```sh
AH_HOST=0.0.0.0 AH_PORT=8443 \
AH_TLS_CERT=/path/to/certificate.pem AH_TLS_KEY=/path/to/private-key.pem \
AH_PUBLIC_ORIGIN=https://hockey.example.net:8443 ./run
```

Use your real origin and a certificate valid for that name. A reverse proxy
can also terminate TLS. Set `AH_PUBLIC_ORIGIN` to the externally visible
origin and proxy both the app and `/api/rooms` to the same server. If testing
with the Internet disconnected, make sure the HTTPS name still resolves to
the signaling server over the local network.

### Serve it to a tailnet

On a Linux machine running systemd and Tailscale, one command serves the
current build to every device on your tailnet:

```sh
./serve-tailnet          # deploy, or redeploy after changes
./serve-tailnet --stop   # take it down
```

The build runs as a user service on `127.0.0.1:9090`, and Tailscale serves
the same port over HTTPS to the tailnet only, using the machine's tailnet
certificate. Open `https://<machine>.<tailnet>.ts.net:9090` with the full
tailnet name. The certificate does not cover the short machine name or the IP
address, and browsers report those as a TLS error. Set `AH_TAILNET_PORT` to
use another port. The helper refuses the ports Funnel can open (443, 8443 and
10000). It also refuses any serve entry it did not record creating, even one
laid out like its own.

Any tailnet device can load the game and play practice. Pairing uses no
STUN or TURN relay, a deliberate choice for now, so the two devices must
reach each other directly on one local network. Browsers hide their local
addresses behind mDNS names that only that network can resolve. If the
devices cannot find or reach each other within 15 seconds, both say which
of the two went wrong instead of waiting. Devices on different networks
that are connected only by Tailscale are not expected to pair, because
Tailscale does not carry mDNS.

An iPhone could not join a game hosted in Firefox on a Windows PC on the
same home network. A packet capture showed the iPhone asking for the PC's
mDNS names with no answer, and Firefox sending no mDNS on that network at
all. Two settings on the PC caused it. Windows treated the network as
Public, where Firefox's firewall rules (allowed on Private networks only)
do not apply. And Firefox's mDNS service used a Hyper-V virtual adapter
that Windows ranks above Wi-Fi. Edge on the same PC paired at once. To pair
from Firefox on such a PC, add the game's host name to
`media.peerconnection.ice.obfuscate_host_addresses.blocklist` in
`about:config`; Firefox then offers that site its real local address.

### Install on a phone

Open the HTTPS URL in Safari and use **Share → Add to Home Screen**. The
same QR URL shows the invite, **Install app** and **Join in browser** when
opened outside the installed app. When the OS opens the installed app with
the invite URL, it joins directly. If the scanner opens Safari again, copy
the invite, open the Home Screen app and paste it under **Join**. Pairing
doesn't rely on an OS file or MIME association. Reload once online so the
offline cache finishes, then you can practice offline.

## Architecture

- `web/physics.mjs` advances a single fixed 120 Hz tick with four collision
  substeps. Coordinates are in meters, speed is in meters per second, and
  spin is in radians per second. The planar model includes table friction,
  air drag that grows with the square of the speed, moving paddle impacts,
  restitution, friction between sliding surfaces that trades sideways speed
  for spin and back, rounded posts, and goals that count when the whole puck
  crosses the line. The table is based on a full-size 8 ft machine, with
  paddles and goal mouths twice regulation size (physics version 2) so a
  paddle shows around a fingertip on a phone. The air drag is far stronger
  than real air's, a game-feel choice for a table shrunk onto a phone; the
  other coefficients are physically motivated starting values awaiting
  measurement from a real table. A puck at rest against an end wall, where
  no paddle can reach behind it, is served again from that half. Puck loft
  and out-of-plane motion are outside this model. The version 1 replays stay
  in [tests/fixtures/physics-v1](tests/fixtures/physics-v1) as a record.
- `web/core.mjs` compiles and reuses parameterized CoreMath Worth functions.
  Both peers verify the same pinned Wasm bytes. The physics and wire-code
  content and Wasm digest determine the compatibility ID. Canvas layout and
  input presentation use browser arithmetic outside the simulation.
- `core/` is the game's simulation in Roc, compiled to `core.wasm`. Its
  physics step and practice opponent port `web/physics.mjs`, whose floating
  point it reproduces bit for bit. Every rounding float operation (add,
  subtract, multiply, divide, hypot and exp) calls a CoreMath export through
  a small Zig host, wasm to wasm, and the build disassembles `core.wasm` and
  fails if any native float arithmetic remains. `web/core-wasm.mjs` binds the
  two modules and checks both digests.
  The JavaScript physics stays as the reference the tests compare against.
- `core/Lockstep.roc` runs a match as deterministic lockstep. Each peer
  simulates both mallets from the same inputs, scheduled a few ticks ahead.
  It freezes briefly when the other player's input is late, then predicts
  by repeating that player's last input, rewinding to the confirmed state
  when the real input arrives, and stalls past a 36-tick window. Peers
  compare checksums once per simulated second; on a mismatch the host's
  snapshot repairs the guest. A digest covers the tick, score, puck state
  and both mallet positions. See
  [docs/plan_context/lockstep.md](docs/plan_context/lockstep.md).
- `web/lockstep.mjs` carries a session over two RTCDataChannels: binary
  input packets on an unreliable unordered channel, repeated until
  acknowledged, and JSON control messages (hello, latency pings, start,
  repair, snapshot, delay changes) on a reliable ordered one. The host sets
  the input delay from the measured round trip and adjusts it during the
  match; a peer whose timeline runs ahead of the other's holds a tick at a
  time.
- `ui/` is the interface around the table, a [Joy](https://github.com/niclas-ahden/joy)
  app in Roc compiled to `ui.wasm`: the mode, scores, status line and the
  pairing lobby, including invite parsing. `web/app.mjs` keeps the table,
  the frame loop, touch input, WebRTC and pairing; it reports what happens
  as events on the app's `air/events` subscription, and the app answers
  with effects (play, open or close the lobby, copy, install), all as Wire
  bytes through `web/ui.mjs`. The page's grid lays the app's header,
  scoreboard and footer out around the canvas, which stays outside Joy.
- `server.mjs` serves the PWA and holds short-lived offer/answer rooms.
  It serves the invite QR and keeps the host polling token out of the
  invite. No simulation runs on the server. The network pilot uses no
  STUN or TURN. The machines need a local route to each other and must
  resolve each other's mDNS names. `web/pairing.mjs` gives up 15 seconds
  after both descriptions are exchanged and reports, from WebRTC's
  statistics, whether no address pair was found or none connected. Each new
  connection or disconnect recovery uses a fresh invite.

## Handoff

`./test` builds the actual PWA and runs tests on its shipped Roc core and
CoreMath binaries: bit-exact parity with the reference physics, replay
fixtures, lockstep peers over a simulated lossy network with desync
repair, signaling, and icon assets. On Linux it also runs Chromium with two
mobile-sized tabs playing in lockstep over WebRTC with injected delay and
loss, touch input and offline reloading. Then it runs each player's Chromium
in its own network namespace, as separate devices
([tests/networks.mjs](tests/networks.mjs)): on one virtual network the
guest joins from the invite and both play in lockstep over a direct
connection; on two networks that share only the server, both players are
told within the deadline that the other device could not be found. The
namespaces need unprivileged user namespaces.

The simulation and lockstep core are Roc on a custom wasm platform, and the
interface is Roc on Joy; Canvas, touch, WebRTC, pairing and the service
worker stay in JavaScript. Notes on the port are in
[docs/plan_context/roc-joy.md](docs/plan_context/roc-joy.md). The first
real-device pass is tracked in [PLAN.md](PLAN.md).

References: [USAA air hockey rules](https://goldstandardairhockey.com/usaa-official-rules-of-air-hockey/),
[MDN WebRTC data channels](https://developer.mozilla.org/en-US/docs/Web/API/WebRTC_API/Using_data_channels),
[MDN PWA installation](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable),
[Joy](https://github.com/niclas-ahden/joy).
