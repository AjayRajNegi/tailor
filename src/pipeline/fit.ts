import { type RenderData } from "../schemas/run.js";
import { compileTypst } from "../render/typst.js";
import { getPageCount } from "../render/inspect.js";
import { type Result } from "../render/inspect.js";

export type FitError =
  | { readonly tag: "RenderFailed"; readonly reason: string }
  | { readonly tag: "PageCountFailed"; readonly reason: string }
  | { readonly tag: "CannotFit"; readonly triedSteps: readonly string[] }
  | { readonly tag: "ShortenFailed"; readonly bulletId: string; readonly reason: string }
  | { readonly tag: "NoMoreSteps" };

export type FitResult =
  | { readonly ok: true; readonly value: { readonly pdfPath: string; readonly renderData: RenderData } }
  | { readonly ok: false; readonly error: FitError };

export type ShortenBulletFn = (
  bullet: { readonly id: string; readonly text: string },
  projectId: string,
  maxLength: number,
) => Promise<Result<string, { readonly tag: "ShortenFailed"; readonly reason: string }>>;

export type FitOptions = {
  readonly templatePath: string;
  readonly outputDir: string;
  readonly fontPaths: readonly string[];
  readonly maxPages: number;
  readonly shortenBullet?: ShortenBulletFn;
  readonly timeoutMs: number;
};

const dropLowestPrioritySkill = (
  renderData: RenderData,
  jdRequiredSkills: readonly string[],
  jdPreferredSkills: readonly string[],
): RenderData => {
  if (renderData.skills.length === 0) return renderData;
  
  const allSkills = renderData.skills.flatMap((sg) => 
    sg.items.map((item) => ({ group: sg.group, name: item.name }))
  );
  
  const addedSkills = allSkills.filter((skill) => {
    const isRequired = jdRequiredSkills.some((s) => s.toLowerCase() === skill.name.toLowerCase());
    const isPreferred = jdPreferredSkills.some((s) => s.toLowerCase() === skill.name.toLowerCase());
    return isRequired || isPreferred;
  });
  
  if (addedSkills.length === 0) return renderData;
  
  const requiredAdded = addedSkills.filter((s) => 
    jdRequiredSkills.some((req) => req.toLowerCase() === s.name.toLowerCase())
  );
  const preferredAdded = addedSkills.filter((s) => 
    jdPreferredSkills.some((pref) => pref.toLowerCase() === s.name.toLowerCase())
  );
  
  const toDrop = preferredAdded.length > 0 ? preferredAdded[0] : requiredAdded[0];
  if (!toDrop) return renderData;
  
  const updatedSkills = renderData.skills.map((sg) => ({
    ...sg,
    items: sg.items.filter((item) => item.name !== toDrop.name),
  })).filter((sg) => sg.items.length > 0);
  
  return { ...renderData, skills: updatedSkills };
};

const tightenSpacing = (renderData: RenderData): RenderData => {
  return renderData;
};

type FitState = {
  readonly renderData: RenderData;
  readonly triedSteps: readonly string[];
};

const stepShortenBullets = async (
  state: FitState,
  options: FitOptions,
): Promise<Result<FitState, FitError>> => {
  if (!options.shortenBullet) {
    return { ok: false, error: { tag: "ShortenFailed", bulletId: "", reason: "No shorten function provided" } };
  }
  
  const result = await shortenBullets(state.renderData, options.shortenBullet);
  if (!result.ok) {
    return { 
      ok: false, 
      error: { 
        tag: "ShortenFailed" as const, 
        bulletId: "unknown", 
        reason: result.error.reason 
      } 
    };
  }
  
  return {
    ok: true,
    value: {
      renderData: result.value,
      triedSteps: [...state.triedSteps, "shorten_bullets"],
    },
  };
};

const stepDropSkill = (
  state: FitState,
  jdRequiredSkills: readonly string[],
  jdPreferredSkills: readonly string[],
): FitState => ({
  renderData: dropLowestPrioritySkill(state.renderData, jdRequiredSkills, jdPreferredSkills),
  triedSteps: [...state.triedSteps, "drop_skill"],
});

const stepTightenSpacing = (state: FitState): FitState => ({
  renderData: tightenSpacing(state.renderData),
  triedSteps: [...state.triedSteps, "tighten_spacing"],
});

export const fit = async (
  initialRenderData: RenderData,
  options: FitOptions,
  jdRequiredSkills: readonly string[] = [],
  jdPreferredSkills: readonly string[] = [],
): Promise<FitResult> => {
  let state: FitState = {
    renderData: initialRenderData,
    triedSteps: [],
  };
  
  const maxPages = options.maxPages ?? 1;
  
  for (let iteration = 0; iteration < 10; iteration++) {
    const compileResult = compileTypst(
      options.templatePath,
      state.renderData,
      options.outputDir,
      options.fontPaths,
      options.timeoutMs,
    );
    
    if (!compileResult.ok) {
      return { 
        ok: false, 
        error: { tag: "RenderFailed", reason: compileResult.error.tag } 
      };
    }
    
    const pageCountResult = getPageCount(compileResult.value);
    if (!pageCountResult.ok) {
      return { 
        ok: false, 
        error: { tag: "PageCountFailed", reason: pageCountResult.error.tag } 
      };
    }
    
    const pageCount = pageCountResult.value;
    if (pageCount <= maxPages) {
      return { ok: true, value: { pdfPath: compileResult.value, renderData: state.renderData } };
    }
    
    if (options.shortenBullet) {
      const nextState = await stepShortenBullets(state, options);
      if (nextState.ok) {
        state = nextState.value;
        continue;
      }
    }
    
    if (state.renderData.skills.length > 0) {
      state = stepDropSkill(state, jdRequiredSkills, jdPreferredSkills);
      continue;
    }
    
    if (!state.triedSteps.includes("tighten_spacing")) {
      state = stepTightenSpacing(state);
      continue;
    }
    
    return { ok: false, error: { tag: "CannotFit", triedSteps: state.triedSteps } };
  }
  
  return { ok: false, error: { tag: "NoMoreSteps" } };
};

const shortenBullets = async (
  renderData: RenderData,
  shortenBullet: ShortenBulletFn,
): Promise<Result<RenderData, { readonly tag: "ShortenFailed"; readonly reason: string }>> => {
  const updatedProjects = await Promise.all(
    renderData.projects.map(async (project) => {
      const updatedBullets = await Promise.all(
        project.bullets.map(async (bullet) => {
          const maxLength = bullet.text.length;
          const result = await shortenBullet(bullet, project.id, maxLength);
          if (result.ok && result.value.length < bullet.text.length) {
            return { ...bullet, text: result.value };
          }
          return bullet;
        })
      );
      
      const anyUpdated = updatedBullets.some((b, i) => {
        const original = project.bullets[i];
        return original !== undefined && b.text !== original.text;
      });
      if (anyUpdated) {
        return { ...project, bullets: updatedBullets };
      }
      return project;
    })
  );
  
  const anyProjectUpdated = updatedProjects.some((p, i) => p !== renderData.projects[i]);
  if (!anyProjectUpdated) {
    return { ok: false, error: { tag: "ShortenFailed", reason: "No bullets could be shortened" } };
  }
  
  return { ok: true, value: { ...renderData, projects: updatedProjects } };
};
