import {
  type GenerateArgs,
  type LlmError,
  type Provider,
  type Result,
} from "./types.js";

export type FakeProviderBehavior =
  | { readonly tag: "Success"; readonly value: unknown }
  | { readonly tag: "InvalidJSON" }
  | { readonly tag: "WrongSchema"; readonly errorDetail: string }
  | { readonly tag: "Timeout" }
  | { readonly tag: "RateLimited"; readonly retryAfterMs?: number }
  | { readonly tag: "Unavailable"; readonly detail: string }
  | { readonly tag: "Sequence"; readonly behaviors: readonly FakeProviderBehavior[] };

type SingleBehavior = Exclude<FakeProviderBehavior, { tag: "Sequence" }>;

const unavailableBehavior = (detail: string): SingleBehavior => ({
  tag: "Unavailable",
  detail,
});

const behaviourAt = (
  behavior: FakeProviderBehavior,
  callIndex: number,
): SingleBehavior => {
  if (behavior.tag !== "Sequence") return behavior;
  if (behavior.behaviors.length === 0) {
    return unavailableBehavior("Empty sequence behavior");
  }
  return behavior.behaviors[
    Math.min(callIndex, behavior.behaviors.length - 1)
  ] as SingleBehavior;
};

export const makeFakeProvider = (
  id: string,
  behavior: FakeProviderBehavior,
): Provider => {
  let callIndex = 0;

  return {
    id,
    async generate<T>(): Promise<Result<T, LlmError>> {
      const current = behaviourAt(behavior, callIndex);
      callIndex += 1;

      switch (current.tag) {
        case "Success":
          return { ok: true, value: current.value as T };
        case "InvalidJSON":
          return {
            ok: false,
            error: {
              tag: "InvalidOutput",
              detail: "Response is not valid JSON",
            },
          };
        case "WrongSchema":
          return {
            ok: false,
            error: { tag: "InvalidOutput", detail: current.errorDetail },
          };
        case "Timeout":
          return { ok: false, error: { tag: "Timeout" } };
        case "RateLimited":
          return {
            ok: false,
            error: {
              tag: "RateLimited",
              retryAfterMs: current.retryAfterMs,
            },
          };
        case "Unavailable":
          return {
            ok: false,
            error: { tag: "Unavailable", detail: current.detail },
          };
      }
    },
  };
};

export const makeSuccessProvider = <T>(id: string, value: T): Provider =>
  makeFakeProvider(id, { tag: "Success", value });

export const makeInvalidJsonProvider = (id: string): Provider =>
  makeFakeProvider(id, { tag: "InvalidJSON" });

export const makeWrongSchemaProvider = (id: string, detail: string): Provider =>
  makeFakeProvider(id, { tag: "WrongSchema", errorDetail: detail });

export const makeTimeoutProvider = (id: string): Provider =>
  makeFakeProvider(id, { tag: "Timeout" });

export const makeRateLimitedProvider = (
  id: string,
  retryAfterMs?: number,
): Provider => makeFakeProvider(id, { tag: "RateLimited", retryAfterMs });

export const makeUnavailableProvider = (
  id: string,
  detail: string,
): Provider => makeFakeProvider(id, { tag: "Unavailable", detail });

export const makeSequenceProvider = (
  id: string,
  behaviors: readonly FakeProviderBehavior[],
): Provider => makeFakeProvider(id, { tag: "Sequence", behaviors });

export const makeRetryThenSucceedProvider = <T>(
  id: string,
  value: T,
  failCount: number,
): Provider =>
  makeFakeProvider(id, {
    tag: "Sequence",
    behaviors: [
      ...Array.from({ length: failCount }, () => ({
        tag: "WrongSchema" as const,
        errorDetail: "Simulated invalid output",
      })),
      { tag: "Success", value },
    ],
  });

export const makeRateLimitedThenSucceedProvider = <T>(
  id: string,
  value: T,
): Provider =>
  makeFakeProvider(id, {
    tag: "Sequence",
    behaviors: [
      { tag: "RateLimited", retryAfterMs: 10 },
      { tag: "Success", value },
    ],
  });

const llmErrorToBehavior = (error: LlmError): SingleBehavior => {
  switch (error.tag) {
    case "RateLimited":
      return { tag: "RateLimited", retryAfterMs: error.retryAfterMs };
    case "Unavailable":
      return { tag: "Unavailable", detail: error.detail };
    case "InvalidOutput":
      return { tag: "WrongSchema", errorDetail: error.detail };
    case "Timeout":
      return { tag: "Timeout" };
  }
};

export const makeFailAllProvider = (id: string, error: LlmError): Provider =>
  makeFakeProvider(id, {
    tag: "Sequence",
    behaviors: Array.from({ length: 4 }, () => llmErrorToBehavior(error)),
  });

export type RecordedCall = {
  readonly system: string;
  readonly user: string;
  readonly timeoutMs: number;
};

export type RecordingProvider = {
  readonly provider: Provider;
  readonly calls: () => readonly RecordedCall[];
};

export const makeRecordingProvider = (inner: Provider): RecordingProvider => {
  let calls: readonly RecordedCall[] = [];

  return {
    provider: {
      id: inner.id,
      async generate<T>(args: GenerateArgs<T>): Promise<Result<T, LlmError>> {
        calls = [
          ...calls,
          {
            system: args.system,
            user: args.user,
            timeoutMs: args.timeoutMs,
          },
        ];
        return inner.generate(args);
      },
    },
    calls: () => calls,
  };
};

export const makeFakeArgs = <T>(
  schema: GenerateArgs<T>["schema"],
  overrides: Partial<Omit<GenerateArgs<T>, "schema">> = {},
): GenerateArgs<T> => ({
  system: "Test system prompt",
  user: "Test user prompt",
  schema,
  timeoutMs: 1000,
  ...overrides,
});
