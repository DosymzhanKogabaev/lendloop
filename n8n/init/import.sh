#!/bin/sh
# Loads the LendLoop credentials and workflows into n8n and publishes the workflows.
# Runs in the n8n-init container before n8n starts (see docker-compose.yml).
set -eu

node /init/render.mjs

import_credentials() {
  n8n import:credentials --input=/tmp/lendloop/credentials.json
}

# n8n 3.x creates its data encryption key the first time `n8n start` runs, and
# credentials can't be imported before that. On a fresh volume, start n8n once.
if ! import_credentials; then
  echo "n8n-init: fresh volume, starting n8n once so it creates its encryption keys"
  n8n start >/tmp/n8n-first-start.log 2>&1 &
  pid=$!
  ready=""
  for _ in $(seq 1 120); do
    if wget -q -O /dev/null http://127.0.0.1:5678/healthz 2>/dev/null; then
      ready=1
      break
    fi
    sleep 1
  done
  kill "$pid" 2>/dev/null || true
  wait "$pid" 2>/dev/null || true
  if [ -z "$ready" ]; then
    tail -n 40 /tmp/n8n-first-start.log
    echo "n8n-init: n8n didn't start"
    exit 1
  fi
  import_credentials
fi

n8n import:workflow --separate --input=/tmp/lendloop/workflows

# n8n 3.x runs an error workflow only if it is published too.
n8n publish:workflow --id=lendloopErrors01
n8n publish:workflow --id=lendloopNotify01
n8n publish:workflow --id=lendloopReminder

echo "n8n-init: LendLoop credentials and workflows are loaded."
