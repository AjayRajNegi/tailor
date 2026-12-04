import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

import { createOpencodeClient } from "@opencode-ai/sdk/v2";
import type {
  SessionMessage,
  SessionMessageAssistantText,
} from "@opencode-ai/sdk/v2/types";
import { z } from "zod";

import {
  type GenerateArgs,
  type LlmError,
  type ModelConfig,
  type Provider,
  type Result,
} from "../types.js";

const SERVICE_USERNAME = "opencode";
const POLL_INTERVAL_MS = 250;
const CLEANUP_TIMEOUT_MS = 2_000;

export type OpencodeProviderDeps = {
  readonly env?: Record<string, string | undefined>;
  readonly directory?: string;
  readonly readFile?: (path: string) => string;
  readonly serviceStatus?: () => string;
  readonly sleep?: (ms: number) => Promise<void>;
  readonly now?: () => number;
};

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

const describeError = (error: unknown): string => {
  if (error === undefined || error === null) return "Unknown error";
  if (typeof error === "string") return error;

  if (isRecord(error) && typeof error.message === "string") {
    return error.message;
  }

  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
};

const parseRetryAfterMs = (value: string | null): number | undefined => {
  if (!value) return undefined;

  const seconds = Number(value);
  if (Number.isFinite(seconds)) return Math.max(0, seconds * 1000);

  const date = Date.parse(value);
  if (!Number.isNaN(date)) return Math.max(0, date - Date.now());

  return undefined;
};

const isTimeoutError = (error: unknown): boolean => {
  if (!(error instanceof Error)) return false;

  return (
    error.name === "TimeoutError" ||
    error.name === "AbortError" ||
    error.message.toLowerCase().includes("timeout") ||
    error.message.toLowerCase().includes("timed out")
  );
};

const toLlmError = (error: unknown): LlmError => {
  if (isTimeoutError(error)) return { tag: "Timeout" };

  if (error instanceof Error) {
    return { tag: "Unavailable", detail: error.message };
  }

  return { tag: "Unavailable", detail: String(error) };
};

const apiError = (response: Response, error: unknown): LlmError => {
  const detail = describeError(error);

  switch (response.status) {
    case 429:
      return {
        tag: "RateLimited",
        retryAfterMs: parseRetryAfterMs(response.headers.get("retry-after")),
      };
    case 408:
    case 504:
      return { tag: "Timeout" };
    case 400:
    case 422:
      return { tag: "InvalidOutput", detail };
    default:
      return {
        tag: "Unavailable",
        detail: `opencode returned HTTP ${response.status}: ${detail}`,
      };
  }
};

const extractJsonText = (content: string): string => {
  const trimmed = content.trim();
  const unfenced = trimmed.startsWith("```")
    ? trimmed.replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "")
    : trimmed;

  try {
    JSON.parse(unfenced);
    return unfenced;
  } catch {
    const start = unfenced.indexOf("{");
    const end = unfenced.lastIndexOf("}");
    if (start >= 0 && end > start) {
      const candidate = unfenced.slice(start, end + 1);
      JSON.parse(candidate);
      return candidate;
    }
    throw new Error("No JSON object found in the response");
  }
};

const splitModelId = (id: string): { providerID: string; id: string } => {
  const slash = id.indexOf("/");

  if (slash <= 0) {
    return { providerID: SERVICE_USERNAME, id };
  }

  return {
    providerID: id.slice(0, slash),
    id: id.slice(slash + 1),
  };
};

const configDirectory = (
  env: Record<string, string | undefined>,
): string => env.XDG_CONFIG_HOME ?? join(homedir(), ".config");

const serviceConfigPath = (
  env: Record<string, string | undefined>,
): string => join(configDirectory(env), "opencode", "service.json");

const parseServiceUrl = (output: string): string | undefined => {
  const line = output
    .split(/\r?\n/)
    .map((entry) => entry.trim())
    .find((entry) => /^https?:\/\//.test(entry));

  return line?.replace(/\/+$/, "");
};

const resolveBaseUrl = (
  config: ModelConfig,
  deps: OpencodeProviderDeps,
  env: Record<string, string | undefined>,
): string | undefined => {
  if (config.baseUrl) return config.baseUrl.replace(/\/+$/, "");

  const fromEnv = env.OPENCODE_SERVER_URL?.trim();
  if (fromEnv) return fromEnv.replace(/\/+$/, "");

  try {
    const status =
      deps.serviceStatus ??
      (() =>
        execFileSync("opencode", ["service", "status"], {
          encoding: "utf8",
          timeout: 10_000,
        }));

    return parseServiceUrl(status());
  } catch {
    return undefined;
  }
};

const resolvePassword = (
  deps: OpencodeProviderDeps,
  env: Record<string, string | undefined>,
): string | undefined => {
  const fromEnv = env.OPENCODE_SERVER_PASSWORD?.trim();
  if (fromEnv) return fromEnv;

  try {
    const read =
      deps.readFile ??
      ((path: string): string => readFileSync(path, "utf8"));
    const parsed: unknown = JSON.parse(read(serviceConfigPath(env)));

    if (
      isRecord(parsed) &&
      typeof parsed.password === "string" &&
      parsed.password.length > 0
    ) {
      return parsed.password;
    }

    return undefined;
  } catch {
    return undefined;
  }
};

const makeUnavailableProvider = (id: string, detail: string): Provider => ({
  id,
  generate: async <T>(): Promise<Result<T, LlmError>> => ({
    ok: false,
    error: { tag: "Unavailable", detail },
  }),
});

const assistantText = (message: SessionMessage): string | undefined => {
  if (message.type !== "assistant") return undefined;

  const text = message.content
    .filter(
      (part): part is SessionMessageAssistantText => part.type === "text",
    )
    .map((part) => part.text)
    .join("");

  return text.length > 0 ? text : undefined;
};

const jsonSchemaFor = (schema: z.ZodType): Record<string, unknown> | undefined => {
  try {
    const json = z.toJSONSchema(schema, { io: "input" });
    return isRecord(json) ? json : undefined;
  } catch {
    return undefined;
  }
};

const remainingMs = (deadline: number, now: () => number): number =>
  Math.max(0, deadline - now());

const signalFor = (deadline: number, now: () => number): AbortSignal =>
  AbortSignal.timeout(Math.max(1, remainingMs(deadline, now)));

type RawPrompt = (
  parameters: { sessionID: string },
  options: { body: unknown; signal?: AbortSignal },
) => Promise<{
  readonly data?: { readonly data?: { readonly id?: string } };
  readonly error?: unknown;
  readonly response: Response;
}>;

type MessagesResult = {
  readonly data?: {
    readonly data?: readonly SessionMessage[];
  };
  readonly error?: unknown;
  readonly response: Response;
};

const createSession = async (
  client: ReturnType<typeof createOpencodeClient>,
  model: { providerID: string; id: string },
  directory: string,
  deadline: number,
  now: () => number,
): Promise<Result<string, LlmError>> => {
  try {
    const created = await client.v2.session.create(
      {
        location: { directory },
        model,
      },
      { signal: signalFor(deadline, now) },
    );

    if (created.error !== undefined) {
      return { ok: false, error: apiError(created.response, created.error) };
    }

    const sessionID = created.data?.data?.id;
    if (!sessionID) {
      return {
        ok: false,
        error: {
          tag: "InvalidOutput",
          detail: "opencode did not return a session id",
        },
      };
    }

    return { ok: true, value: sessionID };
  } catch (error) {
    return { ok: false, error: toLlmError(error) };
  }
};

const deleteSession = async (
  baseUrl: string,
  authorization: string,
  sessionID: string,
): Promise<void> => {
  try {
    await fetch(`${baseUrl}/api/session/${encodeURIComponent(sessionID)}`, {
      method: "DELETE",
      headers: { authorization },
      signal: AbortSignal.timeout(CLEANUP_TIMEOUT_MS),
    });
  } catch {
    // Best effort only. A leftover session must not fail a successful call.
  }
};

const listMessages = async (
  client: ReturnType<typeof createOpencodeClient>,
  sessionID: string,
  deadline: number,
  now: () => number,
): Promise<Result<readonly SessionMessage[], LlmError>> => {
  try {
    const listed: MessagesResult = await client.v2.session.messages(
      { sessionID, order: "desc", limit: 10 },
      { signal: signalFor(deadline, now) },
    );

    if (listed.error !== undefined) {
      return { ok: false, error: apiError(listed.response, listed.error) };
    }

    return { ok: true, value: listed.data?.data ?? [] };
  } catch (error) {
    return { ok: false, error: toLlmError(error) };
  }
};

const waitForAssistant = async (
  client: ReturnType<typeof createOpencodeClient>,
  sessionID: string,
  deadline: number,
  now: () => number,
  sleep: (ms: number) => Promise<void>,
): Promise<Result<string, LlmError>> => {
  for (;;) {
    const listed = await listMessages(client, sessionID, deadline, now);
    if (!listed.ok) return listed;

    const assistant = listed.value.find(
      (message) => message.type === "assistant",
    );

    if (assistant !== undefined && assistant.type === "assistant") {
      if (assistant.error !== undefined) {
        return {
          ok: false,
          error: {
            tag: "Unavailable",
            detail: describeError(assistant.error),
          },
        };
      }

      if (assistant.finish !== undefined) {
        const text = assistantText(assistant);
        if (text !== undefined) return { ok: true, value: text };

        return {
          ok: false,
          error: { tag: "InvalidOutput", detail: "Empty response from model" },
        };
      }
    }

    const remaining = remainingMs(deadline, now);
    if (remaining <= 0) {
      return { ok: false, error: { tag: "Timeout" } };
    }

    await sleep(Math.min(POLL_INTERVAL_MS, remaining));
  }
};

const runSession = async <T>(
  client: ReturnType<typeof createOpencodeClient>,
  sessionID: string,
  args: GenerateArgs<T>,
  deadline: number,
  now: () => number,
  sleep: (ms: number) => Promise<void>,
  cleanup: () => Promise<void>,
): Promise<Result<T, LlmError>> => {
  try {
    const prompt = client.v2.session.prompt as unknown as RawPrompt;
    const schema = jsonSchemaFor(args.schema);

    const body =
      schema === undefined
        ? { text: `${args.system}\n\n---\n\n${args.user}` }
        : {
            text: `${args.system}\n\n---\n\n${args.user}`,
            format: {
              type: "json_schema",
              schema,
              retryCount: 0,
            },
          };

    const prompted = await prompt(
      { sessionID },
      { body, signal: signalFor(deadline, now) },
    );

    if (prompted.error !== undefined) {
      return {
        ok: false,
        error: apiError(prompted.response, prompted.error),
      };
    }

    const response = await waitForAssistant(
      client,
      sessionID,
      deadline,
      now,
      sleep,
    );

    if (!response.ok) return response;

    let parsed: unknown;
    try {
      parsed = JSON.parse(extractJsonText(response.value));
    } catch (error) {
      return {
        ok: false,
        error: {
          tag: "InvalidOutput",
          detail:
            error instanceof Error
              ? error.message
              : "Response is not valid JSON",
        },
      };
    }

    const validated = args.schema.safeParse(parsed);
    if (!validated.success) {
      return {
        ok: false,
        error: {
          tag: "InvalidOutput",
          detail: validated.error.issues
            .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
            .join("; "),
        },
      };
    }

    return { ok: true, value: validated.data };
  } catch (error) {
    return { ok: false, error: toLlmError(error) };
  } finally {
    await cleanup();
  }
};

export const makeOpencodeProvider = (
  config: ModelConfig,
  deps: OpencodeProviderDeps = {},
): Provider => {
  const env = deps.env ?? {};
  const baseUrl = resolveBaseUrl(config, deps, env);

  if (!baseUrl) {
    return makeUnavailableProvider(
      config.id,
      "Could not find a running opencode server. Start it with `opencode service start` or set baseUrl for this model.",
    );
  }

  const password = resolvePassword(deps, env);

  if (!password) {
    return makeUnavailableProvider(
      config.id,
      "Could not read the opencode server password from OPENCODE_SERVER_PASSWORD or the opencode service config.",
    );
  }

  const authorization = `Basic ${Buffer.from(
    `${SERVICE_USERNAME}:${password}`,
  ).toString("base64")}`;

  const authedFetch = Object.assign(
    async (
      input: Parameters<typeof fetch>[0],
      init?: Parameters<typeof fetch>[1],
    ): Promise<Response> => {
      const request =
        input instanceof Request
          ? input
          : new Request(input instanceof URL ? input.toString() : input, init);
      const headers = new Headers(request.headers);
      headers.set("authorization", authorization);
      return fetch(new Request(request, { headers }));
    },
    { preconnect: fetch.preconnect },
  );

  const client = createOpencodeClient({
    baseUrl,
    fetch: authedFetch,
  });

  const model = splitModelId(config.id);
  const directory = deps.directory ?? process.cwd();
  const now = deps.now ?? Date.now;
  const sleep = deps.sleep ?? defaultSleep;

  return {
    id: config.id,
    async generate<T>(args: GenerateArgs<T>): Promise<Result<T, LlmError>> {
      const deadline = now() + args.timeoutMs;
      const created = await createSession(
        client,
        model,
        directory,
        deadline,
        now,
      );

      if (!created.ok) return created;

      const sessionID = created.value;

      return runSession(
        client,
        sessionID,
        args,
        deadline,
        now,
        sleep,
        () => deleteSession(baseUrl, authorization, sessionID),
      );
    },
  };
};
