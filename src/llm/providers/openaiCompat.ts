import OpenAI from "openai";
import {
  type GenerateArgs,
  type LlmError,
  type ModelConfigWithKey,
  type Provider,
} from "../types.js";

const parseRetryAfterMs = (value: string | undefined): number | undefined => {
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
    error.name === "APIConnectionTimeoutError" ||
    error.name === "TimeoutError" ||
    error.name === "AbortError" ||
    error.message.toLowerCase().includes("timeout") ||
    error.message.toLowerCase().includes("timed out")
  );
};

const toLlmError = (error: unknown): LlmError => {
  if (isTimeoutError(error)) {
    return { tag: "Timeout" };
  }

  if (error instanceof OpenAI.APIError) {
    if (error.status === 429) {
      return {
        tag: "RateLimited",
        retryAfterMs: parseRetryAfterMs(error.headers?.["retry-after"]),
      };
    }
    if (error.status === 408 || error.status === 504) {
      return { tag: "Timeout" };
    }
    if (error.status === 400 || error.status === 422) {
      return { tag: "InvalidOutput", detail: error.message };
    }
    return { tag: "Unavailable", detail: error.message };
  }

  if (error instanceof Error) {
    if (
      error.message.includes("ECONNREFUSED") ||
      error.message.includes("ENOTFOUND") ||
      error.message.includes("ECONNRESET")
    ) {
      return { tag: "Unavailable", detail: error.message };
    }
    return { tag: "Unavailable", detail: error.message };
  }

  return { tag: "Unavailable", detail: String(error) };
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

export const makeOpenaiCompatProvider = (
  config: ModelConfigWithKey,
): Provider => {
  const client = new OpenAI({
    apiKey: config.apiKey,
    baseURL: config.baseUrl,
    timeout: config.timeoutMs,
    maxRetries: 0,
  });

  return {
    id: config.id,
    async generate<T>(args: GenerateArgs<T>) {
      try {
        const completion = await client.chat.completions.create(
          {
            model: config.id,
            messages: [
              { role: "system", content: args.system },
              { role: "user", content: args.user },
            ],
            temperature: 0,
          },
          { timeout: args.timeoutMs },
        );

        const content = completion.choices[0]?.message?.content;
        if (!content) {
          return {
            ok: false,
            error: { tag: "InvalidOutput", detail: "Empty response from model" },
          };
        }

        let parsed: unknown;
        try {
          parsed = JSON.parse(extractJsonText(content));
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

        const result = args.schema.safeParse(parsed);
        if (!result.success) {
          return {
            ok: false,
            error: {
              tag: "InvalidOutput",
              detail: result.error.issues
                .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
                .join("; "),
            },
          };
        }

        return { ok: true, value: result.data };
      } catch (error) {
        return { ok: false, error: toLlmError(error) };
      }
    },
  };
};
