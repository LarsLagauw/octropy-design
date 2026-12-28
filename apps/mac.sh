#!/bin/bash
# Makes target/apps/Octropy Design.app and a disk image of it. OCTROPY=<folder with Octropy.app and version.json> brings that along. SIGN="Developer ID Application: …" signs it for other computers.
set -euo pipefail
cd "$(dirname "$0")/.."
cargo build --release
version=$(sed -n 's/^version = "\(.*\)"/\1/p' Cargo.toml | head -1)
mkdir -p target/apps; work=$(mktemp -d target/apps/work.XXXXXX)
app="$work/Octropy Design.app"
mkdir -p "$app/Contents/MacOS" "$app/Contents/Resources" "$work/icon.iconset"
sed "s/VERSION/$version/" apps/Info.plist > "$app/Contents/Info.plist"
cp target/release/design "$app/Contents/MacOS/octropy-design"
cp -R apps/Example.design LICENSE NOTICE.md licenses "$app/Contents/Resources/"
if [ -n "${OCTROPY:-}" ]; then mkdir "$app/Contents/Resources/octropy"; cp -R "$OCTROPY/Octropy.app" "$OCTROPY/version.json" "$app/Contents/Resources/octropy/"; fi
for s in 16 32 128 256 512; do
  sips -z $s $s apps/icon.png --out "$work/icon.iconset/icon_${s}x$s.png" >/dev/null
  sips -z $((s * 2)) $((s * 2)) apps/icon.png --out "$work/icon.iconset/icon_${s}x$s@2x.png" >/dev/null
done
iconutil -c icns "$work/icon.iconset" -o "$app/Contents/Resources/icon.icns"
if [ -n "${SIGN:-}" ]; then codesign --force --options runtime --timestamp --sign "$SIGN" "$app"; else codesign --force --sign - "$app"; fi
mkdir "$work/image"; cp -R "$app" "$work/image/"; ln -s /Applications "$work/image/Applications"
hdiutil create -quiet -ov -volname "Octropy Design" -srcfolder "$work/image" -format UDZO target/apps/Octropy-Design-macos-arm64.dmg
rm -rf "target/apps/Octropy Design.app"; mv "$app" target/apps/
rm -rf "${work:?}"
du -sh target/apps/Octropy*
