# Air Hockey

A touch-first air hockey prototype for two phones on shared Wi-Fi. The host
plays the near side and shows a QR invite. There is also an offline practice
mode against the computer. Drag anywhere on your half of the table to steer
your mallet. The first player to seven wins. Arrow keys work on desktop when the table has focus.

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
STUN or TURN, so it is expected to work between devices on the same local
network. Pairing between devices on different networks that are connected
only by Tailscale has not been tested.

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
  spin is in radians per second. The planar model includes low drag, moving
  mallet impacts, restitution, tangential friction, rounded posts, and
  goals that count when the whole puck crosses the line. The table is based
  on a full-size 8 ft machine. Puck loft and out-of-plane motion are outside
  this model. The coefficients are physically motivated starting values
  awaiting measurement from a real table.
- `web/core.mjs` compiles and reuses parameterized CoreMath Worth functions.
  Both peers verify the same pinned Wasm bytes. The physics and wire-code
  content and Wasm digest determine the compatibility ID. Canvas layout and
  input presentation use browser arithmetic outside the simulation.
- `web/protocol.mjs` sends the two accepted mallet targets for every tick,
  batching up to four ticks on a reliable ordered RTCDataChannel. The guest
  replays those inputs. The host sends an initial snapshot, checksums once
  per simulated second, and a repair snapshot on mismatch. A digest
  contains the tick, score, puck state and both mallet positions.
- `server.mjs` serves the PWA and holds short-lived offer/answer rooms.
  It serves the invite QR and keeps the host polling token out of the
  invite. No simulation runs on the server. The network pilot uses no
  STUN or TURN. The machines need a local route to each other. Each new
  connection or disconnect recovery uses a fresh invite.

## Handoff

`./test` builds the actual PWA and runs tests on its shipped CoreMath
binary, deterministic replay and desync recovery, signaling, and icon
assets. On Linux it also runs Chromium with two mobile-sized tabs,
WebRTC, touch input and offline reloading.

For a Roc + Joy follow-on, start by exposing the same pure `step` interface
and reusing the replay inputs and state digests. Test the pinned CoreMath
host boundary inside a Joy app, then bring across touch, Canvas, WebRTC,
and installation separately. The current browser code is a runnable
reference. The first real-device pass is tracked in [PLAN.md](PLAN.md).

References: [USAA air hockey rules](https://goldstandardairhockey.com/usaa-official-rules-of-air-hockey/),
[MDN WebRTC data channels](https://developer.mozilla.org/en-US/docs/Web/API/WebRTC_API/Using_data_channels),
[MDN PWA installation](https://developer.mozilla.org/en-US/docs/Web/Progressive_web_apps/Guides/Making_PWAs_installable),
[Joy](https://github.com/niclas-ahden/joy).
