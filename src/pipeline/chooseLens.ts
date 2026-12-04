import { z } from "zod";
import {
  type AllModelsFailedError,
  type CallModel,
  type Result,
} from "../llm/types.js";
import { type Profile } from "../schemas/profile.js";
import { type JdAnalysis } from "../schemas/jd.js";
import { type BannedConfig } from "../schemas/run.js";
import { scanForBannedTerms } from "../rules/banned.js";

export const LensChoiceSchema = z.object({
  lens: z.enum(["fullstack", "ai"]),
  reason: z
    .string()
    .min(1)
    .refine((value) => !/[\r\n]/.test(value), {
      message: "reason must be a single line",
    }),
});

export type LensChoice = z.infer<typeof LensChoiceSchema>;

export type ChooseLensArgs = {
  readonly prompt: string;
  readonly analysis: JdAnalysis;
  readonly profile: Profile;
  readonly banned: BannedConfig;
  readonly timeoutMs: number;
};

export type ChooseLensSuccess = {
  readonly choice: LensChoice;
  readonly modelId: string;
};

export type ChooseLensError =
  | { readonly tag: "AllModelsFailed"; readonly error: AllModelsFailedError }
  | { readonly tag: "InvalidLens"; readonly lens: string }
  | { readonly tag: "BannedReason"; readonly reason: string; readonly term: string };

export const buildLensUserMessage = (
  analysis: JdAnalysis,
  profile: Profile,
): string =>
  [
    "<lens_input>",
    JSON.stringify(
      {
        job: analysis,
        lenses: profile.lenses.map((lens) => ({
          id: lens.id,
          headline: lens.headline,
        })),
        projects: profile.projects.map((project) => project.name),
      },
      null,
      2,
    ),
    "</lens_input>",
    "",
    "Return the JSON object described by the system prompt.",
  ].join("\n");

const firstBannedTerm = (
  text: string,
  banned: BannedConfig,
): string | undefined => {
  const scan = scanForBannedTerms(text, banned);
  return scan.matches[0]?.term;
};

const validateChoice = (
  choice: LensChoice,
  profile: Profile,
): ChooseLensError | undefined => {
  if (!profile.lenses.some((lens) => lens.id === choice.lens)) {
    return { tag: "InvalidLens", lens: choice.lens };
  }
  return undefined;
};

export const chooseLens = async (
  callModel: CallModel,
  args: ChooseLensArgs,
): Promise<Result<ChooseLensSuccess, ChooseLensError>> => {
  const user = buildLensUserMessage(args.analysis, args.profile);

  const first = await callModel({
    system: args.prompt,
    user,
    schema: LensChoiceSchema,
    timeoutMs: args.timeoutMs,
  });

  if (!first.ok) {
    return { ok: false, error: { tag: "AllModelsFailed", error: first.error } };
  }

  const firstChoice = first.value.value;
  const firstLensError = validateChoice(firstChoice, args.profile);
  if (firstLensError) {
    return { ok: false, error: firstLensError };
  }

  const firstBanned = firstBannedTerm(firstChoice.reason, args.banned);
  if (!firstBanned) {
    return {
      ok: true,
      value: { choice: firstChoice, modelId: first.value.modelId },
    };
  }

  const retry = await callModel({
    system: args.prompt,
    user: [
      user,
      "",
      "<validation_feedback>",
      `The reason contains the banned term "${firstBanned}". Rewrite it as one line without that term or any years-of-experience claim.`,
      "</validation_feedback>",
    ].join("\n"),
    schema: LensChoiceSchema,
    timeoutMs: args.timeoutMs,
  });

  if (retry.ok) {
    const retryChoice = retry.value.value;
    const retryLensError = validateChoice(retryChoice, args.profile);
    if (retryLensError) {
      return { ok: false, error: retryLensError };
    }

    const retryBanned = firstBannedTerm(retryChoice.reason, args.banned);
    if (!retryBanned) {
      return {
        ok: true,
        value: { choice: retryChoice, modelId: retry.value.modelId },
      };
    }

    return {
      ok: false,
      error: {
        tag: "BannedReason",
        reason: retryChoice.reason,
        term: retryBanned,
      },
    };
  }

  return {
    ok: false,
    error: {
      tag: "BannedReason",
      reason: firstChoice.reason,
      term: firstBanned,
    },
  };
};
