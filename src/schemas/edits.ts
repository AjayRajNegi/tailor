import { z } from "zod";

export const NewBulletSchema = z.object({
  text: z.string().min(1),
  sourceFactIds: z.array(z.string().min(1)).min(1),
});

export const ProjectEditSchema = z.object({
  projectId: z.string().min(1),
  removeBulletId: z.string().min(1),
  newBullet: NewBulletSchema,
});

export const SkillToAddSchema = z.object({
  group: z.string().min(1),
  term: z.string().min(1),
});

export const EditProposalSchema = z.object({
  lens: z.enum(["fullstack", "ai"]),
  lensReason: z.string().min(1),
  skillsToAdd: z.array(SkillToAddSchema).default([]),
  projectEdits: z.array(ProjectEditSchema).default([]),
  projectOrder: z.array(z.string().min(1)).default([]),
  skillGroupOrder: z.array(z.string().min(1)).default([]),
});

export type EditProposal = z.infer<typeof EditProposalSchema>;
export type ProjectEdit = z.infer<typeof ProjectEditSchema>;
export type NewBullet = z.infer<typeof NewBulletSchema>;
export type SkillToAdd = z.infer<typeof SkillToAddSchema>;
