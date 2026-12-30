#!/bin/bash
# Makes target/apps/Octropy-Design-linux-x86_64.deb and the same as a .tar.gz with an install.sh, for other kinds of Linux.
# OCTROPY=<folder with octropy-node and version.json> brings that along. OUT=<folder> puts them elsewhere.
# Needs Blood 0.0.28, clang 19 and the headers of GTK 3 and WebKitGTK 4.1.
set -euo pipefail
cd "$(dirname "$0")/.."
# Debian's own clang is too old for what the program's files are put into it with.
if [ -d /usr/lib/llvm-19/bin ]; then export BLOOD_LLVM_BIN=${BLOOD_LLVM_BIN:-/usr/lib/llvm-19/bin}; fi
# For any 64-bit Intel or AMD: Blood by itself builds for processors of 2013 and later.
export BLOOD_CPU=x86-64
(cd blood && blood build app --release -o ../target/release/design)
version=$(sed -n 's/.*version: *"\([^"]*\)".*/\1/p' blood/app/package.blood | head -1) arch=$(uname -m | sed 's/x86_64/amd64/;s/aarch64/arm64/')
out=${OUT:-$PWD/target/apps}; mkdir -p "$out"; out=$(cd "$out" && pwd); work=$(mktemp -d) name=Octropy-Design-linux-$(uname -m)
root=$work/octropy-design-$version
mkdir -p "$root"/usr/bin "$root"/usr/share/{applications,mime/packages,octropy-design,doc/octropy-design,icons/hicolor/scalable/apps}
cp target/release/design "$root/usr/bin/octropy-design"
cp apps/Example.design "$root/usr/share/octropy-design/"
cp -r LICENSE NOTICE.md licenses "$root/usr/share/doc/octropy-design/"
if [ -n "${OCTROPY:-}" ]; then mkdir -p "$root/usr/lib/octropy-design/octropy"; install -m 755 "$OCTROPY/octropy-node" "$root/usr/lib/octropy-design/octropy/"; install -m 644 "$OCTROPY/version.json" "$root/usr/lib/octropy-design/octropy/"; fi
cp apps/icon.svg "$root/usr/share/icons/hicolor/scalable/apps/octropy-design.svg"
cat > "$root/usr/share/applications/octropy-design.desktop" <<D
[Desktop Entry]
Type=Application
Name=Octropy Design
Comment=A design canvas on your own computer
Exec=octropy-design %u
Icon=octropy-design
Categories=Graphics;
MimeType=application/x-octropy-design;x-scheme-handler/octropy-design;
StartupWMClass=octropy-design
D
cat > "$root/usr/share/mime/packages/octropy-design.xml" <<D
<?xml version="1.0" encoding="UTF-8"?>
<mime-info xmlns="http://www.freedesktop.org/standards/shared-mime-info"><mime-type type="application/x-octropy-design"><comment>Octropy Design canvas</comment><glob pattern="*.design"/><icon name="octropy-design"/></mime-type></mime-info>
D
# Debian, Ubuntu and what is like them.
size=$(du -sk "$root/usr" | cut -f1); mkdir "$work/deb"
cat > "$work/control" <<D
Package: octropy-design
Version: $version
Architecture: $arch
Maintainer: Octropy Design
Section: graphics
Priority: optional
Depends: libwebkit2gtk-4.1-0 (>= 2.44), libgtk-3-0t64 | libgtk-3-0, curl
Installed-Size: $size
Description: A design canvas on your own computer
 Every canvas is one file. Nothing leaves the computer by itself.
D
# A .deb is three files in an ar, so this works without Debian's own tools.
echo 2.0 > "$work/deb/debian-binary"
tar -C "$work" --owner=0 --group=0 -cJf "$work/deb/control.tar.xz" ./control
tar -C "$root" --owner=0 --group=0 -cJf "$work/deb/data.tar.xz" ./usr
(cd "$work/deb" && ar rc ../out.deb debian-binary control.tar.xz data.tar.xz); mv "$work/out.deb" "$out/$name.deb"
# Everybody else: unpack, and ./install.sh puts it in your own folder, without a password.
cat > "$root/install.sh" <<'D'
#!/bin/sh
# Puts Octropy Design in ~/.local, for you alone. `./install.sh remove` takes it away again; your canvases stay.
set -eu
here=$(cd "$(dirname "$0")/usr" && pwd); to=${PREFIX:-$HOME/.local}
if [ "${1:-}" = remove ]; then
  rm -f "${to:?}/bin/octropy-design" "${to:?}/share/applications/octropy-design.desktop" "${to:?}/share/mime/packages/octropy-design.xml" "${to:?}/share/icons/hicolor/scalable/apps/octropy-design.svg" "${to:?}/share/octropy-design/Example.design" "${to:?}/lib/octropy-design/octropy/octropy-node" "${to:?}/lib/octropy-design/octropy/version.json"
else
  mkdir -p "$to"; cp -r "$here/." "$to/"
  sed -i "s|^Exec=octropy-design|Exec=$to/bin/octropy-design|" "$to/share/applications/octropy-design.desktop"
fi
update-desktop-database "$to/share/applications" 2>/dev/null || true
update-mime-database "$to/share/mime" 2>/dev/null || true
gtk-update-icon-cache -qtf "$to/share/icons/hicolor" 2>/dev/null || true
echo "Done."
D
chmod +x "$root/install.sh"
tar -C "$work" --owner=0 --group=0 -czf "$out/$name.tar.gz" "octropy-design-$version"
rm -rf "${work:?}"
ls -lh "$out/$name".*
