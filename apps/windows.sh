#!/bin/bash
# Makes target/apps/Octropy-Design-windows-x64-setup.exe, on Linux: needs cargo-xwin and makensis.
# OCTROPY=<folder with octropy-node.exe and version.json> brings that along.
set -euo pipefail
cd "$(dirname "$0")/.."
cargo xwin build --release --target x86_64-pc-windows-msvc
version=$(sed -n 's/^version = "\(.*\)"/\1/p' Cargo.toml | head -1); mkdir -p target/apps
makensis -V2 -DVERSION="$version" ${OCTROPY:+-DOCTROPY="$OCTROPY"} -DEXE="$PWD/target/x86_64-pc-windows-msvc/release/design.exe" -DOUT="$PWD/target/apps/Octropy-Design-windows-x64-setup.exe" apps/windows.nsi
ls -lh target/apps/*.exe
