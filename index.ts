import { main } from "./src/cli.ts";

const exitCode = await main();

if (exitCode !== 0) {
  process.exit(exitCode);
}
