import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { ProfileSchema, type Profile } from "../schemas/profile.js";
import { z } from "zod";

export type LoadError =
  | { readonly tag: "FileNotFound"; readonly path: string }
  | { readonly tag: "ParseError"; readonly message: string }
  | { readonly tag: "ValidationError"; readonly issues: readonly z.ZodIssue[] };

export type Result<T, E> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: E };

export const loadProfile = (path: string): Result<Profile, LoadError> => {
  let raw: string;
  try {
    raw = readFileSync(path, "utf8");
  } catch (e) {
    if (e instanceof Error && "code" in e && e.code === "ENOENT") {
      return { ok: false, error: { tag: "FileNotFound", path } };
    }
    return { ok: false, error: { tag: "ParseError", message: String(e) } };
  }

  let parsed: unknown;
  try {
    parsed = parse(raw);
  } catch (e) {
    return { ok: false, error: { tag: "ParseError", message: String(e) } };
  }

  const result = ProfileSchema.safeParse(parsed);
  if (!result.success) {
    return { ok: false, error: { tag: "ValidationError", issues: result.error.issues } };
  }

  return { ok: true, value: result.data };
};

export const formatValidationError = (issues: readonly z.ZodIssue[]): string =>
  issues
    .map((issue) => {
      const path = issue.path.length > 0 ? issue.path.join(".") : "(root)";
      return `${path}: ${issue.message}`;
    })
    .join("\n");
