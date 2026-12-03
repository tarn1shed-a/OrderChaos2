#!/bin/zsh
set -e
quest_browser_project="${0:A:h}"
exec /bin/zsh "$quest_browser_project/tools/map_browser/启动地图工作台.command" --tasks "$@"
