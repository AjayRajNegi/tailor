import { main } from "./src/cli.ts";

const exitCode = main();

if (exitCode !== 0) {
  process.exit(exitCode);
}
