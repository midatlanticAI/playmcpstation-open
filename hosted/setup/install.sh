#!/bin/sh
# playmcp station for mac and linux: sets itself up in one folder of yours, without administrator rights.
#   curl -fsSL https://playmcpstation.pages.dev/install.sh | sh
# Run it again to update. To take it off, delete the folder it names.
set -eu
main() {
  from="${PLAYMCP_SETUP_FROM:-https://playmcpstation.pages.dev}"
  to="${PLAYMCP_SETUP_TO:-$HOME/.local/share/playmcp-station}"
  v=v26.15.1
  case "$(uname -s)" in Darwin) os=darwin ;; Linux) os=linux ;; *) echo "this is for mac and linux. on windows use install.ps1."; exit 1 ;; esac
  case "$(uname -m)" in x86_64 | amd64) cpu=x64 ;; arm64 | aarch64) cpu=arm64 ;; *) echo "there is no node.js for this kind of computer."; exit 1 ;; esac
  case "$os-$cpu" in
    darwin-arm64) sum=61736b6519adcc3142aba5a7cffe0763cd750f96b58a27ea4c95f109d9fe6515 ;;
    darwin-x64) sum=e03baed9ebdf74d98987bff133984d3546458ace517fe6669c6e995ff0c61a32 ;;
    linux-arm64) sum=445cbe20f8dd106dabd470c81bcb0f7758684dac81dc2b68dffcb8af6de927b5 ;;
    linux-x64) sum=1866b4e5a0116e006cdffd40c32980429760613406df18fa5e8900efd0a662cd ;;
  esac
  sha() { if command -v sha256sum >/dev/null 2>&1; then sha256sum "$1"; else shasum -a 256 "$1"; fi | cut -d' ' -f1; }
  command -v unzip >/dev/null 2>&1 || { echo "this needs the unzip program. install it and run the line again."; exit 1; }

  echo "playmcp station goes in $to"
  mkdir -p "$to"
  new="$to/new"
  rm -rf "$new"
  mkdir -p "$new"
  trap 'rm -rf "$new"' EXIT
  node="$to/node"
  if [ "$("$node/bin/node" -v 2>/dev/null || true)" != "$v" ]; then
    echo "1 of 3  getting node.js, which runs it"
    curl -fsSL "https://nodejs.org/dist/$v/node-$v-$os-$cpu.tar.gz" -o "$new/node.tgz"
    [ "$(sha "$new/node.tgz")" = "$sum" ] || { echo "the node.js download is not the file it should be, so it was not used."; exit 1; }
    mkdir "$new/node"
    tar -xzf "$new/node.tgz" -C "$new/node" --strip-components 1
    with="$new/node"
  else
    echo "1 of 3  node.js is here already"
    with="$node"
  fi
  echo "2 of 3  getting the station"
  curl -fsSL "$from/playmcp-station.zip" -o "$new/station.zip"
  told="$(curl -fsSL "$from/version.json" | sed -n 's/.*"sha256":"\([0-9a-f]*\)".*/\1/p')"
  [ -z "$told" ] || [ "$(sha "$new/station.zip")" = "$told" ] || { echo "the station download did not arrive whole. try again in a minute."; exit 1; }
  unzip -q "$new/station.zip" -d "$new/s"
  echo "3 of 3  getting the two parts it is built on"
  (cd "$new/s/playmcp-studio" && PATH="$with/bin:$PATH" "$with/bin/node" "$with/lib/node_modules/npm/bin/npm-cli.js" ci --omit=dev --ignore-scripts --no-audit --no-fund --loglevel=error --update-notifier=false)

  # everything is here and whole: only now is the old one set aside
  pkill -f "$node/bin/node" 2>/dev/null || true
  rm -rf "$to/before"
  [ ! -d "$to/app" ] || mv "$to/app" "$to/before"
  [ "$with" = "$node" ] || { rm -rf "$node"; mv "$with" "$node"; }
  mv "$new/s/playmcp-studio" "$to/app"
  for keep in cache feedback; do [ ! -d "$to/before/$keep" ] || mv "$to/before/$keep" "$to/app/$keep"; done
  rm -rf "$to/before"
  start="$to/playmcp station"
  [ "$os" = darwin ] && start="$start.command"
  printf '#!/bin/sh\nexec "%s" "%s" serve\n' "$node/bin/node" "$to/app/bin/playmcp.mjs" >"$start"
  chmod +x "$start"
  [ -n "${PLAYMCP_SETUP_QUIET:-}" ] || [ ! -d "$HOME/Desktop" ] || ln -sf "$start" "$HOME/Desktop/$(basename "$start")"
  echo "done. start it from the icon on your desktop, or with: \"$start\""
  [ -n "${PLAYMCP_SETUP_QUIET:-}" ] || { nohup "$start" >"$to/station.log" 2>&1 & }
}
main
