import { spawnSync } from "node:child_process";

import {
  checkTools,
  findMissingTools,
  formatMissingToolsHint,
  type ToolProbe,
} from "./tools.ts";

const probeTool: ToolProbe = (name, versionArgs) =>
  spawnSync(name, versionArgs, { stdio: "ignore" }).status === 0;

export const runStartupCheck = (
  probe: ToolProbe = probeTool,
  writeError: (message: string) => void = (message) => console.error(message),
): boolean => {
  const missing = findMissingTools(checkTools(probe));
  const hint = formatMissingToolsHint(missing);

  if (hint === null) {
    return true;
  }

  writeError(hint);
  return false;
};

export const main = (): number => (runStartupCheck() ? 0 : 1);
