import {
  type AllModelsFailedError,
  type CallModel,
  type Result,
} from "../llm/types.js";
import { type Profile, type Lens } from "../schemas/profile.js";
import { type JdAnalysis } from "../schemas/jd.js";
import { type BannedConfig } from "../schemas/run.js";
import {
  EditProposalSchema,
  type EditProposal,
  type ProjectEdit,
  type SkillToAdd,
} from "../schemas/edits.js";
import { buildFactIndex } from "../profile/facts.js";
import {
  validateBulletLength,
  validateNumericTokens,
  validateProjectEdits,
  validateProjectOrder,
  validateSkillGroupOrder,
  validateSkillsToAdd,
  type ValidationError,
  type ValidationResult,
} from "./validateEdits.js";
import { scanForBannedTerms } from "../rules/banned.js";
import { type LensChoice } from "./chooseLens.js";

export type ProposeEditsArgs = {
  readonly prompt: string;
  readonly analysis: JdAnalysis;
  readonly lensChoice: LensChoice;
  readonly profile: Profile;
  readonly banned: BannedConfig;
  readonly timeoutMs: number;
};

export type DroppedItem =
  | { readonly tag: "Skill"; readonly skill: SkillToAdd; readonly reason: ValidationError }
  | { readonly tag: "ProjectEdit"; readonly edit: ProjectEdit; readonly reason: ValidationError };

export type ProposeEditsOutcome = {
  readonly proposal: EditProposal;
  readonly modelId: string;
  readonly dropped: readonly DroppedItem[];
  readonly retryAttempted: boolean;
};

export type ProposeEditsError =
  | { readonly tag: "AllModelsFailed"; readonly error: AllModelsFailedError }
  | { readonly tag: "InvalidLens"; readonly lens: string };

type ItemError<T> = {
  readonly item: T;
  readonly error: ValidationError;
};

type ItemPartition<T> = {
  readonly valid: readonly T[];
  readonly invalid: readonly ItemError<T>[];
};

type ValidationReport = {
  readonly skills: ItemPartition<SkillToAdd>;
  readonly projects: ItemPartition<ProjectEdit>;
  readonly projectOrder: ValidationResult;
  readonly skillGroupOrder: ValidationResult;
  readonly lensReason: ValidationError | undefined;
};

const skillKey = (skill: SkillToAdd): string =>
  `${skill.group.toLowerCase()}\u0000${skill.term.toLowerCase()}`;

const projectEditKey = (edit: ProjectEdit): string => edit.projectId;

const dedupeBy = <T>(
  items: readonly T[],
  key: (item: T) => string,
): readonly T[] =>
  items.filter(
    (item, index) =>
      items.findIndex((other) => key(other) === key(item)) === index,
  );

const partition = <T>(
  items: readonly T[],
  validate: (item: T) => ValidationError | undefined,
): ItemPartition<T> =>
  items.reduce<ItemPartition<T>>(
    (accumulator, item) => {
      const error = validate(item);
      if (!error) {
        return { ...accumulator, valid: [...accumulator.valid, item] };
      }
      return {
        ...accumulator,
        invalid: [...accumulator.invalid, { item, error }],
      };
    },
    { valid: [], invalid: [] },
  );

const bannedTermError = (
  text: string,
  banned: BannedConfig,
): ValidationError | undefined => {
  const scan = scanForBannedTerms(text, banned);
  const term = scan.matches[0]?.term;
  return term === undefined
    ? undefined
    : { tag: "BannedTermInOutput", term, context: text };
};

const firstError = (results: readonly ValidationResult[]): ValidationError | undefined => {
  const failed = results.find((result) => !result.ok);
  return failed && !failed.ok ? failed.error : undefined;
};

export const formatValidationError = (error: ValidationError): string => {
  switch (error.tag) {
    case "InvalidLens":
      return `Lens "${error.lens}" is not defined in the profile.`;
    case "SkillNotInJD":
      return `Skill "${error.skill}" does not appear in the job description.`;
    case "SkillAlreadyInProfile":
      return `Skill "${error.skill}" is already present in profile group "${error.group}".`;
    case "InvalidProjectEdit":
      return `Project edit for "${error.projectId}" is invalid: ${error.reason}.`;
    case "MissingSourceFacts":
      return `Project "${error.projectId}" cites no source facts.`;
    case "InvalidFactId":
      return `Project "${error.projectId}" cites unknown fact "${error.factId}".`;
    case "FabricatedToken":
      return `Project "${error.projectId}" introduces "${error.token}", which is not present in the cited facts or published bullets.`;
    case "BulletTooLong":
      return `Project "${error.projectId}" bullet is ${error.actualLength} characters; the longest published bullet is ${error.maxLength}.`;
    case "InvalidProjectOrder":
      return `projectOrder must list every project exactly once.`;
    case "InvalidSkillGroupOrder":
      return `skillGroupOrder must list every skill group exactly once.`;
    case "BannedTermInOutput":
      return `Generated text contains the banned term "${error.term}".`;
    case "ReferencesFrozenSection":
      return `Proposal references frozen ${error.section} content: ${error.detail}.`;
  }
};

const validateSkillItem = (
  skill: SkillToAdd,
  proposal: EditProposal,
  profile: Profile,
  analysis: JdAnalysis,
  banned: BannedConfig,
): ValidationError | undefined => {
  const result = validateSkillsToAdd(
    { ...proposal, skillsToAdd: [skill] },
    profile,
    analysis,
  );
  if (!result.ok) return result.error;
  return bannedTermError(skill.term, banned);
};

const validateProjectItem = (
  edit: ProjectEdit,
  proposal: EditProposal,
  profile: Profile,
  banned: BannedConfig,
): ValidationError | undefined => {
  const factIndex = buildFactIndex(profile);
  const single: EditProposal = {
    ...proposal,
    skillsToAdd: [],
    projectEdits: [edit],
  };

  const error = firstError([
    validateProjectEdits(single, profile, factIndex),
    validateNumericTokens(single, factIndex),
    validateBulletLength(single, factIndex),
  ]);

  return error ?? bannedTermError(edit.newBullet.text, banned);
};

const buildReport = (
  proposal: EditProposal,
  profile: Profile,
  analysis: JdAnalysis,
  banned: BannedConfig,
): ValidationReport => ({
  skills: partition(proposal.skillsToAdd, (skill) =>
    validateSkillItem(skill, proposal, profile, analysis, banned),
  ),
  projects: partition(proposal.projectEdits, (edit) =>
    validateProjectItem(edit, proposal, profile, banned),
  ),
  projectOrder: validateProjectOrder(proposal, profile),
  skillGroupOrder: validateSkillGroupOrder(proposal, profile),
  lensReason: bannedTermError(proposal.lensReason, banned),
});

const reportHasErrors = (report: ValidationReport): boolean =>
  report.skills.invalid.length > 0 ||
  report.projects.invalid.length > 0 ||
  !report.projectOrder.ok ||
  !report.skillGroupOrder.ok ||
  report.lensReason !== undefined;

const formatReport = (report: ValidationReport): string => {
  const lines: readonly string[] = [
    ...report.skills.invalid.map(
      ({ item, error }) =>
        `skillsToAdd item ${JSON.stringify(item)}: ${formatValidationError(error)}`,
    ),
    ...report.projects.invalid.map(
      ({ item, error }) =>
        `projectEdits item for "${item.projectId}": ${formatValidationError(error)}`,
    ),
    ...(!report.projectOrder.ok
      ? [`projectOrder: ${formatValidationError(report.projectOrder.error)}`]
      : []),
    ...(!report.skillGroupOrder.ok
      ? [`skillGroupOrder: ${formatValidationError(report.skillGroupOrder.error)}`]
      : []),
    ...(report.lensReason
      ? [`lensReason: ${formatValidationError(report.lensReason)}`]
      : []),
  ];

  return lines.join("\n");
};

export const buildProposalUserMessage = (
  analysis: JdAnalysis,
  lens: Lens,
  profile: Profile,
): string =>
  [
    "<proposal_input>",
    JSON.stringify(
      {
        job: analysis,
        lens: { id: lens.id, headline: lens.headline },
        skills: profile.skills.map((group) => ({
          group: group.group,
          items: group.items.map((skill) => skill.name),
        })),
        projects: profile.projects.map((project) => ({
          id: project.id,
          name: project.name,
          stack: project.stack,
          bullets: project.bullets,
          facts: project.facts,
        })),
      },
      null,
      2,
    ),
    "</proposal_input>",
    "",
    "Return the JSON object described by the system prompt.",
  ].join("\n");

const normalizeProposal = (
  proposal: EditProposal,
  lensChoice: LensChoice,
  lens: Lens,
): EditProposal => ({
  ...proposal,
  lens: lensChoice.lens,
  lensReason: lensChoice.reason,
  projectOrder:
    proposal.projectOrder.length > 0
      ? proposal.projectOrder
      : lens.projectOrder,
  skillGroupOrder:
    proposal.skillGroupOrder.length > 0
      ? proposal.skillGroupOrder
      : lens.skillGroupOrder,
});

const droppedFromPartitions = <T>(
  partitions: readonly ItemPartition<T>[],
  key: (item: T) => string,
  finalItems: readonly T[],
): readonly ItemError<T>[] => {
  const finalKeys = finalItems.map(key);
  return dedupeBy(
    partitions.flatMap((partition) => partition.invalid),
    (entry) => key(entry.item),
  ).filter((entry) => !finalKeys.includes(key(entry.item)));
};

export const proposeEdits = async (
  callModel: CallModel,
  args: ProposeEditsArgs,
): Promise<Result<ProposeEditsOutcome, ProposeEditsError>> => {
  const lens = args.profile.lenses.find(
    (candidate) => candidate.id === args.lensChoice.lens,
  );
  if (!lens) {
    return { ok: false, error: { tag: "InvalidLens", lens: args.lensChoice.lens } };
  }

  const user = buildProposalUserMessage(args.analysis, lens, args.profile);

  const first = await callModel({
    system: args.prompt,
    user,
    schema: EditProposalSchema,
    timeoutMs: args.timeoutMs,
  });

  if (!first.ok) {
    return { ok: false, error: { tag: "AllModelsFailed", error: first.error } };
  }

  const firstProposal = normalizeProposal(
    first.value.value,
    args.lensChoice,
    lens,
  );
  const firstReport = buildReport(
    firstProposal,
    args.profile,
    args.analysis,
    args.banned,
  );

  if (!reportHasErrors(firstReport)) {
    return {
      ok: true,
      value: {
        proposal: firstProposal,
        modelId: first.value.modelId,
        dropped: [],
        retryAttempted: false,
      },
    };
  }

  const retry = await callModel({
    system: args.prompt,
    user: [
      user,
      "",
      "<validation_feedback>",
      "These parts of your proposal failed validation:",
      formatReport(firstReport),
      "",
      "Return the complete corrected JSON object. Keep the parts that were already valid.",
      "</validation_feedback>",
    ].join("\n"),
    schema: EditProposalSchema,
    timeoutMs: args.timeoutMs,
  });

  const secondProposal = retry.ok
    ? normalizeProposal(retry.value.value, args.lensChoice, lens)
    : undefined;
  const secondReport = secondProposal
    ? buildReport(secondProposal, args.profile, args.analysis, args.banned)
    : undefined;

  const finalSkills = dedupeBy(
    [
      ...(secondReport?.skills.valid ?? []),
      ...firstReport.skills.valid,
    ],
    skillKey,
  );
  const finalProjectEdits = dedupeBy(
    [
      ...(secondReport?.projects.valid ?? []),
      ...firstReport.projects.valid,
    ],
    projectEditKey,
  );

  const finalProjectOrder =
    secondReport?.projectOrder.ok
      ? (secondProposal?.projectOrder ?? lens.projectOrder)
      : firstReport.projectOrder.ok
        ? firstProposal.projectOrder
        : lens.projectOrder;

  const finalSkillGroupOrder =
    secondReport?.skillGroupOrder.ok
      ? (secondProposal?.skillGroupOrder ?? lens.skillGroupOrder)
      : firstReport.skillGroupOrder.ok
        ? firstProposal.skillGroupOrder
        : lens.skillGroupOrder;

  const droppedSkills = droppedFromPartitions(
    secondReport
      ? [firstReport.skills, secondReport.skills]
      : [firstReport.skills],
    skillKey,
    finalSkills,
  );
  const droppedProjects = droppedFromPartitions(
    secondReport
      ? [firstReport.projects, secondReport.projects]
      : [firstReport.projects],
    projectEditKey,
    finalProjectEdits,
  );

  return {
    ok: true,
    value: {
      proposal: {
        lens: args.lensChoice.lens,
        lensReason: args.lensChoice.reason,
        skillsToAdd: [...finalSkills],
        projectEdits: [...finalProjectEdits],
        projectOrder: finalProjectOrder,
        skillGroupOrder: finalSkillGroupOrder,
      },
      modelId: retry.ok ? retry.value.modelId : first.value.modelId,
      dropped: [
        ...droppedSkills.map(
          (entry): DroppedItem => ({
            tag: "Skill",
            skill: entry.item,
            reason: entry.error,
          }),
        ),
        ...droppedProjects.map(
          (entry): DroppedItem => ({
            tag: "ProjectEdit",
            edit: entry.item,
            reason: entry.error,
          }),
        ),
      ],
      retryAttempted: true,
    },
  };
};
