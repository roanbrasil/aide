// Import before the core module, which resolves the default vault at module load.
// Each node:test worker must have its own disposable home, even when run directly.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const home = mkdtempSync(join(tmpdir(), "aide-test-home-"));
process.env.HOME = home;
process.env.USERPROFILE = home;
process.once("exit", () => rmSync(home, { recursive: true, force: true }));
