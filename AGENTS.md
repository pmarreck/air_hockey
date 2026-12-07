# Air Hockey

Read [INTENT.md](INTENT.md), [PLAN.md](PLAN.md), and the architecture and
handoff sections in [README.md](README.md). Use the shared parent agent
instructions when available. Run the canonical Nix build and `./test` before
committing code. Keep build artifacts in Nix outputs, private evidence under
`logs/`, and certificates and other local configuration under `.local/`.

Keep the simulation independent of Canvas, the DOM, clocks, networking, and
pointer events. Keep quantities and coordinate units explicit. Route the
simulation's floating-point arithmetic through pinned CoreMath Worth programs.
Compile those programs once. Test the bundled worker or browser artifact when
a build-time substitution changes what ships.

Run replays from explicit starting state and ordered inputs. Assert exact
canonical state checksums across peers. Require working negative controls for
desync repair and for offline install assets. Keep physics compatibility tied
to the shipped source and math bytes. Give host authority, guest input, and
signaling separate interfaces so the Roc + Joy experiment can replace one at a
time. Preserve the original fixtures when resolving drift.
