#!/bin/zsh
set -e
character_browser_project="${0:A:h}"
exec /bin/zsh "$character_browser_project/tools/map_browser/启动地图工作台.command" --characters "$@"
