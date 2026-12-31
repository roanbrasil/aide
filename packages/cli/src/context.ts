/** Returned by a command group when the command belongs to another group. */
export const NOT_HANDLED = Symbol("not handled");

export interface CommandContext {
  cmd: string;
  sub: string;
  arg3: string;
  positionals: string[];
  flags: Record<string, string | boolean>;
  projectDir: string;
  asJson: boolean;
}
