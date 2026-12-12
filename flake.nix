{
  description = "Air Hockey, a mobile WebRTC and CoreMath pilot";
  inputs.nixpkgs.url = "github:NixOS/nixpkgs/78cc855faf4382e44b781c23bf9f456b924ef0e2";
  inputs.core-math-wasm.url = "github:pmarreck/core_math_wasm/a439edcd600fbece1699b4e2c374d7cd111ffbfe";
  outputs = { self, nixpkgs, core-math-wasm }: let
    systems = [ "x86_64-linux" "aarch64-linux" "aarch64-darwin" ];
    each = nixpkgs.lib.genAttrs systems;
  in {
    packages = each (system: let
      pkgs = nixpkgs.legacyPackages.${system};
      math = core-math-wasm.lib.mkBatch { inherit system; preset = "3d-essentials"; };
      # QR codes for pairing without a server: qrcode-generator draws them and
      # jsQR reads them from the camera, since Safari offers pages no QR
      # reader. Both are dependency-free, pinned by their registry hashes and
      # shipped unmodified with their licenses.
      qrLibraries = let
        jsqr = pkgs.fetchurl {
          url = "https://registry.npmjs.org/jsqr/-/jsqr-1.4.0.tgz";
          hash = "sha512-dxLob7q65Xg2DvstYkRpkYtmKm2sPJ9oFhrhmudT1dZvNFFTlroai3AWSpLey/w5vMcLBXRgOJsbXpdN9HzU/A==";
        };
        generator = pkgs.fetchurl {
          url = "https://registry.npmjs.org/qrcode-generator/-/qrcode-generator-2.0.4.tgz";
          hash = "sha512-mZSiP6RnbHl4xL2Ap5HfkjLnmxfKcPWpWe/c+5XxCuetEenqmNFf1FH/ftXPCtFG5/TDobjsjz6sSNL0Sr8Z9g==";
        };
      in pkgs.runCommand "air-hockey-qr-libraries" { } ''
        mkdir -p "$out/vendor" "$out/licenses/jsqr" "$out/licenses/qrcode-generator" jsqr generator
        tar -xzf ${jsqr} -C jsqr
        tar -xzf ${generator} -C generator
        install -m444 jsqr/package/dist/jsQR.js "$out/vendor/jsQR.js"
        install -m444 jsqr/package/LICENSE "$out/licenses/jsqr/LICENSE"
        install -m444 generator/package/dist/qrcode.mjs "$out/vendor/qrcode.mjs"
        # qrcode-generator states its MIT license in its source header.
        {
          sed -n '1,16p' generator/package/dist/qrcode.mjs
          printf '\n%s\n' 'Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:' \
            'The above copyright notice and this permission notice shall be included in all copies or substantial portions of the Software.' \
            'THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.'
        } > "$out/licenses/qrcode-generator/LICENSE"
      '';
      # The Roc 0.1.0 release binary (tag 0.1.0, commit ee835686), pinned by hash.
      rocRelease = {
        x86_64-linux = { asset = "linux_x86_64"; hash = "sha256-QPPkP3YtvxhZcgFzmm9kW63NBe2/nqNTgFxUU6kzbP0="; };
        aarch64-linux = { asset = "linux_arm64"; hash = "sha256-Y1w4oBKP3HfP5PIl7NLiE+JPBP5l48y6/qXKIOBB0B8="; };
        aarch64-darwin = { asset = "macos_apple_silicon"; hash = "sha256-YUPtfrK1vrrvpsS0j5fe3g6XZE1P3gdrYlgHbL7PxQQ="; };
      }.${system};
      roc = pkgs.stdenvNoCC.mkDerivation {
        pname = "roc";
        version = "0.1.0";
        src = pkgs.fetchurl {
          url = "https://github.com/roc-lang/roc/releases/download/0.1.0/roc-${rocRelease.asset}-0.1.0.tar.gz";
          inherit (rocRelease) hash;
        };
        sourceRoot = ".";
        dontConfigure = true;
        dontBuild = true;
        dontFixup = true;
        installPhase = ''
          runHook preInstall
          install -Dm755 "$(find . -name roc -type f | head -n 1)" "$out/bin/roc"
          runHook postInstall
        '';
        meta.mainProgram = "roc";
      };
      # The deterministic core: Roc physics on a small wasm platform whose host
      # forwards math to core_math_wasm, bound by the embedder as an import.
      core = pkgs.stdenvNoCC.mkDerivation {
        pname = "air-hockey-core";
        version = "0.1.0";
        src = pkgs.lib.fileset.toSource { root = ./core; fileset = ./core; };
        # wabt disassembles the result for the arithmetic check below.
        nativeBuildInputs = [ roc pkgs.zig_0_17 pkgs.wabt ];
        strictDeps = true;
        dontConfigure = true;
        buildPhase = ''
          runHook preBuild
          export HOME="$TMPDIR/home" XDG_CACHE_HOME="$TMPDIR/cache"
          export ZIG_GLOBAL_CACHE_DIR="$TMPDIR/zig-global" ZIG_LOCAL_CACHE_DIR="$TMPDIR/zig-local"
          mkdir -p "$HOME" platform/targets/wasm32
          zig build-obj -target wasm32-freestanding -O ReleaseSmall -fno-entry \
            platform/host.zig -femit-bin=platform/targets/wasm32/host.wasm
          roc fmt --check .
          roc check main.roc
          roc test main.roc
          roc build --target=wasm32 --opt=speed --output=core.wasm main.roc
          # Every rounding float operation must be a core_math_wasm call.
          bash ${./scripts/check-core-arithmetic.bash} core.wasm
          runHook postBuild
        '';
        installPhase = ''
          runHook preInstall
          install -Dm444 core.wasm "$out/core.wasm"
          runHook postInstall
        '';
      };
    in {
      # The interface: a Joy app built offline against the pinned Joy and
      # joy-html release bundles. Joy 0.35.0 pins exactly Roc 0.1.0.
      ui = let
        joy = pkgs.fetchurl {
          url = "https://github.com/niclas-ahden/joy/releases/download/0.35.0/FtRCTy7CSPSdS2vLzGJPwYfcGurQfoaADXPNT8aJBBCr.tar.zst";
          hash = "sha256-M4IqsmDSxNVnRG+aXfL/MNyRWjYdySzAW4g/L/QkysI=";
        };
        html = pkgs.fetchurl {
          url = "https://github.com/niclas-ahden/joy-html/releases/download/0.18.0/6XAQypURmG12GNMHHZmjcXVGtctYy52mmPZoaUMWejRK.tar.zst";
          hash = "sha256-6FlEAvDWaBqEcgS/vPG/HzM3AcpnvG2vYKwJgYEwbt4=";
        };
        # Both are Apache-2.0 without a NOTICE file; the site ships Joy's
        # runtime and a wasm module linked with Joy's host and joy-html.
        joyLicense = pkgs.fetchurl {
          url = "https://raw.githubusercontent.com/niclas-ahden/joy/0.35.0/LICENSE";
          hash = "sha256-SMDH9eoIbe2Cu+SUXT73Wz6koEWlGOHIr4pf2pOT5kQ=";
        };
        htmlLicense = pkgs.fetchurl {
          url = "https://raw.githubusercontent.com/niclas-ahden/joy-html/0.18.0/LICENSE";
          hash = "sha256-SMDH9eoIbe2Cu+SUXT73Wz6koEWlGOHIr4pf2pOT5kQ=";
        };
      in pkgs.stdenvNoCC.mkDerivation {
        pname = "air-hockey-ui";
        version = "0.1.0";
        src = pkgs.lib.fileset.toSource { root = ./ui; fileset = ./ui; };
        nativeBuildInputs = [ roc pkgs.zstd pkgs.gnutar ];
        strictDeps = true;
        dontConfigure = true;
        buildPhase = ''
          runHook preBuild
          export HOME="$TMPDIR/home" XDG_CACHE_HOME="$TMPDIR/cache"
          # The table's settings are one file the core and the interface share.
          install -m644 ${./core/Settings.roc} Settings.roc
          roc fmt --check ./*.roc
          mkdir -p "$HOME" joy html
          tar --zstd -xf ${joy} -C joy
          tar --zstd -xf ${html} -C html
          # The committed app names both packages by URL; build against the
          # unpacked copies instead, and point the platform at the same joy-html.
          sed -i 's|html: "https://[^"]*joy-html[^"]*"|html: "../html/main.roc"|' joy/main.roc
          sed -i -e 's|pf: platform "https://[^"]*"|pf: platform "joy/main.roc"|' \
                 -e 's|html: "https://[^"]*"|html: "html/main.roc"|' app.roc
          roc check app.roc
          roc test app.roc
          roc build --target=wasm32 --opt=size --output=ui.wasm app.roc
          runHook postBuild
        '';
        installPhase = ''
          runHook preInstall
          install -Dm444 ui.wasm "$out/ui.wasm"
          install -Dm444 joy/www/runtime.js "$out/joy-runtime.js"
          install -Dm444 ${joyLicense} "$out/licenses/joy/LICENSE"
          install -Dm444 ${htmlLicense} "$out/licenses/joy-html/LICENSE"
          runHook postInstall
        '';
      };
      inherit roc core qrLibraries;
      default = pkgs.stdenvNoCC.mkDerivation {
        pname = "air-hockey";
        version = "0.1.0";
        src = pkgs.lib.fileset.toSource {
          root = ./.;
          # The tests hold the page's world fields to the core's sources.
          fileset = pkgs.lib.fileset.unions [ ./web ./scripts/package.mjs ./tests ./server.mjs ./core/Physics.roc ./core/main.roc ];
        };
        strictDeps = true;
        nativeBuildInputs = [ pkgs.nodejs pkgs.makeWrapper ];
        dontBuild = true;
        installPhase = ''
          runHook preInstall
          mkdir -p "$out/bin" "$out/share/air-hockey"
          cp server.mjs "$out/share/air-hockey/"
          node scripts/package.mjs "$out/share/air-hockey/web" ${math} \
            '${self.rev or self.dirtyRev or "source"}' '${if self ? revCount then toString self.revCount else ""}' ${core} \
            ${self.packages.${system}.ui} ${qrLibraries}
          makeWrapper ${pkgs.lib.getExe pkgs.nodejs} "$out/bin/air-hockey" \
            --add-flags "$out/share/air-hockey/server.mjs"
          runHook postInstall
        '';
        doInstallCheck = true;
        installCheckPhase = ''
          runHook preInstallCheck
          export HOME="$TMPDIR/home" XDG_RUNTIME_DIR="$TMPDIR/runtime"
          mkdir -m 700 -p "$HOME" "$XDG_RUNTIME_DIR"
          AIR_HOCKEY_PRODUCT="$out" node --test tests/*.test.mjs
          runHook postInstallCheck
        '';
        meta.mainProgram = "air-hockey";
      };
    } // nixpkgs.lib.optionalAttrs pkgs.stdenv.hostPlatform.isLinux {
      browser-check = pkgs.writeShellApplication {
        name = "air-hockey-browser-check";
        # util-linux and iproute2 give each player of tests/networks.mjs its
        # own network namespace, without root. PulseAudio gives
        # tests/speaker.mjs a virtual speaker to record Chromium's sound from.
        runtimeInputs = [ pkgs.nodejs pkgs.util-linux pkgs.iproute2 pkgs.pulseaudio ];
        text = ''
          export AIR_HOCKEY_PRODUCT="$1" CHROMIUM=${pkgs.lib.getExe pkgs.chromium}
          # Most of tests/networks.mjs is deliberate waiting (a reply taken
          # 45 s late, then the connection deadline), so it runs beside the
          # others, in network namespaces of its own, and reports last.
          networks=$(mktemp)
          unshare --user --map-root-user --net node ${./tests}/networks.mjs >"$networks" 2>&1 &
          pid=$!
          trap 'kill "$pid" 2>/dev/null || true' EXIT
          node ${./tests}/browser.mjs
          node ${./tests}/builds.mjs
          node ${./tests}/layout.mjs
          node ${./tests}/update.mjs
          node ${./tests}/camera.mjs
          node ${./tests}/subpath.mjs
          node ${./tests}/audio.mjs
          node ${./tests}/speaker.mjs
          status=0
          wait "$pid" || status=$?
          trap - EXIT
          cat "$networks"
          exit "$status"
        '';
      };
      # The browser checks as a sandboxed build, so a CI that builds the
      # flake's checks runs them too. The sandbox has only a loopback
      # interface, and WebRTC finds no addresses on loopback, so the checks
      # run in a network namespace of their own with one virtual interface;
      # tests/networks.mjs makes further namespaces inside it. Chromium gets
      # fonts of its own.
      browser-run = pkgs.runCommand "air-hockey-browser-run" {
        nativeBuildInputs = [ self.packages.${system}.browser-check pkgs.util-linux pkgs.iproute2 ];
        FONTCONFIG_FILE = pkgs.makeFontsConf { fontDirectories = [ pkgs.dejavu_fonts ]; };
      } ''
        export HOME="$TMPDIR/home"
        mkdir -p "$HOME"
        unshare --user --map-root-user --net sh -euc '
          ip link set lo up
          ip link add table0 type dummy
          ip link set table0 multicast on
          ip addr add 10.42.0.1/24 dev table0
          ip link set table0 up
          ip route add default dev table0
          air-hockey-browser-check "$1"
        ' sh ${self.packages.${system}.default}
        touch "$out"
      '';
      # Publishes a built site to this machine's tailnet; see ./serve-tailnet.
      serve-tailnet = pkgs.writeShellApplication {
        name = "air-hockey-serve-tailnet";
        runtimeInputs = [ pkgs.curl pkgs.jq ];
        text = builtins.readFile ./scripts/serve-tailnet.bash;
      };
      serve-tailnet-check = pkgs.runCommand "air-hockey-serve-tailnet-check" {
        nativeBuildInputs = [ pkgs.nodejs ];
      } ''
        export HOME="$TMPDIR/home"
        mkdir -p "$HOME"
        SERVE_TAILNET=${self.packages.${system}.serve-tailnet}/bin/air-hockey-serve-tailnet \
          node --test ${./tests/serve-tailnet.check.mjs}
        touch "$out"
      '';
    });
    checks = each (system: { site = self.packages.${system}.default; }
      // nixpkgs.lib.optionalAttrs (self.packages.${system} ? serve-tailnet-check) {
        serve-tailnet = self.packages.${system}.serve-tailnet-check;
        browser = self.packages.${system}.browser-run;
      });
  };
}
