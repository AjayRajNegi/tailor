import { z } from "zod";

export const SkillTermSchema = z.object({
  term: z.string().min(1),
  expanded: z.string().optional(),
});

export const JdAnalysisSchema = z.object({
  roleTitle: z.string().min(1),
  company: z.string().nullable(),
  isInternship: z.boolean(),
  requiredYears: z.number().int().nonnegative().nullable(),
  requiredSkills: z.array(SkillTermSchema).default([]),
  preferredSkills: z.array(SkillTermSchema).default([]),
});

export type JdAnalysis = z.infer<typeof JdAnalysisSchema>;
export type SkillTerm = z.infer<typeof SkillTermSchema>;
