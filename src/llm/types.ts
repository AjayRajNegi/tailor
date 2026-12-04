import { type ZodType } from "zod";
import type { ModelConfig } from "../schemas/run.js";

export type { ModelConfig };

export type GenerateArgs<T> = {
  readonly system: string;
  readonly user: string;
  readonly schema: ZodType<T>;
  readonly timeoutMs: number;
};

export type Provider = {
  readonly id: string;
  readonly generate: <T>(args: GenerateArgs<T>) => Promise<Result<T, LlmError>>;
};

export type Result<T, E> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: E };

export type LlmError =
  | { readonly tag: "RateLimited"; readonly retryAfterMs?: number }
  | { readonly tag: "Unavailable"; readonly detail: string }
  | { readonly tag: "InvalidOutput"; readonly detail: string }
  | { readonly tag: "Timeout" };

export type ModelResponse<T> = {
  readonly modelId: string;
  readonly value: T;
};

export type CallModel = <T>(
  args: GenerateArgs<T>,
) => Promise<Result<ModelResponse<T>, AllModelsFailedError>>;

export type ModelFailure = {
  readonly modelId: string;
  readonly error: LlmError;
};

export type AllModelsFailedError = {
  readonly tag: "AllModelsFailed";
  readonly reasons: readonly ModelFailure[];
};

export const makeAllModelsFailed = (
  reasons: readonly ModelFailure[],
): AllModelsFailedError => ({
  tag: "AllModelsFailed",
  reasons,
});

export type ModelConfigWithKey = ModelConfig & {
  readonly apiKey: string;
};
