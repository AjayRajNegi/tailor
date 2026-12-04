import { spawnSync } from "node:child_process";
import { createReadStream, readFileSync } from "node:fs";
import { createInterface } from "node:readline/promises";
import { resolve } from "node:path";

import {
  checkTools,
  findMissingTools,
  formatMissingToolsHint,
  type ToolProbe,
} from "./tools.js";
import { type Result } from "./render/inspect.js";
import {
  type RunIo,
  type RunPaths,
  runPipeline,
} from "./pipeline/run.js";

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

export type CliInvocation =
  | { readonly tag: "Run"; readonly file?: string }
  | { readonly tag: "Help" }
  | { readonly tag: "Error"; readonly message: string };

const RUN_HELP =
  "Usage: tailor run [jd-file]\n\nReads the job description from jd-file, or from standard input when no file is given. Use \"-\" for standard input.";

const MAIN_HELP = [
  "tailor - local resume tailoring",
  "",
  "Commands:",
  "  run [jd-file]   Tailor a resume for a job description",
  "  help            Show this help",
  "",
  RUN_HELP,
].join("\n");

const parseRunArgs = (args: readonly string[]): CliInvocation => {
  let file: string | undefined;
  let index = 0;

  while (index < args.length) {
    const argument = args[index];
    if (argument === undefined) break;

    if (argument === "--help" || argument === "-h") {
      return { tag: "Help" };
    }

    if (argument === "--jd" || argument === "--jd-file") {
      const value = args[index + 1];
      if (value === undefined || (value.startsWith("-") && value !== "-")) {
        return {
          tag: "Error",
          message: `${argument} requires a file path.`,
        };
      }
      if (file !== undefined) {
        return {
          tag: "Error",
          message: "Only one job-description file may be supplied.",
        };
      }
      file = value;
      index += 2;
      continue;
    }

    if (argument.startsWith("--jd=") || argument.startsWith("--jd-file=")) {
      const value = argument.slice(argument.indexOf("=") + 1);
      if (value.length === 0) {
        return {
          tag: "Error",
          message: `${argument.split("=")[0]} requires a file path.`,
        };
      }
      if (file !== undefined) {
        return {
          tag: "Error",
          message: "Only one job-description file may be supplied.",
        };
      }
      file = value;
      index += 1;
      continue;
    }

    if (argument.startsWith("-") && argument !== "-") {
      return {
        tag: "Error",
        message: `Unknown option: ${argument}`,
      };
    }

    if (file !== undefined) {
      return {
        tag: "Error",
        message: "Only one job-description file may be supplied.",
      };
    }

    file = argument;
    index += 1;
  }

  return { tag: "Run", file };
};

export const parseInvocation = (
  argv: readonly string[],
): CliInvocation => {
  const command = argv[0];

  if (command === undefined || command === "help" || command === "--help" || command === "-h") {
    return { tag: "Help" };
  }

  if (command === "run") {
    return parseRunArgs(argv.slice(1));
  }

  return {
    tag: "Error",
    message: `Unknown command: ${command}`,
  };
};

export type JdInputError =
  | { readonly tag: "JdFileNotFound"; readonly path: string }
  | { readonly tag: "JdReadFailed"; readonly path: string; readonly reason: string }
  | { readonly tag: "JdEmpty" };

export const readJdInput = (
  file: string | undefined,
  readStdin: () => string = () => readFileSync(0, "utf8"),
): Result<string, JdInputError> => {
  const fromStdin = file === undefined || file === "-";
  const source = fromStdin ? "standard input" : file;

  let text: string;
  try {
    text = fromStdin ? readStdin() : readFileSync(file, "utf8");
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    if (
      !fromStdin &&
      error instanceof Error &&
      "code" in error &&
      error.code === "ENOENT"
    ) {
      return { ok: false, error: { tag: "JdFileNotFound", path: file } };
    }
    return {
      ok: false,
      error: { tag: "JdReadFailed", path: source, reason },
    };
  }

  if (text.trim().length === 0) {
    return { ok: false, error: { tag: "JdEmpty" } };
  }

  return { ok: true, value: text };
};

export const formatJdInputError = (error: JdInputError): string => {
  switch (error.tag) {
    case "JdFileNotFound":
      return `Job-description file not found: ${error.path}`;
    case "JdReadFailed":
      return `Could not read the job description from ${error.path}: ${error.reason}`;
    case "JdEmpty":
      return "The job description is empty. Paste the job text or pass a file.";
  }
};

export type TerminalIo = RunIo & {
  readonly close: () => void;
};

export const makeTerminalIo = (): TerminalIo => {
  let readline: ReturnType<typeof createInterface> | undefined;

  const getReadline = (): ReturnType<typeof createInterface> => {
    if (readline !== undefined) return readline;

    const input = process.stdin.isTTY
      ? process.stdin
      : createReadStream("/dev/tty");

    readline = createInterface({
      input,
      output: process.stdout,
    });

    return readline;
  };

  return {
    write: (text) => {
      process.stdout.write(text);
    },
    writeError: (text) => {
      process.stderr.write(text);
    },
    ask: (question) => getReadline().question(question),
    close: () => {
      if (readline !== undefined) {
        readline.close();
      }
    },
  };
};

export const defaultRunPaths = (jdText: string): RunPaths => {
  const root = process.cwd();

  return {
    jdText,
    profilePath: resolve(root, "profile/profile.yaml"),
    configPath: resolve(root, "config.yaml"),
    promptsDir: resolve(root, "prompts"),
    templatePath: resolve(root, "templates/resume.typ"),
    fontPaths: [resolve(root, "fonts")],
    runsDir: resolve(root, "runs"),
    logPath: resolve(root, "applications.csv"),
  };
};

const writeHelp = (write: (text: string) => void): void => {
  write(`${MAIN_HELP}\n`);
};

export const main = async (
  argv: readonly string[] = process.argv.slice(2),
): Promise<number> => {
  const invocation = parseInvocation(argv);

  if (invocation.tag === "Help") {
    writeHelp((text) => process.stdout.write(text));
    return 0;
  }

  if (invocation.tag === "Error") {
    process.stderr.write(`${invocation.message}\n\n${MAIN_HELP}\n`);
    return 1;
  }

  if (!runStartupCheck()) {
    return 1;
  }

  if (invocation.file === undefined && process.stdin.isTTY) {
    process.stderr.write(
      "Paste the job description, then press Ctrl-D to finish.\n",
    );
  }

  const jdResult = readJdInput(invocation.file);
  if (!jdResult.ok) {
    process.stderr.write(`${formatJdInputError(jdResult.error)}\n`);
    return 1;
  }

  const io = makeTerminalIo();

  try {
    const outcome = await runPipeline(defaultRunPaths(jdResult.value), {
      io,
      color: process.stdout.isTTY === true && process.env.NO_COLOR === undefined,
    });

    switch (outcome.tag) {
      case "Completed":
        return 0;
      case "Aborted":
        io.write(`${outcome.message}\n`);
        if (outcome.folderPath !== undefined) {
          io.write(`Partial run folder: ${outcome.folderPath}\n`);
        }
        return 0;
      case "Failed":
        io.writeError(
          [`Run failed during ${outcome.stage}:`, outcome.message].join("\n") +
            "\n",
        );
        if (outcome.folderPath !== undefined) {
          io.writeError(`Partial run folder: ${outcome.folderPath}\n`);
        }
        return 1;
    }
  } finally {
    io.close();
  }
};
