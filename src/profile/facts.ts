import { type Profile, type Project, type Fact, type Bullet } from "../schemas/profile.js";

export type FactIndex = {
  readonly factMap: ReadonlyMap<string, { readonly text: string; readonly projectId: string }>;
  readonly bulletMap: ReadonlyMap<string, { readonly text: string; readonly projectId: string }>;
  readonly projectMap: ReadonlyMap<string, Project>;
};

export const buildFactIndex = (profile: Profile): FactIndex => {
  const factEntries = profile.projects.flatMap((project) =>
    project.facts.map((fact) => [fact.id, { text: fact.text, projectId: project.id }] as const)
  );
  const bulletEntries = profile.projects.flatMap((project) =>
    project.bullets.map((bullet) => [bullet.id, { text: bullet.text, projectId: project.id }] as const)
  );
  const projectEntries = profile.projects.map((project) => [project.id, project] as const);

  return {
    factMap: new Map(factEntries),
    bulletMap: new Map(bulletEntries),
    projectMap: new Map(projectEntries),
  };
};

export const getFact = (index: FactIndex, factId: string): { text: string; projectId: string } | undefined =>
  index.factMap.get(factId);

export const getBullet = (index: FactIndex, bulletId: string): { text: string; projectId: string } | undefined =>
  index.bulletMap.get(bulletId);

export const getProject = (index: FactIndex, projectId: string): Project | undefined =>
  index.projectMap.get(projectId);

export const getAllFactsForProject = (index: FactIndex, projectId: string): readonly Fact[] => {
  const project = index.projectMap.get(projectId);
  return project?.facts ?? [];
};

export const getAllBulletsForProject = (index: FactIndex, projectId: string): readonly Bullet[] => {
  const project = index.projectMap.get(projectId);
  return project?.bullets ?? [];
};

export const getFactTexts = (index: FactIndex, factIds: readonly string[]): readonly string[] =>
  factIds.map((id) => index.factMap.get(id)?.text).filter((t): t is string => t !== undefined);

export const getBulletTexts = (index: FactIndex, bulletIds: readonly string[]): readonly string[] =>
  bulletIds.map((id) => index.bulletMap.get(id)?.text).filter((t): t is string => t !== undefined);
