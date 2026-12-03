import { readFileSync } from "node:fs";
import { parse } from "yaml";
import { ConfigSchema, type Config, type ModelConfig } from "./schemas/run.js";
import { z } from "zod";

export type ConfigError =
  | { readonly tag: "FileNotFound"; readonly path: string }
  | { readonly tag: "ParseError"; readonly message: string }
  | { readonly tag: "ValidationError"; readonly issues: readonly z.ZodIssue[] }
  | { readonly tag: "MissingEnv"; readonly key: string };

export type Result<T, E> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: E };

export const loadConfig = (path: string): Result<Config, ConfigError> => {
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

  const result = ConfigSchema.safeParse(parsed);
  if (!result.success) {
    return { ok: false, error: { tag: "ValidationError", issues: result.error.issues } };
  }

  return { ok: true, value: result.data };
};

export const resolveModelConfig = (config: Config, env: Record<string, string | undefined>): Result<ModelConfig, ConfigError> => {
  for (const model of config.models) {
    if (model.keyEnv) {
      const key = env[model.keyEnv];
      if (!key) {
        return { ok: false, error: { tag: "MissingEnv", key: model.keyEnv } };
      }
    }
    return { ok: true, value: model };
  }
  return { ok: false, error: { tag: "ValidationError", issues: [{ code: "custom", message: "No models configured", path: ["models"] }] } };
};

export const formatConfigError = (error: ConfigError): string => {
  switch (error.tag) {
    case "FileNotFound":
      return `Config file not found: ${error.path}`;
    case "ParseError":
      return `Config parse error: ${error.message}`;
    case "ValidationError":
      return error.issues
        .map((issue) => {
          const path = issue.path.length > 0 ? issue.path.join(".") : "(root)";
          return `${path}: ${issue.message}`;
        })
        .join("\n");
    case "MissingEnv":
      return `Required environment variable not set: ${error.key}`;
  }
};
