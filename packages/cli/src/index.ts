#!/usr/bin/env node
import path from "node:path";
import { parseArgs, printHelp } from "./args.js";
import { runProjectCommand } from "./commands/project.js";
import { runQualityCommand } from "./commands/quality.js";
import { runModelsCommand } from "./commands/models.js";
import { runAgentsCommand } from "./commands/agents.js";
import { runFlowsCommand } from "./commands/flows.js";
import { runDeliveryCommand } from "./commands/delivery.js";
import { NOT_HANDLED, type CommandContext } from "./context.js";

const COMMAND_GROUPS = [
  runProjectCommand,
  runQualityCommand,
  runModelsCommand,
  runAgentsCommand,
  runFlowsCommand,
  runDeliveryCommand,
];

async function main(): Promise<void> {
  const { positionals, flags, unknownFlags } = parseArgs(process.argv.slice(2));
  const [cmd, sub, arg3] = positionals;
  const projectDir = path.resolve(
    typeof flags.project === "string" ? flags.project : process.cwd()
  );
  const asJson = Boolean(flags.json);
  if (flags.version) {
    console.log("1.0.0");
    return;
  }
  if (unknownFlags.length > 0 && !flags.help) {
    console.error(`Unknown flag(s): ${unknownFlags.map((f) => `--${f}`).join(", ")}. Run "aide --help" for valid options.`);
    process.exitCode = 1;
    return;
  }
  if (!cmd || cmd === "help" || flags.help) {
    printHelp();
    return;
  }

  const ctx: CommandContext = { cmd, sub, arg3, positionals, flags, projectDir, asJson };
  for (const run of COMMAND_GROUPS) {
    if ((await run(ctx)) !== NOT_HANDLED) return;
  }

  printHelp();
  process.exitCode = 1;
}

main().catch((err) => {
  console.error(`Error: ${(err as Error).message}`);
  process.exitCode = 1;
});
