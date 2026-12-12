# Air Hockey

[![Mechatron Prime CI](https://img.shields.io/endpoint?url=https%3A%2F%2Fthelio-nixos.tail66c90.ts.net%2Fbadges%2Fair_hockey.json&style=for-the-badge)](https://thelio-nixos.tail66c90.ts.net/mechatron-prime/)

A touch-first air hockey game for phones that two people in the same room can
play over Wi-Fi with no server at all. Practice against “HI”, the game's
Heuristic Intelligence, or pair two devices by scanning each other's QR codes,
and the match runs directly between them.

**Play it at <https://pmarreck.github.io/air_hockey/>.** On an iPhone, open it in
Safari and choose **Share → Add to Home Screen** to install it. On Android,
choose **Install** in the game's menu, or open the browser's menu and choose
**Install app** or **Add to Home screen**. The installed game plays practice
offline and updates itself from its menu.

## Playing

The game opens with practice waiting: tap the table to start playing “HI”.
Drag anywhere on your half of the table to steer your paddle; arrow keys work
on a desktop when the table has focus. Under a finger the paddle rides just
above your fingertip, toward the other player, so your finger does not hide
it; near your own end it comes back under your finger, so you can still reach
the end wall. With a mouse or trackpad, no press is needed: the paddle follows
the pointer anywhere over the table. Hold the button down and the paddle
lifts, and the mouse carries it through the air, over the puck, at its usual
top speed; let go and it comes down. A click on the table
takes the mouse for the game (pointer lock): the pointer hides and stays on
the table, and the paddle moves as far as the mouse does, stopping at the
walls and the middle line. Press Esc to let go of the mouse, which pauses
the game; click the table to play on. The first player to seven wins, unless
you change that under **Look inside**. “HI”
has four levels: Easy, Medium, Hard and Pro. Easier levels
react later and move their paddle more slowly; Pro plays at full strength.
At the start and after each goal it holds back for a second and a half,
guarding its goal, so you can get into place. Once a game is under way,
**Pause** takes the place of **Practice** and stops the table, and a tap on
the table plays on; in a match with a friend, either player can pause or
resume for both. With a mouse or trackpad as the main pointer, as on a
desktop, Esc pauses instead and there is no Pause button. The **Air**
switch turns off the table's air: the blower spins down over a second and the
puck drags to a stop. Either player can flip it while the puck is in play,
and the air stays off until one of them flips it back. **Swap
sides** moves the controls to the table's other side for the other hand.

**Look inside** turns the table over to show its underside and its
settings: the score that wins, the sizes of the puck, paddles and
goals, the puck's and paddles' weights, how bouncy and how grippy the
paddles, rails and posts are, the table's friction with the air on and off,
air drag, the top speeds, and a slope toward one goal. **Reset to defaults**
puts them all back. Each device keeps its own. The settings change between
games. In practice a change sets up a fresh match; in a match with a friend
the host's settings travel to the guest when the match starts, and the guest
can look but not change them. Practice waits for a tap before it starts, from
its button as when the game opens, so there is always a moment between games.
Opened mid-game, Look inside pauses the table, for both players with a
friend, and **End this game** ends it there, for both: practice starts fresh,
and with a friend both tables go back to 0 to 0.

Once a game is over, a big **Rematch** button sits over the middle of the
table. With a friend it shows for both players, whether the game was won or
ended early, and either player's tap starts the next game for both without
pairing again, on the host's table as it is then, so the host can change the
table first. In practice it shows after a won game and sets up a fresh one,
waiting for the tap. The scoreboard keeps a tally of games won by each side,
under each player's name: a game ended early counts for nobody, and pairing
again, or going between practice and a friend, starts it at 0. The host's
page keeps the tally, counting a game once its final goal is confirmed, and
sends it to the guest's. Only the host, or a player
practicing, can **Reset game tally**, after a yes in a dialog.

Lift your finger and your paddle lifts too: it shows half see-through, stays
where it was, and the puck slides under it. Touch down again and it flies
there at its usual top speed, over the puck, and lands. Set it down partly
over a puck stuck against a rail or in a corner and it catches the puck under
its rim, as on a real table: drag the puck out, then lift to let it go.

The table makes sound from your first touch: a clack for the paddle, a knock
for the rails, a ringing post, the puck dropping into a goal, and the blower's
hum, each heard from where it happened. **Sound** in the controls turns it off
or on. With sound on, the game plays even when an iPhone is set to silent, as
a music app does. An iPhone lets a page start sound only from a quick tap,
never from a drag, so the touch that starts practice starts it as the finger
lifts; if the sound is still held back, as after playing on from a drag or
coming back to the app, **Tap for sound** shows over the far half of the
table.

To play someone nearby, both devices join the same Wi-Fi, then:

1. One player chooses **Host**. Their screen shows an invite as a QR code.
2. The other chooses **Join** and **Scan with camera**, or scans the invite
   with the phone's own camera app, which opens it as a link.
3. The joining device shows a reply code. The host taps **Scan with camera**
   and scans it.

The two connect as soon as the host takes the reply. Devices without a camera
can copy each code and paste it on the other device instead. The paddles and
goals are twice regulation size so a paddle shows around a fingertip.

## Technology

- **Simulation in Roc, with reproducible floating point.** The physics and the
  lockstep match engine are [Roc](https://www.roc-lang.org/) (0.1.0) compiled to
  WebAssembly on a small custom platform with a Zig host. Every rounding
  floating-point operation (add, subtract, multiply, divide, hypot, exp) calls
  [CORE-MATH](https://core-math.gitlabpages.inria.fr/)'s correctly rounded
  functions in another Wasm module, so every device computes the same bits.
  The build fails if any native float arithmetic remains in the simulation.
- **Interface in Roc on Joy.** The controls, scoreboard and pairing lobby are a
  [Joy](https://github.com/niclas-ahden/joy) app, Roc in the Elm architecture,
  compiled to its own Wasm module.
- **Sound without recordings.** Every sound is synthesized in Web Audio from
  noise and tones ([web/audio.mjs](web/audio.mjs)). Hits are read from
  successive game states ([web/sounds.mjs](web/sounds.mjs)): between
  collisions the puck keeps its direction, so a turn or a gain in speed is a
  hit, as hard as the change in its velocity. The simulation never knows
  sound exists.
- **JavaScript at the edges.** The Canvas renderer, touch input, WebRTC,
  pairing codes, the camera, sound and the offline service worker are plain
  ES modules with no build step: the browser offers those APIs to JavaScript
  only, and neither Roc nor Joy wraps them yet.
- **QR codes.** [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator)
  (MIT) draws them and [jsQR](https://github.com/cozmo/jsQR) (Apache-2.0) reads
  them from the camera, since Safari gives web pages no QR reader. They are the
  game's only third-party JavaScript.
- **Nix builds everything.** `nix build` fetches every input by hash (Roc,
  Joy, CORE-MATH, the QR libraries) and runs the unit tests; the result is a
  static site. GitHub Actions runs the complete test gate, including the
  browser tests, and publishes the tested build to GitHub Pages.

## Networking model

**No servers.** Any static host can serve the game's files; after that, the
two devices need only each other.

**Pairing by codes.** WebRTC connects two browsers directly, but each must
first learn the other's session description, which ordinarily a signaling
server would pass along. Here the players carry it: a code holds only what a
data channel needs from a description (the ICE username and password, the
DTLS certificate fingerprint and role, and the UDP address candidates), packed
into about 150 characters of base64url, and the receiving device rebuilds a
standard description from it ([web/codes.mjs](web/codes.mjs)). The host's code
is its offer and the guest's is its answer. Shown as a QR code, the host's
code is also a link, so a phone's camera app opens the game straight to it.

**Same local network.** There is no STUN or TURN server, so the devices must
reach each other directly on one network. Browsers hide their local addresses
behind random `.local` names that only devices on the same network can
resolve over mDNS. If two devices cannot find or reach each other, the host
says which of those went wrong within 15 seconds of taking the reply, using
WebRTC's statistics. A reply scanned again, or a second tap on Connect, waits
on the first.

**The same build.** Two devices play only on the very same build. Each
compares the other's build label, and a fingerprint of the rules (the core
math, the Roc core and the lockstep and protocol modules), before playing,
and tells its player whose game is out of date; that stays on screen when the
other device leaves.

**Deterministic lockstep.** Each device simulates the whole match at 120 ticks
per second from the same inputs, so only inputs cross the network. Two data
channels carry them: inputs go unreliable and unordered, repeated until
acknowledged, so a lost packet never holds up later ones, and control messages
go reliable and ordered. Inputs are scheduled a few ticks ahead; the host
sets that delay from the measured round trip and adjusts it during the match.
When the other player's input is late, a device waits briefly, then predicts
it by repeating their last input and rewinds when the real one arrives. Both
devices compare checksums of the game state once a second, and on a mismatch
the host's snapshot repairs the guest. See
[docs/plan_context/lockstep.md](docs/plan_context/lockstep.md).

**A known trap.** Firefox on a Windows PC that also has Hyper-V or WSL network
adapters sends its mDNS on a virtual adapter instead of Wi-Fi, and on a
network Windows calls Public its firewall rules do not apply, so other devices
cannot find it. Chromium-based browsers on the same PC pair normally. To pair
from Firefox there, add the game's host name to
`media.peerconnection.ice.obfuscate_host_addresses.blocklist` in
`about:config`, which lets that site see the PC's real local address.

## Physics

The table is a full-size 8 ft machine in SI units: four collision substeps per
tick, puck and paddle collisions with restitution, rounded goal posts, and
goals that count when the whole puck crosses the line. Friction where the puck
slides across a paddle, post or rail trades sideways speed for spin and back,
so a glancing strike spins the puck and the spin bends its next carom; two
white dots on the puck show it turning. Table friction and air drag that grows
with the square of the speed slow the puck. The drag is far stronger than real
air's, a choice for a table shrunk onto a phone; the other coefficients are
physically motivated starting values awaiting measurement from a real table.
Only a goal serves the puck again. A paddle on the table stops against a puck
that cannot get out of its way, held by the rails, a post or the other
paddle: pressed into a corner, the puck stays there, still, and squeezed
between the paddles it is held. A puck at rest against an end wall, where no
paddle can get behind it, is fetched by setting a lifted paddle down on it
and dragging it out, as the practice opponent does. A lifted paddle touches
nothing and flies toward its aim at its usual top speed: a finger lifting
leaves it where it is, and a held mouse button carries it. A paddle set
down with the puck under part of it carries the puck at its own velocity until
it lifts, when the puck slides off at that speed. Each player's input carries
their air switch, and the air is on while the two switches agree. The air level
ramps between full and off over a second; below full the puck also drags on
the table, braked by up to 5 m/s every second, and its spin by up to 100 rad/s.
A digest of the game state counts the paddles' lifted and carrying flags only
when one is set, and the air only below full, so the replays recorded before
either existed still pin the physics. The simulation is
[core/Physics.roc](core/Physics.roc). Its adjustable numbers are one record of
whole-number settings, [core/Settings.roc](core/Settings.roc), which the
interface compiles too. A new match turns them into a world (radii, posts,
restitution, grip, friction, speeds, the winning score) with one correctly
rounded division each, which lands on the same double as the decimal it
spells, so the defaults give exactly the constants the physics had before, and
the world rides in every state, so a repair snapshot carries it too. The
checksum leaves it out. Every setting sits on its slider's steps. Settings
hold each other to what plays: the goal widens, to its slider's next step, to
let the puck through, and a paddle is at most three times as wide as
the puck, or a puck at rest against a side rail on the middle line would be out
of every paddle's reach. A won match stands still while its clock runs on, so
a lockstep session goes on confirming ticks after the last goal. Recorded
replays in `tests/` pin its exact results, one of them on a table with every
setting changed. The v5 lifting replay and the v4 replays, which version 5
plays identically, were recorded from the Roc core itself, as were the v3 ones
before paddles stopped against a held puck; the v1 and v2
ones came from an independent JavaScript copy of the physics, retired once
the Roc core matched it bit for bit. The earlier versions' replays stay in
`tests/fixtures`.

## Development

```sh
./test     # build, then run every test
./run      # serve the build at http://127.0.0.1:8080
```

`./test` builds the site with Nix, which runs the unit tests: the Roc core
against recorded replay fixtures, lockstep peers over a simulated lossy network
with desync repair, either player pausing, flipping the air or ending the
match, either player asking for the next one on the same link, the
host's tally of games won reaching the guest, and the air read only from
confirmed frames, so a late network burst during its spin-up cannot report
it going off or replace the status of a pause, pairing codes
from real browsers' descriptions, QR round trips, the practice opponent's
levels, lifting, landing and carrying, a finger's paddle shown above the
fingertip, a taken mouse's moves held to the paddle's half, the air switch, and tables with changed
settings: each setting's effect, a minute of play on tables at the ranges'
corners, every puck fitting the goals, and a resting puck always within a
paddle's reach. On Linux it then drives headless Chromium, as a sandboxed Nix build that
Mechatron Prime runs too:

- two phone-sized tabs pair and play in lockstep over injected delay and loss
  with matching checksums, the guest steering by touch, its paddle above its
  finger, and by a mouse: hovering, lifting the paddle while its button is
  held, and moving the paddle by its own motion once a press takes it; the
  mouse letting go pausing the match for both, and a press on the table
  playing on;
  the host's table settings reaching the guest, who
  sees them read-only, the guest ending the game from Look inside and
  asking for a rematch, Rematch over the middle of the table, the next game
  on the host's changed table won by the guest and counted on both pages,
  and the host alone resetting that tally after a yes; then practice offline,
  where Look inside ends a game and changes the table, which is drawn
  bigger, kept on the device and reset, and Rematch follows a won game with
  “HI”'s wins counted;
- the layout at phone, tablet, desktop, sideways-phone and dual-screen
  sizes, every control fitting beside the table with Install shown (two to
  a row on a phone turned sideways, one to a row otherwise), and the
  wordmark on its two lines in its three colors; then every size from 320
  by 320 to 1440 by 1220 CSS pixels, waiting, sides swapped and in play,
  with nothing overlapping, leaving the screen or scrolling the page; and on
  a desktop, with a mouse and no touch, no Pause button, a click on the
  table starting practice and taking the mouse, its letting go pausing, and
  a click playing on;
- an installed copy updating itself to a newly served build;
- two pages pairing by camera alone, through Chromium's fake camera;
- a host paired with an older build saying whose game is out of date, and
  still saying so after the connection drops;
- each sound audible, unclipped, louder for harder hits and placed left to
  right, and the game silent until the first click and once sound is off; a
  first press on **Sound** plays the sound rather than turning it off; on a
  page that, like an iPhone, holds sound back from a drag, a touch starts
  practice as it lifts and **Tap for sound** lets the sound play;
- the game's sound recorded from a virtual speaker (a PulseAudio null sink):
  silent before the first click, heard after it without clipping, and
  silent again once sound is off;
- the site served under a path, as GitHub Pages serves it;
- each player's browser in its own network namespace, pairing on one virtual
  network and failing with a reason on two
  ([tests/networks.mjs](tests/networks.mjs)); this needs unprivileged user
  namespaces.

Phones need an HTTPS origin they trust for the camera and installation. The
built-in server can terminate TLS (`AH_TLS_CERT`, `AH_TLS_KEY`, `AH_HOST`,
`AH_PORT`). On Linux with systemd and Tailscale, `./serve-tailnet` serves the
current build to your tailnet at `https://<machine>.<tailnet>.ts.net:9090`
using the machine's tailnet certificate (`./serve-tailnet --stop` takes it
down).

### Layout

- `core/`: the Roc simulation (`Physics.roc`), its settings (`Settings.roc`,
  shared with the interface), the practice opponent (`Opponent.roc`),
  lockstep engine (`Lockstep.roc`) and its Wasm platform with the Zig host.
- `ui/`: the Joy interface (`app.roc`) with its lobby, the events it hears
  and the effects it asks for (`Events.roc`, `Commands.roc`), the back of the
  table (`Inside.roc`), invite parsing and opponent levels.
- `web/`: the page, the match's shared shape (`match.mjs`), the renderer (`table.mjs`), the
  lockstep link, pairing (`pairing.mjs`, `codes.mjs`, `qr.mjs`, `scan.mjs`),
  the practice opponent's levels, the service worker, and the card apps show
  for a pasted link (`preview.jpg`, made by `scripts/record-preview.mjs`).
- `tests/`: unit and browser tests and the replay fixtures. The replays of
  earlier physics versions stay in [tests/fixtures](tests/fixtures) as a
  record of how those versions played.
- [PLAN.md](PLAN.md) lists the work left, and [INTENT.md](INTENT.md) the
  project's purpose.

## License

MIT; see [LICENSE](LICENSE). The site ships the licenses of what it includes
(CORE-MATH, Zig's runtime, musl, wasi-libc, Joy, joy-html, qrcode-generator
and jsQR) under `licenses/`.
