import { type JdAnalysis } from "../schemas/jd.js";

export type ExperienceGuardDecision =
  | { readonly tag: "Proceed"; readonly requiredYears: number | null }
  | {
      readonly tag: "Confirm";
      readonly requiredYears: number;
      readonly maxRequiredYears: number;
      readonly message: string;
    };

export const formatExperienceGuardWarning = (
  requiredYears: number,
  maxRequiredYears: number,
): string =>
  `This job asks for ${requiredYears} years of experience, above the configured limit of ${maxRequiredYears}. Continue anyway?`;

export const evaluateExperienceGuard = (
  analysis: JdAnalysis,
  maxRequiredYears: number,
): ExperienceGuardDecision => {
  if (analysis.requiredYears === null || analysis.requiredYears <= maxRequiredYears) {
    return { tag: "Proceed", requiredYears: analysis.requiredYears };
  }

  return {
    tag: "Confirm",
    requiredYears: analysis.requiredYears,
    maxRequiredYears,
    message: formatExperienceGuardWarning(
      analysis.requiredYears,
      maxRequiredYears,
    ),
  };
};
