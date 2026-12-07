{
  description = "Air Hockey, a mobile WebRTC and CoreMath pilot";
  inputs.nixpkgs.url = "github:NixOS/nixpkgs/78cc855faf4382e44b781c23bf9f456b924ef0e2";
  inputs.core-math-wasm.url = "github:pmarreck/core_math_wasm/dfb11d68c11defdad9183449e8976258266c0513";
  outputs = { self, nixpkgs, core-math-wasm }: let
    systems = [ "x86_64-linux" "aarch64-linux" "aarch64-darwin" ];
    each = nixpkgs.lib.genAttrs systems;
  in {
    packages = each (system: let
      pkgs = nixpkgs.legacyPackages.${system};
      math = core-math-wasm.lib.mkBatch { inherit system; preset = "3d-essentials"; };
    in {
      default = pkgs.stdenvNoCC.mkDerivation {
        pname = "air-hockey";
        version = "0.1.0";
        src = pkgs.lib.fileset.toSource {
          root = ./.;
          fileset = pkgs.lib.fileset.unions [ ./web ./scripts ./tests ./server.mjs ];
        };
        strictDeps = true;
        nativeBuildInputs = [ pkgs.nodejs pkgs.makeWrapper ];
        nativeInstallCheckInputs = [ pkgs.qrencode ];
        dontBuild = true;
        installPhase = ''
          runHook preInstall
          mkdir -p "$out/bin" "$out/share/air-hockey"
          cp server.mjs "$out/share/air-hockey/"
          node scripts/package.mjs "$out/share/air-hockey/web" ${math} \
            '${self.rev or self.dirtyRev or "source"}' '${if self ? revCount then toString self.revCount else ""}'
          makeWrapper ${pkgs.lib.getExe pkgs.nodejs} "$out/bin/air-hockey" \
            --add-flags "$out/share/air-hockey/server.mjs" --prefix PATH : ${pkgs.lib.makeBinPath [ pkgs.qrencode ]}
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
        runtimeInputs = [ pkgs.nodejs pkgs.qrencode ];
        text = ''
          export AIR_HOCKEY_PRODUCT="$1" CHROMIUM=${pkgs.lib.getExe pkgs.chromium}
          exec node ${./tests}/browser.mjs
        '';
      };
    });
    checks = each (system: { site = self.packages.${system}.default; });
  };
}
