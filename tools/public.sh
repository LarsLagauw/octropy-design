#!/bin/bash
# Makes target/public: the source as it goes to github.com/LarsLagauw/octropy-design, one commit for each release. Working papers, experiments and
# our own history stay here. It publishes nothing: look at target/public first, then push from there.
set -euo pipefail
cd "$(dirname "$0")/.."
[ -z "$(git status --porcelain)" ] || echo "Not everything is committed: this is only a try."
version=$(sed -n 's/^version = "\(.*\)"/\1/p' Cargo.toml | head -1); out=target/public
rm -rf "${out:?}"
git clone -q https://github.com/LarsLagauw/octropy-design "$out" 2>/dev/null || git init -q -b main "$out"
git -C "$out" ls-files -z | (cd "$out" && xargs -0 rm -f)
git ls-files -z -- .cargo .gitignore Cargo.lock Cargo.toml LICENSE NOTICE.md README.md apps docs/file-format.md licenses spikes/frames spikes/measure.sh src tests tools web |
  tar --null -T - -cf - | tar -xf - -C "$out"
if grep -rniE "\blars\b|/Volumes/|/Users/|arch-lab|@(student|enhansa)" "$out" --exclude-dir=.git --exclude=public.sh; then echo "That is private. Take it out first."; exit 1; fi
git -C "$out" add -A
echo "$out is ready for $version: $(git -C "$out" diff --cached --stat | tail -1)"
