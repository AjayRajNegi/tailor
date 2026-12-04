import { readFileSync } from "node:fs";
import { join } from "node:path";
import { type Result } from "../llm/types.js";

export type PromptName =
  | "analyse-jd"
  | "choose-lens"
  | "propose-edits"
  | "write-letter";

export type PromptError =
  | { readonly tag: "PromptNotFound"; readonly name: PromptName; readonly path: string }
  | { readonly tag: "PromptReadError"; readonly name: PromptName; readonly path: string; readonly message: string };

const promptFile = (name: PromptName): string => `${name}.md`;

export const loadPrompt = (
  promptsDir: string,
  name: PromptName,
): Result<string, PromptError> => {
  const path = join(promptsDir, promptFile(name));

  try {
    return { ok: true, value: readFileSync(path, "utf8") };
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") {
      return { ok: false, error: { tag: "PromptNotFound", name, path } };
    }
    return {
      ok: false,
      error: {
        tag: "PromptReadError",
        name,
        path,
        message: error instanceof Error ? error.message : String(error),
      },
    };
  }
};
