import {
  type AllModelsFailedError,
  type GenerateArgs,
  type LlmError,
  type ModelConfig,
  type ModelFailure,
  type ModelResponse,
  type Provider,
  type Result,
  makeAllModelsFailed,
} from "./types.js";
import { makeOpenaiCompatProvider } from "./providers/openaiCompat.js";
import { makeOpencodeProvider } from "./providers/opencode.js";

export type ChainDeps = {
  readonly sleep?: (ms: number) => Promise<void>;
  readonly now?: () => number;
};

export type ChainSuccess<T> = ModelResponse<T>;

const defaultSleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

const makeUnavailableProvider = (id: string, detail: string): Provider => ({
  id,
  generate: async <T>(): Promise<Result<T, LlmError>> => ({
    ok: false,
    error: { tag: "Unavailable", detail },
  }),
});

const withRateLimit = (
  provider: Provider,
  maxRequestsPerMinute: number | undefined,
  deps: ChainDeps,
): Provider => {
  if (maxRequestsPerMinute === undefined || maxRequestsPerMinute <= 0) {
    return provider;
  }

  const sleep = deps.sleep ?? defaultSleep;
  const now = deps.now ?? Date.now;
  let requestTimes: readonly number[] = [];

  return {
    id: provider.id,
    async generate<T>(args: GenerateArgs<T>): Promise<Result<T, LlmError>> {
      const startedAt = now();
      const inWindow = requestTimes.filter((time) => startedAt - time < 60_000);
      const oldest = inWindow[0];

      if (inWindow.length >= maxRequestsPerMinute && oldest !== undefined) {
        await sleep(60_000 - (startedAt - oldest) + 1);
      }

      const requestAt = now();
      requestTimes = [
        ...requestTimes.filter((time) => requestAt - time < 60_000),
        requestAt,
      ];

      return provider.generate(args);
    },
  };
};

export const createProviders = (
  configs: readonly ModelConfig[],
  env: Record<string, string | undefined>,
  deps: ChainDeps = {},
): readonly Provider[] =>
  configs.map((config) => {
    if (config.provider === "opencode") {
      const provider = makeOpencodeProvider(config, {
        env,
        sleep: deps.sleep,
        now: deps.now,
      });

      return withRateLimit(provider, config.maxRequestsPerMinute, deps);
    }

    if (config.provider !== "openaiCompat") {
      return makeUnavailableProvider(
        config.id,
        `Unsupported provider: ${config.provider}`,
      );
    }

    if (!config.keyEnv) {
      return makeUnavailableProvider(
        config.id,
        "No keyEnv configured for openaiCompat provider",
      );
    }

    const apiKey = env[config.keyEnv];
    if (!apiKey) {
      return makeUnavailableProvider(
        config.id,
        `Missing environment variable: ${config.keyEnv}`,
      );
    }

    const provider = makeOpenaiCompatProvider({ ...config, apiKey });
    return withRateLimit(provider, config.maxRequestsPerMinute, deps);
  });

const retryWithinModel = async <T>(
  provider: Provider,
  args: GenerateArgs<T>,
  deps: ChainDeps,
): Promise<Result<T, LlmError>> => {
  const first = await provider.generate(args);

  if (first.ok) return first;

  if (first.error.tag === "InvalidOutput") {
    return provider.generate({
      ...args,
      user: [
        args.user,
        "",
        "Your previous response was rejected by validation:",
        first.error.detail,
        "Return only a valid JSON object that satisfies the required schema.",
      ].join("\n"),
    });
  }

  if (first.error.tag === "RateLimited") {
    const sleep = deps.sleep ?? defaultSleep;
    await sleep(first.error.retryAfterMs ?? 1000);
    return provider.generate(args);
  }

  return first;
};

export const callWithChain = async <T>(
  providers: readonly Provider[],
  args: GenerateArgs<T>,
  deps: ChainDeps = {},
): Promise<Result<ChainSuccess<T>, AllModelsFailedError>> => {
  let reasons: readonly ModelFailure[] = [];

  for (const provider of providers) {
    const result = await retryWithinModel(provider, args, deps);

    if (result.ok) {
      return { ok: true, value: { modelId: provider.id, value: result.value } };
    }

    reasons = [...reasons, { modelId: provider.id, error: result.error }];
  }

  return { ok: false, error: makeAllModelsFailed(reasons) };
};
