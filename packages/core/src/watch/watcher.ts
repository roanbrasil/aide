import fs from "node:fs";
import path from "node:path";

export interface WatchEventRecord {
  ts: string;
  eventType: string;
  relPath: string;
}

export interface ProjectWatcherHandle {
  rootDir: string;
  events: WatchEventRecord[];
  close: () => void;
}

/**
 * Watches a project directory with debounced change notifications (#84),
 * ignoring `.git`, `node_modules`, `dist`, and `.aide/runs`.
 * @experimental Tested, but not used by the CLI or Studio yet.
 */
export function startProjectWatcher(
  rootDir: string,
  opts: { onEvent?: (ev: WatchEventRecord) => void; debounceMs?: number } = {}
): ProjectWatcherHandle {
  const absRoot = path.resolve(rootDir);
  const events: WatchEventRecord[] = [];
  const debounceMs = opts.debounceMs ?? 80;
  const timers = new Map<string, NodeJS.Timeout>();

  const watcher = fs.watch(absRoot, { recursive: true }, (eventType, filename) => {
    if (!filename) return;
    const rel = String(filename).replace(/\\/g, "/");
    if (
      rel.startsWith(".git/") ||
      rel.startsWith("node_modules/") ||
      rel.startsWith("dist/") ||
      rel.startsWith(".aide/runs/")
    ) {
      return;
    }
    const existing = timers.get(rel);
    if (existing) clearTimeout(existing);
    timers.set(
      rel,
      setTimeout(() => {
        timers.delete(rel);
        const rec: WatchEventRecord = { ts: new Date().toISOString(), eventType, relPath: rel };
        events.push(rec);
        if (events.length > 200) events.shift();
        opts.onEvent?.(rec);
      }, debounceMs)
    );
  });

  return {
    rootDir: absRoot,
    events,
    close: () => {
      for (const t of timers.values()) clearTimeout(t);
      timers.clear();
      watcher.close();
    },
  };
}
