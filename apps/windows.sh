#!/bin/bash
# Makes target/apps/Octropy-Design-windows-x64-setup.exe, on Linux. Needs Blood 0.0.28, clang 19 with lld-link, makensis, the
# Windows SDK and C library (XWIN=<folder with crt/ and sdk/>, as `cargo xwin` keeps them) and Microsoft's WebView2 package from
# nuget.org, unpacked (WEBVIEW2=<that folder>). OCTROPY=<folder with octropy-node.exe and version.json> brings that along.
# OUT=<folder> puts the installer elsewhere.
set -euo pipefail
cd "$(dirname "$0")/.."
: "${WEBVIEW2:?WEBVIEW2=<the unpacked Microsoft.Web.WebView2 package>}"
x=${XWIN:-$HOME/.cache/cargo-xwin/xwin}
if [ -d /usr/lib/llvm-19/bin ]; then export BLOOD_LLVM_BIN=${BLOOD_LLVM_BIN:-/usr/lib/llvm-19/bin}; fi
# For any 64-bit Intel or AMD: Blood by itself builds for processors of 2013 and later.
export BLOOD_CPU=x86-64
# A plain Windows does not have Microsoft's C library, so it goes into the program: the linker finds the whole one under the
# name of the small one that only points at its DLL.
mkdir -p target/winlib && cp "$x/crt/lib/x86_64/libvcruntime.lib" target/winlib/vcruntime.lib
export INCLUDE="$x/crt/include;$x/sdk/include/ucrt;$x/sdk/include/um;$x/sdk/include/shared;$x/sdk/include/winrt;$WEBVIEW2/build/native/include"
export LIB="$PWD/target/winlib;$x/crt/lib/x86_64;$x/sdk/lib/um/x86_64;$x/sdk/lib/ucrt/x86_64;$WEBVIEW2/build/native/x64"
(cd blood && blood build app --release --target x86_64-pc-windows-msvc -o ../target/release/design.exe)
version=$(sed -n 's/.*version: *"\([^"]*\)".*/\1/p' blood/app/package.blood | head -1)
out=${OUT:-$PWD/target/apps}; mkdir -p "$out"; out=$(cd "$out" && pwd)
makensis -V2 -DVERSION="$version" ${OCTROPY:+-DOCTROPY="$OCTROPY"} -DEXE="$PWD/target/release/design.exe" -DOUT="$out/Octropy-Design-windows-x64-setup.exe" apps/windows.nsi
ls -lh "$out"/*.exe
