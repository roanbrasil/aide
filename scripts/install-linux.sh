#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
AIDE_HOME="$(cd "${SCRIPT_DIR}/.." && pwd)"

BIN_DIR="${HOME}/.local/bin"
APP_DIR="${HOME}/.local/share/applications"
ICON_DIR="${HOME}/.local/share/icons/hicolor/scalable/apps"

mkdir -p "${BIN_DIR}" "${APP_DIR}" "${ICON_DIR}"

echo "Building AIDE packages..."
(cd "${AIDE_HOME}" && npm run build)

echo "Installing global CLI command -> ${BIN_DIR}/aide"
cat > "${BIN_DIR}/aide" <<EOF
#!/usr/bin/env bash
exec node "${AIDE_HOME}/packages/cli/dist/index.js" "\$@"
EOF
chmod +x "${BIN_DIR}/aide"

echo "Installing desktop launcher -> ${BIN_DIR}/aide-desktop"
sed "s|AIDE_HOME=\"\${AIDE_HOME:-.*}\"|AIDE_HOME=\"\${AIDE_HOME:-${AIDE_HOME}}\"|" \
  "${AIDE_HOME}/scripts/aide-desktop.sh" > "${BIN_DIR}/aide-desktop"
chmod +x "${BIN_DIR}/aide-desktop"

echo "Installing application icon -> ${ICON_DIR}/aide.svg"
cp "${AIDE_HOME}/assets/aide-icon.svg" "${ICON_DIR}/aide.svg"

echo "Installing desktop entry -> ${APP_DIR}/aide.desktop"
cat > "${APP_DIR}/aide.desktop" <<EOF
[Desktop Entry]
Version=1.0
Type=Application
Name=AIDE
GenericName=Artificial Intelligent Development Environment
Comment=IDE for Forward Deployed Engineers — Agent Canvas, n8n Flows, Evals, Guardrails & Air-Gapped Deployments
Exec=${BIN_DIR}/aide-desktop %f
Icon=${ICON_DIR}/aide.svg
Terminal=false
Categories=Development;IDE;
StartupNotify=true
StartupWMClass=AIDE
Keywords=AI;IDE;FDE;Agent;Evals;n8n;
EOF
chmod +x "${APP_DIR}/aide.desktop"

if command -v update-desktop-database >/dev/null 2>&1; then
  update-desktop-database "${APP_DIR}" 2>/dev/null || true
fi

if command -v gtk-update-icon-cache >/dev/null 2>&1; then
  gtk-update-icon-cache -f -t "${HOME}/.local/share/icons/hicolor" 2>/dev/null || true
fi

echo ""
echo "AIDE Desktop & CLI installed successfully!"
echo "  - Application Menu: search for 'AIDE' (right alongside IntelliJ IDEA)"
echo "  - Desktop Window:   aide-desktop [project-dir]"
echo "  - Global CLI:       aide --help"
