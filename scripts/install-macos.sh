#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
AIDE_HOME="$(cd "${SCRIPT_DIR}/.." && pwd)"

echo "1/3 Building AIDE core, studio, and CLI..."
(cd "${AIDE_HOME}" && npm install && npm run build)

echo "2/3 Building macOS .dmg & .app bundle..."
(cd "${AIDE_HOME}/packages/desktop" && npm install && npm run dist:mac)

echo "3/3 Installing global CLI command (/usr/local/bin/aide or ~/.local/bin/aide)..."
BIN_DIR="${HOME}/.local/bin"
mkdir -p "${BIN_DIR}"
cat > "${BIN_DIR}/aide" <<EOF
#!/usr/bin/env bash
exec node "${AIDE_HOME}/packages/cli/dist/index.js" "\$@"
EOF
chmod +x "${BIN_DIR}/aide"

echo ""
echo "macOS installers generated in: ${AIDE_HOME}/packages/desktop/release/"
echo "  - Open the .dmg file and drag AIDE.app into /Applications"
echo "  - Global CLI installed at ${BIN_DIR}/aide"
