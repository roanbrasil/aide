#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
AIDE_HOME="$(cd "${SCRIPT_DIR}/.." && pwd)"

OPT_DIR="${HOME}/.local/opt/aide"
BIN_DIR="${HOME}/.local/bin"
APP_DIR="${HOME}/.local/share/applications"
ICON_DIR="${HOME}/.local/share/icons/hicolor/512x512/apps"

mkdir -p "${BIN_DIR}" "${APP_DIR}" "${ICON_DIR}" "$(dirname "${OPT_DIR}")"

echo "1/4 Building AIDE core, studio, and CLI..."
(cd "${AIDE_HOME}" && npm run build)

echo "2/4 Building native Electron desktop app..."
case "$(uname -m)" in
  x86_64|amd64) arch=x64; folder=linux-unpacked ;;
  aarch64|arm64) arch=arm64; folder=linux-arm64-unpacked ;;
  *) echo "Use Linux x64 or ARM64." >&2; exit 1 ;;
esac
(cd "${AIDE_HOME}/packages/desktop" && npm ci && npm run pack:linux -- "--${arch}")
test -x "${AIDE_HOME}/packages/desktop/release/${folder}/aide"

echo "3/4 Installing native AIDE binary -> ${OPT_DIR}"
rm -rf "${OPT_DIR}"
cp -a "${AIDE_HOME}/packages/desktop/release/${folder}" "${OPT_DIR}"
chmod +x "${OPT_DIR}/aide"

echo "4/4 Installing CLI, desktop launcher, and icon..."
cat > "${BIN_DIR}/aide" <<EOF
#!/usr/bin/env bash
exec node "${AIDE_HOME}/packages/cli/dist/index.js" "\$@"
EOF
chmod +x "${BIN_DIR}/aide"

cat > "${BIN_DIR}/aide-desktop" <<EOF
#!/usr/bin/env bash
exec "${OPT_DIR}/aide" --no-sandbox "\$@"
EOF
chmod +x "${BIN_DIR}/aide-desktop"

cp "${AIDE_HOME}/assets/aide-icon.png" "${ICON_DIR}/aide.png"

cat > "${APP_DIR}/aide.desktop" <<EOF
[Desktop Entry]
Version=1.0
Type=Application
Name=AIDE
GenericName=Artificial Intelligent Development Environment
Comment=Native Desktop IDE for Forward Deployed Engineers — Agent Canvas, n8n Flows, Evals, Guardrails & Air-Gapped Deployments
Exec=${OPT_DIR}/aide --no-sandbox %F
Icon=${ICON_DIR}/aide.png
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
echo "AIDE Native Desktop App installed successfully!"
echo "  - Native Binary:    ${OPT_DIR}/aide"
echo "  - Application Menu: search for 'AIDE' (installed like Antigravity & IntelliJ)"
echo "  - Desktop Command:  aide-desktop [project-dir]"
echo "  - Global CLI:       aide --help"
