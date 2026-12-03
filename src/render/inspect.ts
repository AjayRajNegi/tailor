import { spawnSync } from "node:child_process";

export type InspectError =
  | { readonly tag: "ToolNotFound"; readonly tool: string; readonly hint: string }
  | { readonly tag: "ExtractFailed"; readonly tool: string; readonly stderr: string; readonly exitCode: number };

export type Result<T, E> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: E };

const runTool = (tool: string, args: readonly string[]): { stdout: string; stderr: string; exitCode: number } => {
  const result = spawnSync(tool, args, { encoding: "utf8" });
  return {
    stdout: result.stdout ?? "",
    stderr: result.stderr ?? "",
    exitCode: result.status ?? -1,
  };
};

export const checkToolAvailable = (tool: string): boolean => {
  const versionArgs = (tool === "pdfinfo" || tool === "pdftotext") ? ["-v"] : ["--version"];
  const result = spawnSync(tool, versionArgs, { stdio: "ignore" });
  return result.status === 0;
};

export const getPageCount = (pdfPath: string): Result<number, InspectError> => {
  if (!checkToolAvailable("pdfinfo")) {
    return {
      ok: false,
      error: {
        tag: "ToolNotFound",
        tool: "pdfinfo",
        hint: "Install poppler-utils with `brew install poppler` on macOS or `sudo apt install poppler-utils` on Debian/Ubuntu.",
      },
    };
  }

  const result = runTool("pdfinfo", [pdfPath]);
  if (result.exitCode !== 0) {
    return { ok: false, error: { tag: "ExtractFailed", tool: "pdfinfo", stderr: result.stderr, exitCode: result.exitCode } };
  }

  const stdout = result.stdout ?? "";
  const match = stdout.match(/Pages:\s+(\d+)/);
  if (!match || !match[1]) {
    return { ok: false, error: { tag: "ExtractFailed", tool: "pdfinfo", stderr: "Could not parse page count", exitCode: 0 } };
  }

  return { ok: true, value: parseInt(match[1], 10) };
};

export const extractText = (pdfPath: string): Result<string, InspectError> => {
  if (!checkToolAvailable("pdftotext")) {
    return {
      ok: false,
      error: {
        tag: "ToolNotFound",
        tool: "pdftotext",
        hint: "Install poppler-utils with `brew install poppler` on macOS or `sudo apt install poppler-utils` on Debian/Ubuntu.",
      },
    };
  }

  const result = runTool("pdftotext", ["-layout", pdfPath, "-"]);
  if (result.exitCode !== 0) {
    return { ok: false, error: { tag: "ExtractFailed", tool: "pdftotext", stderr: result.stderr, exitCode: result.exitCode } };
  }

  return { ok: true, value: result.stdout ?? "" };
};

export const extractTextWithEncoding = (pdfPath: string, encoding: string = "UTF-8"): Result<string, InspectError> => {
  if (!checkToolAvailable("pdftotext")) {
    return {
      ok: false,
      error: {
        tag: "ToolNotFound",
        tool: "pdftotext",
        hint: "Install poppler-utils with `brew install poppler` on macOS or `sudo apt install poppler-utils` on Debian/Ubuntu.",
      },
    };
  }

  const result = runTool("pdftotext", ["-layout", "-enc", encoding, pdfPath, "-"]);
  if (result.exitCode !== 0) {
    return { ok: false, error: { tag: "ExtractFailed", tool: "pdftotext", stderr: result.stderr, exitCode: result.exitCode } };
  }

  return { ok: true, value: result.stdout ?? "" };
};
