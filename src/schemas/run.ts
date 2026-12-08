import { z } from "zod";
import { EditProposalSchema } from "./edits.js";

export const ModelConfigSchema = z.object({
  provider: z.string(),
  id: z.string(),
  baseUrl: z.string().url().optional(),
  keyEnv: z.string().optional(),
  timeoutMs: z.number().int().positive(),
  maxRequestsPerMinute: z.number().int().positive().optional(),
});

export const GuardConfigSchema = z.object({
  maxRequiredYears: z.number().int().nonnegative(),
});

export const BannedConfigSchema = z.object({
  terms: z.array(z.string()).default([]),
  patterns: z.array(z.string()).default([]),
});

export const OutputConfigSchema = z.object({
  uploadFilename: z.string().min(1),
});

export const ConfigSchema = z.object({
  models: z.array(ModelConfigSchema).min(1),
  guard: GuardConfigSchema,
  banned: BannedConfigSchema,
  output: OutputConfigSchema,
});

export const RunMetaSchema = z.object({
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  company: z.string().min(1),
  role: z.string().min(1),
  lens: z.enum(["fullstack", "ai"]),
  internship: z.boolean(),
  skillsAdded: z.array(z.string()).default([]),
  model: z.string().min(1),
  runFolder: z.string().min(1),
  status: z.enum(["complete", "aborted", "failed"]),
  textLayerCheck: z.object({
    passed: z.boolean(),
    details: z.array(z.string()).default([]),
  }).optional(),
  timings: z.object({
    totalMs: z.number().int().nonnegative(),
    llmMs: z.number().int().nonnegative(),
    renderMs: z.number().int().nonnegative(),
  }).optional(),
});

export const ProposalWithMetaSchema = z.object({
  proposal: EditProposalSchema,
  meta: z.object({
    model: z.string().min(1),
    latencyMs: z.number().int().nonnegative(),
  }),
});

export const ApprovedEditsSchema = z.object({
  lens: z.enum(["fullstack", "ai"]),
  lensReason: z.string().min(1),
  skillsToAdd: z.array(z.object({ group: z.string().min(1), term: z.string().min(1) })).default([]),
  projectEdits: z.array(z.object({
    projectId: z.string().min(1),
    removeBulletId: z.string().min(1),
    newBullet: z.object({ text: z.string().min(1), sourceFactIds: z.array(z.string().min(1)).min(1) }),
    approved: z.boolean(),
  })).default([]),
  projectOrder: z.array(z.string().min(1)).default([]),
  skillGroupOrder: z.array(z.string().min(1)).default([]),
  rejectedSkillTerms: z.array(z.string()).default([]),
});

export const RenderDataSchema = z.object({
  basics: z.object({
    name: z.string().min(1),
    email: z.string().email(),
    phone: z.string().min(1),
    location: z.string().min(1),
    links: z.array(z.object({ label: z.string().min(1), url: z.string().url() })).default([]),
  }),
  headline: z.string().min(1),
  summary: z.string().min(1),
  education: z.array(z.object({
    institution: z.string().min(1),
    degree: z.string().min(1),
    start: z.string().min(1),
    end: z.string().min(1),
    score: z.string().optional(),
  })).default([]),
  skills: z.array(z.object({
    group: z.string().min(1),
    items: z.array(z.object({ name: z.string().min(1), aliases: z.array(z.string()).default([]) })).min(1),
  })).min(1),
  projects: z.array(z.object({
    id: z.string().min(1),
    name: z.string().min(1),
    start: z.string().min(1),
    end: z.string().min(1),
    status: z.string().optional(),
    url: z.string().url().optional(),
    stack: z.string().min(1),
    bullets: z.array(z.object({ id: z.string().min(1), text: z.string().min(1) })).default([]),
  })).min(1),
  experience: z.array(z.object({
    id: z.string().min(1),
    title: z.string().min(1),
    company: z.string().min(1),
    start: z.string().min(1),
    end: z.string().min(1),
    bullets: z.array(z.string().min(1)).default([]),
  })).default([]),
  isInternship: z.boolean(),
  sectionOrder: z.array(z.enum(["summary", "skills", "projects", "experience", "education"])).optional(),
});

export type Config = z.infer<typeof ConfigSchema>;
export type ModelConfig = z.infer<typeof ModelConfigSchema>;
export type GuardConfig = z.infer<typeof GuardConfigSchema>;
export type BannedConfig = z.infer<typeof BannedConfigSchema>;
export type OutputConfig = z.infer<typeof OutputConfigSchema>;
export type RunMeta = z.infer<typeof RunMetaSchema>;
export type ProposalWithMeta = z.infer<typeof ProposalWithMetaSchema>;
export type ApprovedEdits = z.infer<typeof ApprovedEditsSchema>;
export type RenderData = z.infer<typeof RenderDataSchema>;
