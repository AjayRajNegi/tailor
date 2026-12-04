import { type Profile } from "../schemas/profile.js";
import {
  type EditProposal,
  type ProjectEdit,
} from "../schemas/edits.js";
import { type ApprovedEdits } from "../schemas/run.js";
import { type Result } from "../render/inspect.js";

export type DiffSkill = {
  readonly group: string;
  readonly term: string;
};

export type DiffProjectEdit = {
  readonly projectId: string;
  readonly projectName: string;
  readonly removeBulletId: string;
  readonly removedBulletText: string;
  readonly addedBulletText: string;
  readonly sourceFactIds: readonly string[];
  readonly sourceFacts: readonly { readonly id: string; readonly text: string }[];
};

export type ApprovalDiff = {
  readonly lens: "fullstack" | "ai";
  readonly lensReason: string;
  readonly headline: string;
  readonly summary: string;
  readonly skillsToAdd: readonly DiffSkill[];
  readonly projectEdits: readonly DiffProjectEdit[];
};

export type DiffError =
  | { readonly tag: "UnknownLens"; readonly lens: string }
  | { readonly tag: "UnknownProject"; readonly projectId: string }
  | { readonly tag: "UnknownBullet"; readonly projectId: string; readonly bulletId: string }
  | { readonly tag: "UnknownFact"; readonly projectId: string; readonly factId: string };

export type ApprovalSelection = {
  readonly skillKeys: readonly string[];
  readonly projectKeys: readonly string[];
};

export type ApprovalIo = {
  readonly write: (text: string) => void;
  readonly ask: (question: string) => Promise<string>;
};

export type ApprovalOutcome =
  | { readonly tag: "Approved"; readonly edits: ApprovedEdits }
  | { readonly tag: "Aborted" };

export type ApproveArgs = {
  readonly profile: Profile;
  readonly proposal: EditProposal;
  readonly io: ApprovalIo;
  readonly color?: boolean;
};

type Colorizer = (text: string) => string;

type Palette = {
  readonly bold: Colorizer;
  readonly red: Colorizer;
  readonly green: Colorizer;
  readonly dim: Colorizer;
};

const identity: Colorizer = (text) => text;

const ansi = (code: string): Colorizer => (text) =>
  `\u001b[${code}m${text}\u001b[0m`;

const makePalette = (color: boolean): Palette =>
  color
    ? {
        bold: ansi("1"),
        red: ansi("31"),
        green: ansi("32"),
        dim: ansi("2"),
      }
    : {
        bold: identity,
        red: identity,
        green: identity,
        dim: identity,
      };

const SKILL_KEY_SEPARATOR = "\u0000";

export const skillKey = (skill: { readonly group: string; readonly term: string }): string =>
  `${skill.group.toLowerCase()}${SKILL_KEY_SEPARATOR}${skill.term.toLowerCase()}`;

export const projectEditKey = (edit: {
  readonly projectId: string;
  readonly removeBulletId: string;
}): string => `${edit.projectId}${SKILL_KEY_SEPARATOR}${edit.removeBulletId}`;

const buildProjectDiff = (
  profile: Profile,
  edit: ProjectEdit,
): Result<DiffProjectEdit, DiffError> => {
  const project = profile.projects.find((candidate) => candidate.id === edit.projectId);
  if (!project) {
    return { ok: false, error: { tag: "UnknownProject", projectId: edit.projectId } };
  }

  const removed = project.bullets.find((bullet) => bullet.id === edit.removeBulletId);
  if (!removed) {
    return {
      ok: false,
      error: {
        tag: "UnknownBullet",
        projectId: edit.projectId,
        bulletId: edit.removeBulletId,
      },
    };
  }

  const facts = edit.newBullet.sourceFactIds.map((factId) => {
    const fact = project.facts.find((candidate) => candidate.id === factId);
    return fact
      ? { ok: true as const, value: { id: fact.id, text: fact.text } }
      : { ok: false as const, error: { tag: "UnknownFact" as const, projectId: project.id, factId } };
  });

  const missingFact = facts.find((fact) => !fact.ok);
  if (missingFact && !missingFact.ok) {
    return { ok: false, error: missingFact.error };
  }

  return {
    ok: true,
    value: {
      projectId: project.id,
      projectName: project.name,
      removeBulletId: removed.id,
      removedBulletText: removed.text,
      addedBulletText: edit.newBullet.text,
      sourceFactIds: edit.newBullet.sourceFactIds,
      sourceFacts: facts.flatMap((fact) => (fact.ok ? [fact.value] : [])),
    },
  };
};

export const buildApprovalDiff = (
  profile: Profile,
  proposal: EditProposal,
): Result<ApprovalDiff, DiffError> => {
  const lens = profile.lenses.find((candidate) => candidate.id === proposal.lens);
  if (!lens) {
    return { ok: false, error: { tag: "UnknownLens", lens: proposal.lens } };
  }

  const projectDiffs = proposal.projectEdits.map((edit) =>
    buildProjectDiff(profile, edit),
  );

  const firstFailure = projectDiffs.find((result) => !result.ok);
  if (firstFailure && !firstFailure.ok) {
    return { ok: false, error: firstFailure.error };
  }

  return {
    ok: true,
    value: {
      lens: lens.id,
      lensReason: proposal.lensReason,
      headline: lens.headline,
      summary: lens.summary,
      skillsToAdd: proposal.skillsToAdd.map((skill) => ({
        group: skill.group,
        term: skill.term,
      })),
      projectEdits: projectDiffs.flatMap((result) =>
        result.ok ? [result.value] : [],
      ),
    },
  };
};

export const allChangesSelected = (diff: ApprovalDiff): ApprovalSelection => ({
  skillKeys: diff.skillsToAdd.map(skillKey),
  projectKeys: diff.projectEdits.map(projectEditKey),
});

const toggleKey = (keys: readonly string[], key: string): readonly string[] =>
  keys.includes(key) ? keys.filter((candidate) => candidate !== key) : [...keys, key];

const toggleSelection = (
  selection: ApprovalSelection,
  target:
    | { readonly tag: "Skill"; readonly key: string }
    | { readonly tag: "Project"; readonly key: string },
): ApprovalSelection =>
  target.tag === "Skill"
    ? {
        ...selection,
        skillKeys: toggleKey(selection.skillKeys, target.key),
      }
    : {
        ...selection,
        projectKeys: toggleKey(selection.projectKeys, target.key),
      };

export const renderApprovalDiff = (
  diff: ApprovalDiff,
  write: (text: string) => void,
  color: boolean = false,
): void => {
  const palette = makePalette(color);

  const skillLines =
    diff.skillsToAdd.length === 0
      ? [palette.dim("  (none)")]
      : diff.skillsToAdd.map(
          (skill) => `  ${palette.green("+")} [${skill.group}] ${skill.term}`,
        );

  const projectLines =
    diff.projectEdits.length === 0
      ? [palette.dim("  (none)")]
      : diff.projectEdits.flatMap((edit) => [
          `  ${palette.bold(edit.projectName)}`,
          `    ${palette.red("-")} ${edit.removedBulletText}`,
          `    ${palette.green("+")} ${edit.addedBulletText}`,
          ...edit.sourceFacts.map(
            (fact) =>
              `      ${palette.dim(`source ${fact.id}: ${fact.text}`)}`,
          ),
        ]);

  const lines = [
    `${palette.bold("Lens:")} ${diff.lens} - ${diff.lensReason}`,
    `${palette.bold("Headline:")} ${diff.headline}`,
    `${palette.bold("Summary:")} ${diff.summary}`,
    "",
    palette.bold("Skills to add:"),
    ...skillLines,
    "",
    palette.bold("Project changes:"),
    ...projectLines,
  ];

  write(`${lines.join("\n")}\n`);
};

type ToggleItem =
  | { readonly tag: "Skill"; readonly key: string; readonly label: string }
  | { readonly tag: "Project"; readonly key: string; readonly label: string };

const toggleItems = (diff: ApprovalDiff): readonly ToggleItem[] => [
  ...diff.skillsToAdd.map(
    (skill): ToggleItem => ({
      tag: "Skill",
      key: skillKey(skill),
      label: `Skill [${skill.group}] ${skill.term}`,
    }),
  ),
  ...diff.projectEdits.map(
    (edit): ToggleItem => ({
      tag: "Project",
      key: projectEditKey(edit),
      label: `${edit.projectName}: replace "${edit.removedBulletText}" with "${edit.addedBulletText}"`,
    }),
  ),
];

const renderSelection = (
  diff: ApprovalDiff,
  selection: ApprovalSelection,
  write: (text: string) => void,
  color: boolean,
): void => {
  const palette = makePalette(color);
  const items = toggleItems(diff);

  const lines = [
    palette.bold("Current selection:"),
    ...items.map((item, index) => {
      const selected =
        item.tag === "Skill"
          ? selection.skillKeys.includes(item.key)
          : selection.projectKeys.includes(item.key);
      const box = selected ? palette.green("[x]") : "[ ]";
      return `  ${box} ${index + 1}. ${item.label}`;
    }),
  ];

  write(`${lines.join("\n")}\n`);
};

const parseToggleNumbers = (input: string): readonly number[] =>
  input
    .split(",")
    .map((part) => Number.parseInt(part.trim(), 10))
    .filter((value) => Number.isInteger(value));

export const buildApprovedEdits = (
  proposal: EditProposal,
  selection: ApprovalSelection,
): ApprovedEdits => {
  const approvedSkills = proposal.skillsToAdd.filter((skill) =>
    selection.skillKeys.includes(skillKey(skill)),
  );
  const rejectedSkills = proposal.skillsToAdd.filter(
    (skill) => !selection.skillKeys.includes(skillKey(skill)),
  );

  return {
    lens: proposal.lens,
    lensReason: proposal.lensReason,
    skillsToAdd: approvedSkills.map((skill) => ({
      group: skill.group,
      term: skill.term,
    })),
    projectEdits: proposal.projectEdits.map((edit) => ({
      projectId: edit.projectId,
      removeBulletId: edit.removeBulletId,
      newBullet: edit.newBullet,
      approved: selection.projectKeys.includes(projectEditKey(edit)),
    })),
    projectOrder: proposal.projectOrder,
    skillGroupOrder: proposal.skillGroupOrder,
    rejectedSkillTerms: rejectedSkills.map((skill) => skill.term),
  };
};

export const approveChanges = async (
  args: ApproveArgs,
): Promise<Result<ApprovalOutcome, DiffError>> => {
  const diffResult = buildApprovalDiff(args.profile, args.proposal);
  if (!diffResult.ok) return diffResult;

  const diff = diffResult.value;
  const color = args.color ?? false;
  renderApprovalDiff(diff, args.io.write, color);

  const items = toggleItems(diff);
  const initialSelection = allChangesSelected(diff);

  const decide = async (
    selection: ApprovalSelection,
  ): Promise<Result<ApprovalOutcome, DiffError>> => {
    const answer = (
      await args.io.ask(
        "Approve all [a], toggle individual changes [t], approve current selection [c], or abort [q]: ",
      )
    )
      .trim()
      .toLowerCase();

    switch (answer) {
      case "a":
        args.io.write("All changes approved.\n");
        return {
          ok: true,
          value: {
            tag: "Approved",
            edits: buildApprovedEdits(args.proposal, initialSelection),
          },
        };
      case "c":
        args.io.write("Selected changes approved.\n");
        return {
          ok: true,
          value: {
            tag: "Approved",
            edits: buildApprovedEdits(args.proposal, selection),
          },
        };
      case "q":
      case "abort":
        args.io.write("Aborted. No complete run was saved.\n");
        return { ok: true, value: { tag: "Aborted" } };
      case "t": {
        if (items.length === 0) {
          args.io.write("There are no changes to toggle.\n");
          return decide(selection);
        }

        renderSelection(diff, selection, args.io.write, color);
        const raw = (
          await args.io.ask(
            "Enter change numbers to toggle, separated by commas (press Enter when done): ",
          )
        ).trim();

        if (raw.length === 0) {
          return decide(selection);
        }

        const numbers = parseToggleNumbers(raw);
        const validNumbers = numbers.filter(
          (number) => number >= 1 && number <= items.length,
        );

        if (validNumbers.length === 0) {
          args.io.write(`No valid change numbers in "${raw}".\n`);
          return decide(selection);
        }

        const nextSelection = validNumbers.reduce((current, number) => {
          const item = items[number - 1];
          return item === undefined
            ? current
            : toggleSelection(current, { tag: item.tag, key: item.key });
        }, selection);

        return decide(nextSelection);
      }
      default:
        args.io.write("Please enter a, t, c, or q.\n");
        return decide(selection);
    }
  };

  return decide(initialSelection);
};

export const formatDiffError = (error: DiffError): string => {
  switch (error.tag) {
    case "UnknownLens":
      return `The proposal chose lens "${error.lens}", which is not in the profile.`;
    case "UnknownProject":
      return `The proposal refers to unknown project "${error.projectId}".`;
    case "UnknownBullet":
      return `The proposal refers to unknown bullet "${error.bulletId}" in project "${error.projectId}".`;
    case "UnknownFact":
      return `The proposal refers to unknown fact "${error.factId}" in project "${error.projectId}".`;
  }
};

export type ReviewOutcome =
  | { readonly tag: "Approved" }
  | { readonly tag: "Aborted" };

export type ReviewArgs = {
  readonly io: ApprovalIo;
  readonly render: () => void;
  readonly question?: string;
};

export const reviewDiff = async (args: ReviewArgs): Promise<ReviewOutcome> => {
  args.render();
  const question =
    args.question ?? "Approve this output [a] or abort [q]: ";

  const decide = async (): Promise<ReviewOutcome> => {
    const answer = (await args.io.ask(question)).trim().toLowerCase();

    switch (answer) {
      case "a":
      case "approve":
      case "y":
      case "yes":
        args.io.write("Approved.\n");
        return { tag: "Approved" };
      case "q":
      case "abort":
        args.io.write("Aborted. No output was written.\n");
        return { tag: "Aborted" };
      default:
        args.io.write("Please enter a or q.\n");
        return decide();
    }
  };

  return decide();
};
