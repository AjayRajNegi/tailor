import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { type RenderData } from "../schemas/run.js";

export type RenderError =
  | { readonly tag: "TypstNotFound"; readonly hint: string }
  | { readonly tag: "CompileFailed"; readonly stdout: string; readonly stderr: string; readonly exitCode: number }
  | { readonly tag: "WriteFailed"; readonly path: string; readonly error: string };

export type Result<T, E> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: E };

export type LetterRenderData = {
  readonly name: string;
  readonly contactLine: string;
  readonly salutation: string;
  readonly paragraphs: readonly string[];
  readonly signature: string;
};

const writeDataFile = (
  dataPath: string,
  data: unknown,
): Result<void, RenderError> => {
  try {
    writeFileSync(dataPath, JSON.stringify(data, null, 2));
    return { ok: true, value: undefined };
  } catch (e) {
    return { ok: false, error: { tag: "WriteFailed", path: dataPath, error: String(e) } };
  }
};

const compileWithTypst = (
  templatePath: string,
  pdfPath: string,
  outputDir: string,
  fontPaths: readonly string[],
  timeoutMs: number,
): Result<string, RenderError> => {
  const fontPathArgs = fontPaths.flatMap((p) => ["--font-path", p]);
  const ignoreSystemFonts = ["--ignore-system-fonts"];
  const pdfStandard = ["--pdf-standard", "ua-1"];

  const pathParts = templatePath.split("/");
  const templateName = pathParts[pathParts.length - 1] ?? "resume.typ";
  const args = [
    "compile",
    templateName,
    pdfPath,
    "--root", outputDir,
    ...fontPathArgs,
    ...ignoreSystemFonts,
    ...pdfStandard,
  ];

  const result = spawnSync("typst", args, {
    timeout: timeoutMs,
    encoding: "utf8",
    cwd: outputDir,
  });

  if (result.error) {
    const err = result.error as NodeJS.ErrnoException;
    if (err.code === "ENOENT") {
      return {
        ok: false,
        error: {
          tag: "TypstNotFound",
          hint: "Install Typst (https://typst.app/docs/installation/) or run `brew install typst`.",
        },
      };
    }
    return {
      ok: false,
      error: {
        tag: "CompileFailed",
        stdout: "",
        stderr: String(result.error),
        exitCode: -1,
      },
    };
  }

  if (result.status !== 0) {
    return {
      ok: false,
      error: {
        tag: "CompileFailed",
        stdout: result.stdout ?? "",
        stderr: result.stderr ?? "",
        exitCode: result.status ?? -1,
      },
    };
  }

  return { ok: true, value: pdfPath };
};

export const compileTypst = (
  templatePath: string,
  data: RenderData,
  outputDir: string,
  fontPaths: readonly string[],
  timeoutMs: number = 60000,
): Result<string, RenderError> => {
  const dataPath = join(outputDir, "render-data.json");
  const pdfPath = join(outputDir, "resume.pdf");

  const writeResult = writeDataFile(dataPath, data);
  if (!writeResult.ok) return writeResult;

  return compileWithTypst(templatePath, pdfPath, outputDir, fontPaths, timeoutMs);
};

export const compileLetterTypst = (
  templatePath: string,
  data: LetterRenderData,
  outputDir: string,
  fontPaths: readonly string[],
  timeoutMs: number = 60000,
): Result<string, RenderError> => {
  const dataPath = join(outputDir, "letter-data.json");
  const pdfPath = join(outputDir, "letter.pdf");

  const writeResult = writeDataFile(dataPath, data);
  if (!writeResult.ok) return writeResult;

  return compileWithTypst(templatePath, pdfPath, outputDir, fontPaths, timeoutMs);
};
