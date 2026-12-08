import { z } from "zod";

export const LinkSchema = z.object({
  label: z.string().min(1),
  url: z.string().url(),
});

export const BasicsSchema = z.object({
  name: z.string().min(1),
  email: z.string().email(),
  phone: z.string().min(1),
  location: z.string().min(1),
  links: z.array(LinkSchema).default([]),
});

export const EducationSchema = z.object({
  institution: z.string().min(1),
  degree: z.string().min(1),
  start: z.string().min(1),
  end: z.string().min(1),
  score: z.string().optional(),
});

export const SkillSchema = z.object({
  name: z.string().min(1),
  aliases: z.array(z.string()).default([]),
});

export const SkillGroupSchema = z.object({
  group: z.string().min(1),
  items: z.array(SkillSchema).min(1),
});

export const ExperienceSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  company: z.string().min(1),
  start: z.string().min(1),
  end: z.string().min(1),
  bullets: z.array(z.string().min(1)).default([]),
});

export const BulletSchema = z.object({
  id: z.string().min(1),
  text: z.string().min(1),
});

export const FactSchema = z.object({
  id: z.string().min(1),
  text: z.string().min(1),
});

export const ProjectSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  start: z.string().min(1),
  end: z.string().min(1),
  status: z.string().optional(),
  url: z.string().url().optional(),
  stack: z.string().min(1),
  bullets: z.array(BulletSchema).default([]),
  facts: z.array(FactSchema).default([]),
});

export const LensSchema = z.object({
  id: z.enum(["fullstack", "ai"]),
  headline: z.string().min(1),
  summary: z.string().min(1),
  skillGroupOrder: z.array(z.string().min(1)).min(1),
  projectOrder: z.array(z.string().min(1)).min(1),
  sectionOrder: z.array(z.enum(["summary", "skills", "projects", "experience", "education"])).min(1),
});

const uniqueItems = <T>(items: readonly T[], key: (item: T) => string): boolean => {
  const keys = items.map(key);
  return keys.length === new Set(keys).size;
};

export const ProfileSchema = z.object({
  basics: BasicsSchema,
  education: z.array(EducationSchema).default([]),
  skills: z.array(SkillGroupSchema).min(1),
  experience: z.array(ExperienceSchema).default([]),
  projects: z.array(ProjectSchema).min(1),
  lenses: z.array(LensSchema).length(2),
}).refine(
  (profile) => uniqueItems(profile.lenses, (l) => l.id),
  { message: "Lens IDs must be unique", path: ["lenses"] }
).refine(
  (profile) => uniqueItems(profile.projects, (p) => p.id),
  { message: "Project IDs must be unique", path: ["projects"] }
).refine(
  (profile) => uniqueItems(profile.experience, (e) => e.id),
  { message: "Experience IDs must be unique", path: ["experience"] }
).refine(
  (profile) => uniqueItems(profile.skills, (s) => s.group),
  { message: "Skill group names must be unique", path: ["skills"] }
).refine(
  (profile) => profile.projects.every((p) => uniqueItems(p.bullets, (b) => b.id)),
  { message: "Bullet IDs must be unique within each project", path: ["projects"] }
).refine(
  (profile) => profile.projects.every((p) => uniqueItems(p.facts, (f) => f.id)),
  { message: "Fact IDs must be unique within each project", path: ["projects"] }
).refine(
  (profile) => profile.projects.every((p) => p.facts.length > 0),
  { message: "Each project must have at least one fact", path: ["projects"] }
);

export type Profile = z.infer<typeof ProfileSchema>;
export type Basics = z.infer<typeof BasicsSchema>;
export type Education = z.infer<typeof EducationSchema>;
export type Skill = z.infer<typeof SkillSchema>;
export type SkillGroup = z.infer<typeof SkillGroupSchema>;
export type Experience = z.infer<typeof ExperienceSchema>;
export type Project = z.infer<typeof ProjectSchema>;
export type Bullet = z.infer<typeof BulletSchema>;
export type Fact = z.infer<typeof FactSchema>;
export type Lens = z.infer<typeof LensSchema>;
export type Link = z.infer<typeof LinkSchema>;
