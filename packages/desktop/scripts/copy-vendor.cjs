// The packager filters nested node_modules. Copy only the prepared runtime,
// preserving the module layout used by both development and installed builds.
const { cpSync, statSync } = require("node:fs");
const { join } = require("node:path");

module.exports = async ({ appOutDir, electronPlatformName, packager }) => {
  const resources = electronPlatformName === "darwin"
    ? join(appOutDir, packager.appInfo.productFilename + ".app", "Contents", "Resources")
    : join(appOutDir, "resources");
  const destination = join(resources, "app", "vendor");
  cpSync(join(__dirname, "..", "vendor"), destination, { recursive: true });
  for (const entry of ["@aide-ide/studio/dist/server.js", "@aide-ide/core/dist/index.js",
                       "bpmn-js/dist/bpmn-modeler.production.min.js", "monaco-editor/min/vs/loader.js"]) {
    if (!statSync(join(destination, "node_modules", entry)).size) throw new Error(entry);
  }
};
