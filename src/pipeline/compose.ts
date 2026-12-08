import { type Profile, type Project, type SkillGroup, type Lens } from "../schemas/profile.js";
import { type SkillToAdd } from "../schemas/edits.js";
import { type ApprovedEdits, type RenderData } from "../schemas/run.js";

const applySkillsToAdd = (
  skills: readonly SkillGroup[],
  skillsToAdd: readonly SkillToAdd[],
): readonly SkillGroup[] => {
  const skillsMap = new Map(skills.map((sg) => [sg.group, sg]));
  
  const updatedMap = skillsToAdd.reduce((map, skillToAdd) => {
    const existingGroup = map.get(skillToAdd.group);
    if (existingGroup) {
      const alreadyExists = existingGroup.items.some(
        (s) => s.name.toLowerCase() === skillToAdd.term.toLowerCase()
      );
      if (!alreadyExists) {
        return new Map(map).set(skillToAdd.group, {
          ...existingGroup,
          items: [...existingGroup.items, { name: skillToAdd.term, aliases: [] }],
        });
      }
      return map;
    } else {
      return new Map(map).set(skillToAdd.group, {
        group: skillToAdd.group,
        items: [{ name: skillToAdd.term, aliases: [] }],
      });
    }
  }, skillsMap);
  
  return Array.from(updatedMap.values());
};

const applyProjectEdits = (
  projects: readonly Project[],
  projectEdits: readonly { 
    readonly projectId: string; 
    readonly removeBulletId: string; 
    readonly newBullet: { readonly text: string; readonly sourceFactIds: readonly string[] };
    readonly approved: boolean;
  }[],
): Project[] => {
  const projectsMap = new Map(projects.map((p) => [p.id, p]));
  
  const updatedMap = projectEdits.reduce((map, edit) => {
    if (!edit.approved) return map;
    
    const project = map.get(edit.projectId);
    if (!project) return map;
    
    const bulletIndex = project.bullets.findIndex((b) => b.id === edit.removeBulletId);
    if (bulletIndex === -1) return map;
    
    const newBullets = project.bullets.map((b, i) => 
      i === bulletIndex 
        ? { id: edit.removeBulletId, text: edit.newBullet.text }
        : b
    );
    
    return new Map(map).set(edit.projectId, {
      ...project,
      bullets: newBullets,
    });
  }, projectsMap);
  
  return Array.from(updatedMap.values());
};

const reorderProjects = (
  projects: readonly Project[],
  projectOrder: readonly string[],
): Project[] => {
  if (projectOrder.length === 0) return [...projects] as Project[];
  
  const orderMap = new Map(projectOrder.map((id, index) => [id, index]));
  return [...projects].sort((a, b) => {
    const aIndex = orderMap.get(a.id) ?? Number.MAX_SAFE_INTEGER;
    const bIndex = orderMap.get(b.id) ?? Number.MAX_SAFE_INTEGER;
    return aIndex - bIndex;
  }) as Project[];
};

const reorderSkillGroups = (
  skills: readonly SkillGroup[],
  skillGroupOrder: readonly string[],
): readonly SkillGroup[] => {
  if (skillGroupOrder.length === 0) return skills;
  
  const orderMap = new Map(skillGroupOrder.map((g, index) => [g, index]));
  return [...skills].sort((a, b) => {
    const aIndex = orderMap.get(a.group) ?? Number.MAX_SAFE_INTEGER;
    const bIndex = orderMap.get(b.group) ?? Number.MAX_SAFE_INTEGER;
    return aIndex - bIndex;
  });
};

const getLens = (profile: Profile, lensId: "fullstack" | "ai"): Lens => {
  const lens = profile.lenses.find((l) => l.id === lensId);
  if (!lens) throw new Error(`Lens ${lensId} not found in profile`);
  return lens;
};

export const compose = (
  profile: Profile,
  approvedEdits: ApprovedEdits,
  isInternship: boolean,
): RenderData => {
  const lens = getLens(profile, approvedEdits.lens);
  
  const updatedSkills = applySkillsToAdd(profile.skills, approvedEdits.skillsToAdd);
  const reorderedSkills = reorderSkillGroups(updatedSkills, approvedEdits.skillGroupOrder);
  
  const updatedProjects = applyProjectEdits(profile.projects, approvedEdits.projectEdits);
  const reorderedProjects = reorderProjects(updatedProjects, approvedEdits.projectOrder);
  
  const headline = lens.headline;
  const summary = lens.summary;
  const sectionOrder = lens.sectionOrder;
  
  return {
    basics: profile.basics,
    headline,
    summary,
    education: profile.education,
    skills: reorderedSkills as RenderData["skills"],
    projects: reorderedProjects as RenderData["projects"],
    experience: profile.experience,
    isInternship,
    sectionOrder,
  };
};
