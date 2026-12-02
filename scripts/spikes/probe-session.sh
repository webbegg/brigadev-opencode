#!/usr/bin/env bash
# Run one probe in a fresh OpenCode session at a directory and print the tool calls and final text.
# usage: probe-session.sh <dir> command <name> | prompt <text>
set -euo pipefail
dir="$1"; kind="$2"; arg="$3"
body=$(python3 -c 'import json,sys;print(json.dumps({"title":"brigadev probe: "+sys.argv[2],"location":{"directory":sys.argv[1]}}))' "$dir" "$arg")
sid=$(opencode api post /api/session --data "$body" | python3 -c 'import json,sys;d=json.load(sys.stdin);print((d.get("data") or d)["id"])')
if [ "$kind" = command ]; then
  opencode api post "/api/session/$sid/command" --data "$(python3 -c 'import json,sys;print(json.dumps({"name":sys.argv[1],"text":""}))' "$arg")" >/dev/null
else
  opencode api post "/api/session/$sid/prompt" --data "$(python3 -c 'import json,sys;print(json.dumps({"text":sys.argv[1]}))' "$arg")" >/dev/null
fi
opencode api post "/api/experimental/session/$sid/wait" >/dev/null 2>&1 || true
echo "session $sid"
opencode api get "/api/session/$sid/message" | python3 -c '
import json,sys
d=json.load(sys.stdin); msgs=d.get("data",d)
for m in msgs:
    s=json.dumps(m)
    role=m.get("role") or m.get("type")
    print("---", role, s[:900])
'
