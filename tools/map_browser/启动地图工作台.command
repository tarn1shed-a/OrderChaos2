#!/bin/zsh
set -e
map_browser_dir="$(cd -- "$(dirname -- "$0")" && pwd)"
map_browser_node="$(command -v node || true)"
if [[ -z "$map_browser_node" ]]; then
  map_browser_node="$HOME/.cache/codex-runtimes/codex-primary-runtime/dependencies/node/bin/node"
fi
if [[ ! -x "$map_browser_node" ]]; then
  print "需要 Node.js 22 或更高版本。"
  read -r "map_browser_reply?按回车关闭"
  exit 1
fi
exec "$map_browser_node" "$map_browser_dir/launch.mjs" "$@"
