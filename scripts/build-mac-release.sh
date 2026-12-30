#!/bin/zsh
set -euo pipefail
cd "${0:A:h:h}"
release_dir="${MD_RELEASE_DIR:-$PWD/release}"
version="$(node -p "require('./package.json').version")"
arch="$(node -p 'process.arch')"
artifact="MD Editor-$version-$arch.dmg"

mkdir -p .cache "$release_dir"
stage="$(mktemp -d "$PWD/.cache/mac-build.XXXXXXXX")"
trap 'rm -rf -- "$stage"' EXIT

npm run build
# Build the Finder layout once in an uncompressed disk image. electron-builder
# does not expose the ULMO format in its schema, so use the macOS encoder.
node_modules/.bin/electron-builder --mac dmg --"$arch" --publish never \
  -c.mac.identity=- -c.directories.output="$stage"
source_image="$stage/$artifact"
candidate="$stage/optimized.dmg"
[[ -s "$source_image" ]]
if diskutil image create from --help 2>&1 | grep -q ULMO; then
  diskutil image create from --format ULMO "$source_image" "$candidate"
else
  hdiutil convert "$source_image" -format ULMO -o "$candidate" -quiet
fi
hdiutil verify -quiet "$candidate"
codesign --verify --deep --strict "$stage/mac${${arch:#x64}:+-$arch}/MD Editor.app"

# Never clear the last good release before validation. Only rotate this app's
# own macOS artifacts, leaving other platforms and unrelated files untouched.
mv -f -- "$candidate" "$release_dir/$artifact"
for old in "$release_dir"/"MD Editor-"*-"$arch"*.{dmg,zip,dmg.blockmap,zip.blockmap}(N.); do
  [[ "$old" == "$release_dir/$artifact" ]] || rm -f -- "$old"
done
printf 'Verified %s (%s bytes)\n' "$release_dir/$artifact" "$(stat -f %z "$release_dir/$artifact")"
