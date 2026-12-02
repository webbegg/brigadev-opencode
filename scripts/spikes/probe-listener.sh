#!/usr/bin/env bash
# Experiment A: does a background `wait` wake an OpenCode session after its turn has ended?
# usage: probe-listener.sh <project dir> <grill session folder> <grill url>
set -euo pipefail
dir="$1"; gsession="$2"; url="$3"
G="$(cd "$(dirname "$0")/../.." && pwd)/vendor/grill-with-ui/server.mjs"
GH=$(dirname "$(dirname "$(dirname "$gsession")")")

texts() { # print the session's text parts, oldest first
  opencode api get "/api/session/$1/message" | python3 -c '
import json,sys
msgs=json.load(sys.stdin)["data"]
for m in reversed(msgs):
    if m.get("type")=="user": print("USER:", m.get("text","")[:120].replace("\n"," "))
    for c in m.get("content") or []:
        if c.get("type")=="text": print("AGENT:", c["text"][:300].replace("\n"," "))
        if c.get("type")=="tool": print("TOOL:", c["name"], json.dumps(c["state"].get("input"))[:200])
    if m.get("type") in ("idle","background-result","shell-result") or "background" in json.dumps(m)[:200]: print("EVENT:", json.dumps(m)[:300])
'; }

body=$(python3 -c 'import json,sys;print(json.dumps({"title":"brigadev probe: listener","location":{"directory":sys.argv[1]}}))' "$dir")
sid=$(opencode api post /api/session --data "$body" | python3 -c 'import json,sys;print(json.load(sys.stdin)["data"]["id"])')
echo "probe session $sid"

prompt="Use the shell tool with background set to true to run exactly this command:
GRILL_HOME=$GH node $G wait --session $gsession --after 0 --timeout 600
Do not wait for it and do not poll it. End your turn right away by replying with only the word WAITING.
Later, when you are notified that the background command finished, reply with GOT-SEND followed by the seq number and the text of the thread action from the command's output."
opencode api post "/api/session/$sid/prompt" --data "$(python3 -c 'import json,sys;print(json.dumps({"text":sys.argv[1]}))' "$prompt")" >/dev/null
opencode api post "/api/experimental/session/$sid/wait" >/dev/null 2>&1 || true
echo "== after turn 1 (session idle)"; texts "$sid"

sleep 5
echo "== posting a send the way the page does"
curl -s -X POST "${url}send" -H 'content-type: application/json' \
  --data '{"actions":[{"q":"q1","type":"thread","text":"ping-from-page-4417"}]}'; echo

for i in $(seq 1 30); do
  sleep 4
  if texts "$sid" | grep -q "GOT-SEND"; then echo "== woke after ~$((i*4))s"; texts "$sid"; exit 0; fi
done
echo "== no wake-up within 120s"; texts "$sid"; exit 1
