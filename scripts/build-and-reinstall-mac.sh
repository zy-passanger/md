#!/bin/zsh
set -euo pipefail
cd "${0:A:h:h}"

app_name='MD Editor.app'
target="/Applications/$app_name"
version="$(node -p "require('./package.json').version")"
arch="$(node -p 'process.arch')"
release_dir="${MD_RELEASE_DIR:-$PWD/release}"
image="$release_dir/MD Editor-$version-$arch.dmg"
if [[ "${1:-}" != --install-built ]]; then
  npm run test:smoke
  zsh scripts/build-mac-release.sh
fi
[[ -f "$image" ]]
hdiutil verify -quiet "$image"

stage="$(mktemp -d /Applications/.md-editor-install.XXXXXXXX)"
mount="$stage/mount"
new_app="$stage/$app_name"
prior="$stage/replaced.app"
mounted=0
switched=0
installed=0

running_pid() {
  pgrep -f '^/Applications/MD Editor\.app/Contents/MacOS/MD Editor( |$)' | head -n 1 || true
}
quit_current() {
  local app_pid="$(running_pid)"
  [[ -z "$app_pid" ]] && return 0
  # Request normal termination so Electron can flush the active workspace.
  osascript -l JavaScript -e 'ObjC.import("AppKit");
    function run(args) {
      const app = $.NSRunningApplication.runningApplicationWithProcessIdentifier(Number(args[0]));
      if (ObjC.unwrap(app.bundleURL.path) !== args[1] || !app.terminate) throw Error("Cannot quit MD Editor");
    }' "$app_pid" "$target"
  for i in {1..200}; do
    [[ -z "$(running_pid)" ]] && return 0
    /bin/sleep 0.1
  done
  echo 'The editor is still closing. Installation stopped without forcing it to quit.' >&2
  return 1
}
cleanup() {
  local exit_code=$?
  trap - EXIT
  set +e
  if (( mounted )); then hdiutil detach -quiet "$mount" || { echo "Eject failed: $mount" >&2; exit 1; }; fi
  if (( !installed )) && [[ -d "$prior" || "$switched" == 1 ]]; then
    if [[ -d "$target" ]]; then
      quit_current || { echo "Rollback copy retained at $prior" >&2; exit 1; }
      mv -- "$target" "$stage/failed.app" || exit 1
    fi
    if [[ -d "$prior" ]]; then
      mv -- "$prior" "$target" || { echo "Rollback copy retained at $prior" >&2; exit 1; }
      open "$target"
    fi
  fi
  rm -rf -- "$stage"
  exit "$exit_code"
}
trap cleanup EXIT
trap 'exit 1' INT TERM HUP
mkdir -p "$mount"
hdiutil attach -quiet -nobrowse -readonly -mountpoint "$mount" "$image"
mounted=1
codesign --verify --deep --strict "$mount/$app_name"
[[ "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$mount/$app_name/Contents/Info.plist")" == com.mdeditor.app ]]
[[ "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleShortVersionString' "$mount/$app_name/Contents/Info.plist")" == "$version" ]]
ditto --noclone --hfsCompression "$mount/$app_name" "$new_app"
cmp "$mount/$app_name/Contents/Resources/app.asar" "$new_app/Contents/Resources/app.asar"
hdiutil detach -quiet "$mount"
mounted=0
codesign --verify --deep --strict "$new_app"
QA_EXE="$new_app/Contents/MacOS/MD Editor" node scripts/desktop-qa.cjs

if [[ -e "$target" ]]; then
  [[ ! -L "$target" && "$(/usr/libexec/PlistBuddy -c 'Print :CFBundleIdentifier' "$target/Contents/Info.plist")" == com.mdeditor.app ]]
  quit_current
  mv -- "$target" "$prior"
fi
switched=1
mv -- "$new_app" "$target"
codesign --verify --deep --strict "$target"
open "$target"
for i in {1..150}; do
  if [[ -n "$(running_pid)" ]] && pgrep -f '^/Applications/MD Editor\.app/Contents/Frameworks/.*\(Renderer\).*--type=renderer' >/dev/null; then
    /bin/sleep 1
    if [[ -n "$(running_pid)" ]]; then
      installed=1
      break
    fi
  fi
  /bin/sleep 0.1
done
(( installed )) || { echo 'The new editor did not start. Restoring the previous copy.' >&2; exit 1; }
printf 'Installed MD Editor %s, PID %s\n' "$version" "$(running_pid)"
du -sh "$target"
