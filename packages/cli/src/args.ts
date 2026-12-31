const BOOLEAN_FLAGS = new Set([
  "json",
  "help",
  "version",
  "dry-run",
  "simulate",
  "force",
  "sarif",
  "markdown",
  "no-open",
  "no-approval",
  "yes",
  "write",
  "overwrite",
  "clear",
  "case-sensitive",
  "regex",
  "regulated",
  "skip-evals",
  "allow-high-remote",
  "show-all",
  "revoke",
  "save",
  "ack",
  "watch",
  "trigger-error",
]);

const KNOWN_FLAGS = new Set([
  "account","ack","action","actor","against","agent","allow","allow-high-remote","api-key","approver","args","artifact","at","audio","base-url","bastion","body","branch","break","budget","bundle","by","case-sensitive","category","chars","chunk-size","clear","cloud","col","collection","column","command","comment","complexity","concurrency","contract","cron","ctx","current","dataset","days","db","db-name","decision","depends","desc","detail","driver","dry-run","duration","email","endpoint","env","epochs","events","exclude","expires","export","fail-on","file","files","flow","force","force-reason","format","framework","from","from-session","gcp-project","gcp-zone","gpu","group","handoff","help","host","hunks","id","image","in","include","input","instance","instruction","json","k8s-target","kind","label","lang","limit","line","local","local-port","logline","logs","markdown","max","max-age","max-chars","max-p95-pct","max-steps","method","mode","model","models","name","namespace","narration","network","next","no-approval","no-open","note","notes","ollama","out","output","overwrite","owner","payload","pgvector","platform","policy","port","prefix","profile","project","prompt","public-key","quant","query","ramp","rate-limit","reason","regex","region","registry","regulated","replicas","requests","require","response","reviewer","revoke","role","rule","run","sarif","save","secret","seed","sensitivity","session","sha","show-all","simulate","since","skip-evals","source","specs","squad","stage","suffix","suite","tag","tags","target","task","template","tier","title","to","to-session","token","tools","top","top-k","trigger-error","type","url","usd","user","value","vars","version","video","watch","write","yes",
]);

export function parseArgs(argv: string[]) {
  const positionals: string[] = [];
  const flags: Record<string, string | boolean> = {};
  const unknownFlags: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const token = argv[i];
    if (token === "-v") {
      flags.version = true;
      continue;
    }
    if (token === "-h") {
      flags.help = true;
      continue;
    }
    if (token.startsWith("--")) {
      const eqIdx = token.indexOf("=");
      const key = eqIdx > 2 ? token.slice(2, eqIdx) : token.slice(2);
      if (!KNOWN_FLAGS.has(key)) unknownFlags.push(key);
      if (eqIdx > 2) {
        flags[key] = token.slice(eqIdx + 1);
      } else if (BOOLEAN_FLAGS.has(key)) {
        flags[key] = true;
      } else {
        const next = argv[i + 1];
        if (next && !next.startsWith("--")) {
          flags[key] = next;
          i++;
        } else {
          flags[key] = true;
        }
      }
    } else {
      positionals.push(token);
    }
  }
  return { positionals, flags, unknownFlags };
}

export function printHelp(): void {
  console.log(`AIDE — Artificial Intelligent Development Environment (Community Edition)

Usage:
  aide init [dir] [--template <id>]      Create a project (default template: starter)
  aide templates                         List project templates
  aide doctor                            Check Python and Rust tools
  aide snippets                          List ready-made algorithms
  aide add <snippet-id>                  Copy an algorithm into src/
  aide run <file.py|file.rs>             Run one file of the project
  aide lint [--project <dir>]            Check Python, YAML and JSON files
  aide validate [--project <dir>]        Validate all YAML files against JSON Schemas
  aide discover list [--project <dir>]   List client systems, datasets, and permissions
  aide graph inspect [--project <dir>]   Inspect the Agent Graph parsed from code
  aide eval run [--suite <id>] [--json]  Run an eval suite and record traces in .aide/runs/
  aide policy check [--json]             Check guardrails, PII, contracts & eval coverage
  aide flow run <flowId> [--payload <json>] [--simulate]
  aide flow resume <approvalId>
  aide flow explain <runId> [--model <id>]
  aide hooks trigger <event>             Trigger matching event -> action hooks
  aide deploy pack [--target <id>]       Validate gates & build air-gap deployment bundle
  aide models list|test [id]             List or test the models declared in aide.yaml
  aide connect check                     Probe connectors and tool servers
  aide agent run [id] [--input <json>]   Execute the Python agent graph for real
  aide harness "<question>"              Ask a model that can inspect the project
  aide studio [--port 4310]              Launch the local AIDE Studio IDE

Global flags:
  --project <dir>   Path to AIDE project directory (defaults to current working directory)
  --json            Output machine-readable JSON (ideal for CI pipelines)
`);
}
