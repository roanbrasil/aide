#!/usr/bin/env bash
set -euo pipefail

AIDE_HOME="${AIDE_HOME:-/home/roanbrasil/.gemini/antigravity/scratch/aide}"
PROJECT_DIR="${1:-$AIDE_HOME/examples/insurance-claims-agent}"
PORT="${AIDE_PORT:-4310}"
URL="http://127.0.0.1:${PORT}"
PROFILE_DIR="${HOME}/.local/share/aide/desktop-profile"
LOG_FILE="${HOME}/.local/share/aide/studio.log"

mkdir -p "$PROFILE_DIR" "$(dirname "$LOG_FILE")"

# Ensure nvm / node is available when launched from the Linux GUI desktop menu
if ! command -v node >/dev/null 2>&1; then
  export PATH="${HOME}/.nvm/versions/node/v20.20.1/bin:/usr/local/bin:/usr/bin:${PATH}"
fi

# Start AIDE Studio backend if not already listening on PORT
if ! curl -sf "${URL}/api/project" >/dev/null 2>&1; then
  nohup node "${AIDE_HOME}/packages/cli/dist/index.js" studio \
    --project "${PROJECT_DIR}" \
    --port "${PORT}" \
    --no-open >"${LOG_FILE}" 2>&1 &
  for _ in $(seq 1 30); do
    if curl -sf "${URL}/api/project" >/dev/null 2>&1; then
      break
    fi
    sleep 0.2
  done
fi

# Launch AIDE in a dedicated standalone native desktop window (no browser chrome/tabs)
if command -v google-chrome >/dev/null 2>&1; then
  exec google-chrome \
    --app="${URL}" \
    --class="AIDE" \
    --name="AIDE" \
    --user-data-dir="${PROFILE_DIR}" \
    --window-size=1480,920 \
    --no-first-run \
    --no-default-browser-check
elif command -v chromium-browser >/dev/null 2>&1; then
  exec chromium-browser --app="${URL}" --class="AIDE" --user-data-dir="${PROFILE_DIR}" --window-size=1480,920
elif command -v chromium >/dev/null 2>&1; then
  exec chromium --app="${URL}" --class="AIDE" --user-data-dir="${PROFILE_DIR}" --window-size=1480,920
else
  exec xdg-open "${URL}"
fi
