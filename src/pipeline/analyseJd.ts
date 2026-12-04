import { type AllModelsFailedError, type CallModel, type Result } from "../llm/types.js";
import { JdAnalysisSchema, type JdAnalysis } from "../schemas/jd.js";

export type AnalyseJdArgs = {
  readonly prompt: string;
  readonly jdText: string;
  readonly timeoutMs: number;
};

export type AnalyseJdSuccess = {
  readonly analysis: JdAnalysis;
  readonly modelId: string;
};

export const buildJdUserMessage = (jdText: string): string =>
  [
    "<job_description>",
    jdText.trim(),
    "</job_description>",
    "",
    "Return the JSON object described by the system prompt.",
  ].join("\n");

export const analyseJd = async (
  callModel: CallModel,
  args: AnalyseJdArgs,
): Promise<Result<AnalyseJdSuccess, AllModelsFailedError>> => {
  const result = await callModel({
    system: args.prompt,
    user: buildJdUserMessage(args.jdText),
    schema: JdAnalysisSchema,
    timeoutMs: args.timeoutMs,
  });

  if (!result.ok) return result;

  return {
    ok: true,
    value: {
      analysis: result.value.value,
      modelId: result.value.modelId,
    },
  };
};
