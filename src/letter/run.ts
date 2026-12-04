import { loadConfig, formatConfigError } from "../config.js";
import { callWithChain, createProviders } from "../llm/chain.js";
import { type AllModelsFailedError, type CallModel } from "../llm/types.js";
import { reviewDiff } from "../pipeline/approve.js";
import { compose } from "../pipeline/compose.js";
import { loadPrompt } from "../pipeline/prompts.js";
import {
  formatAllModelsFailed,
  formatCopyError,
  formatInspectError,
  formatPrivacyNotice,
  formatPromptError,
  formatRunFolderError,
  type RunIo,
} from "../pipeline/run.js";
import { buildFactIndex } from "../profile/facts.js";
import {
  formatValidationError as formatProfileValidationError,
  loadProfile,
} from "../profile/load.js";
import {
  copyUploadFile,
  formatRunFolderLoadError,
  loadRunFolder,
  resolveRunFolder,
  writeLetterText,
} from "../records/runFolder.js";
import { getPageCount, type Result } from "../render/inspect.js";
import {
  compileLetterTypst,
  type LetterRenderData,
  type RenderError,
} from "../render/typst.js";
import type { JdAnalysis } from "../schemas/jd.js";
import { LetterSchema, type Letter } from "../schemas/letter.js";
import type { Profile } from "../schemas/profile.js";
import type { ApprovedEdits, Config } from "../schemas/run.js";
import {
  countLetterWords,
  formatLetterValidationError,
  validateLetter,
} from "./validateLetter.js";

export type LetterStage =
  | "config"
  | "run-folder"
  | "profile"
  | "prompts"
  | "write"
  | "validate"
  | "approval"
  | "render"
  | "page-check";

export type LetterPaths = {
  readonly runFolder?: string;
  readonly runsDir: string;
  readonly profilePath: string;
  readonly configPath: string;
  readonly promptsDir: string;
  readonly templatePath: string;
  readonly fontPaths: readonly string[];
};

export type LetterDeps = {
  readonly io: RunIo;
  readonly why?: string;
  readonly callModel?: CallModel;
  readonly env?: Record<string, string | undefined>;
  readonly color?: boolean;
};

export type LetterOutcome =
  | {
      readonly tag: "Completed";
      readonly folderPath: string;
      readonly pdfPath: string;
      readonly textPath: string;
      readonly modelId: string;
      readonly wordCount: number;
    }
  | { readonly tag: "Aborted"; readonly message: string }
  | {
      readonly tag: "Failed";
      readonly stage: LetterStage;
      readonly message: string;
      readonly folderPath?: string;
    };

export type LetterGrounding = {
  readonly skills: readonly string[];
  readonly projects: readonly {
    readonly id: string;
    readonly name: string;
    readonly stack: string;
    readonly bullets: readonly { readonly id: string; readonly text: string }[];
    readonly facts: readonly { readonly id: string; readonly text: string }[];
  }[];
};

export type LetterDiff = {
  readonly salutation: string;
  readonly signature: string;
  readonly wordCount: number;
  readonly why: string | null;
  readonly paragraphs: readonly {
    readonly index: number;
    readonly text: string;
    readonly sourceFacts: readonly { readonly id: string; readonly text: string }[];
  }[];
};

const fail = (
  stage: LetterStage,
  message: string,
  folderPath?: string,
): LetterOutcome => ({
  tag: "Failed",
  stage,
  message,
  ...(folderPath !== undefined ? { folderPath } : {}),
});

export const buildLetterGrounding = (
  profile: Profile,
  approvedEdits: ApprovedEdits,
  isInternship: boolean,
): LetterGrounding => {
  const renderData = compose(profile, approvedEdits, isInternship);
  const factsByProject = new Map(
    profile.projects.map((project) => [project.id, project.facts] as const),
  );

  return {
    skills: renderData.skills.flatMap((group) =>
      group.items.map((skill) => skill.name),
    ),
    projects: renderData.projects.map((project) => ({
      id: project.id,
      name: project.name,
      stack: project.stack,
      bullets: project.bullets.map((bullet) => ({
        id: bullet.id,
        text: bullet.text,
      })),
      facts: factsByProject.get(project.id) ?? [],
    })),
  };
};

export const buildLetterUserMessage = (args: {
  readonly analysis: JdAnalysis;
  readonly jdText: string;
  readonly lens: { readonly id: string; readonly headline: string; readonly summary: string };
  readonly grounding: LetterGrounding;
  readonly why?: string;
}): string =>
  [
    "<letter_input>",
    JSON.stringify(
      {
        jobDescription: args.jdText,
        job: args.analysis,
        lens: args.lens,
        why: args.why ?? null,
        skills: args.grounding.skills,
        projects: args.grounding.projects,
      },
      null,
      2,
    ),
    "</letter_input>",
    "",
    "Return the JSON object described by the system prompt.",
  ].join("\n");

const writeLetterDraft = async (
  callModel: CallModel,
  args: {
    readonly prompt: string;
    readonly user: string;
    readonly timeoutMs: number;
  },
): Promise<Result<{ readonly letter: Letter; readonly modelId: string }, AllModelsFailedError>> => {
  const result = await callModel({
    system: args.prompt,
    user: args.user,
    schema: LetterSchema,
    timeoutMs: args.timeoutMs,
  });

  if (!result.ok) return result;

  return {
    ok: true,
    value: {
      letter: result.value.value,
      modelId: result.value.modelId,
    },
  };
};

const NAME_PATTERN = "([A-Z][a-z]+(?:\\s+[A-Z][a-z]+){0,2})";

const SALUTATION_PATTERNS: readonly RegExp[] = [
  new RegExp(`\\b[Dd]ear\\s+${NAME_PATTERN}\\s*[,:]`),
  new RegExp(
    `\\b(?:[Hh]iring [Mm]anager|[Rr]ecruiter|[Tt]alent [Aa]cquisition)[:,]?\\s+${NAME_PATTERN}\\b`,
  ),
  new RegExp(
    `\\b(?:[Ss]incerely|[Bb]est [Rr]egards|[Rr]egards)[,:]?\\s+${NAME_PATTERN}\\b`,
  ),
];

const SALUTATION_PLACEHOLDERS: ReadonlySet<string> = new Set([
  "hiring team",
  "hiring manager",
  "recruiter",
  "talent acquisition",
  "team",
  "sir",
  "madam",
  "applicant",
  "candidate",
]);

// JdAnalysis has no contact-name field, so read the JD text directly for an
// explicit salutation, a named manager, or a named signatory.
export const deriveSalutation = (jdText: string): string => {
  const names = SALUTATION_PATTERNS.flatMap((pattern) => {
    const match = jdText.match(pattern);
    const name = match?.[1]?.trim();
    return name !== undefined && name.length > 0 ? [name] : [];
  });

  const name = names.find(
    (candidate) => !SALUTATION_PLACEHOLDERS.has(candidate.toLowerCase()),
  );

  return name !== undefined ? `Dear ${name},` : "Dear Hiring Team,";
};

export const buildLetterDiff = (
  letter: Letter,
  profile: Profile,
  salutation: string,
  why: string | undefined,
): LetterDiff => {
  const factIndex = buildFactIndex(profile);

  return {
    salutation,
    signature: profile.basics.name,
    wordCount: countLetterWords(letter),
    why: why ?? null,
    paragraphs: letter.paragraphs.map((paragraph, index) => ({
      index,
      text: paragraph.text,
      sourceFacts: paragraph.sourceFactIds.flatMap((factId) => {
        const fact = factIndex.factMap.get(factId);
        return fact !== undefined ? [{ id: factId, text: fact.text }] : [];
      }),
    })),
  };
};

export const renderLetterDiff = (
  diff: LetterDiff,
  write: (text: string) => void,
): void => {
  const lines: readonly string[] = [
    `Cover letter: ${diff.wordCount} words`,
    `Salutation: ${diff.salutation}`,
    `Signature: ${diff.signature}`,
    ...(diff.why !== null ? ["", `Why supplied: ${diff.why}`] : []),
    "",
    ...diff.paragraphs.flatMap((paragraph) => [
      `Paragraph ${paragraph.index + 1}:`,
      `  ${paragraph.text}`,
      ...paragraph.sourceFacts.map(
        (fact) => `    source ${fact.id}: ${fact.text}`,
      ),
      "",
    ]),
  ];

  write(`${lines.join("\n")}\n`);
};

export const buildLetterRenderData = (
  profile: Profile,
  salutation: string,
  letter: Letter,
): LetterRenderData => ({
  name: profile.basics.name,
  contactLine: [
    profile.basics.email,
    profile.basics.phone,
    profile.basics.location,
  ].join(" | "),
  salutation,
  paragraphs: letter.paragraphs.map((paragraph) => paragraph.text),
  signature: profile.basics.name,
});

export const buildLetterText = (data: LetterRenderData): string =>
  [
    data.name,
    data.contactLine,
    "",
    data.salutation,
    "",
    ...data.paragraphs.flatMap((paragraph) => [paragraph, ""]),
    "Sincerely,",
    data.signature,
    "",
  ].join("\n");

const formatRenderError = (error: RenderError): string => {
  switch (error.tag) {
    case "TypstNotFound":
      return `Typst is not installed. ${error.hint}`;
    case "CompileFailed":
      return `Typst could not render the letter (exit ${error.exitCode}): ${
        error.stderr.length > 0 ? error.stderr : error.stdout
      }`;
    case "WriteFailed":
      return `Could not write ${error.path}: ${error.error}`;
  }
};

const makeLetterCallModel = (
  config: Config,
  env: Record<string, string | undefined>,
): CallModel => {
  const providers = createProviders(config.models, env);
  return (args) => callWithChain(providers, args);
};

export const runLetterPipeline = async (
  paths: LetterPaths,
  deps: LetterDeps,
): Promise<LetterOutcome> => {
  const io = deps.io;

  const configResult = loadConfig(paths.configPath);
  if (!configResult.ok) {
    return fail("config", formatConfigError(configResult.error));
  }
  const config = configResult.value;

  const folderResult = resolveRunFolder(paths.runsDir, paths.runFolder);
  if (!folderResult.ok) {
    return fail("run-folder", formatRunFolderLoadError(folderResult.error));
  }

  const loadedRun = loadRunFolder(folderResult.value);
  if (!loadedRun.ok) {
    return fail(
      "run-folder",
      formatRunFolderLoadError(loadedRun.error),
      folderResult.value,
    );
  }
  const run = loadedRun.value;

  const profileResult = loadProfile(paths.profilePath);
  if (!profileResult.ok) {
    return fail(
      "profile",
      profileResult.error.tag === "ValidationError"
        ? formatProfileValidationError(profileResult.error.issues)
        : profileResult.error.tag === "FileNotFound"
          ? `Profile file not found: ${profileResult.error.path}`
          : `Profile parse error: ${profileResult.error.message}`,
      run.folderPath,
    );
  }
  const profile = profileResult.value;

  const promptResult = loadPrompt(paths.promptsDir, "write-letter");
  if (!promptResult.ok) {
    return fail("prompts", formatPromptError(promptResult.error), run.folderPath);
  }

  const lens = profile.lenses.find(
    (candidate) => candidate.id === run.approvedEdits.lens,
  );
  if (lens === undefined) {
    return fail(
      "run-folder",
      `The run uses lens "${run.approvedEdits.lens}", which is not in the profile.`,
      run.folderPath,
    );
  }

  const why = deps.why?.trim();
  const whyText = why !== undefined && why.length > 0 ? why : undefined;

  const timeouts = config.models.map((model) => model.timeoutMs);
  const timeoutMs = Math.max(...timeouts, 1);

  io.write(`${formatPrivacyNotice(config.models)}\n\n`);
  io.write(`Run: ${run.folderName}\n`);
  io.write(
    `Role: ${run.jdAnalysis.roleTitle}${run.jdAnalysis.company !== null ? ` at ${run.jdAnalysis.company}` : ""}\n`,
  );

  const env = deps.env ?? process.env;
  const callModel = deps.callModel ?? makeLetterCallModel(config, env);

  const grounding = buildLetterGrounding(
    profile,
    run.approvedEdits,
    run.jdAnalysis.isInternship,
  );
  const user = buildLetterUserMessage({
    analysis: run.jdAnalysis,
    jdText: run.jdText,
    lens: {
      id: lens.id,
      headline: lens.headline,
      summary: lens.summary,
    },
    grounding,
    why: whyText,
  });

  io.write("Writing the cover letter...\n");
  const firstDraft = await writeLetterDraft(callModel, {
    prompt: promptResult.value,
    user,
    timeoutMs,
  });

  if (!firstDraft.ok) {
    return fail(
      "write",
      formatAllModelsFailed(firstDraft.error),
      run.folderPath,
    );
  }

  const firstValidation = validateLetter(
    firstDraft.value.letter,
    profile,
    run.jdAnalysis,
    config.banned,
  );

  const retryDraft = firstValidation.ok
    ? undefined
    : await writeLetterDraft(callModel, {
        prompt: promptResult.value,
        user: [
          user,
          "",
          "<validation_feedback>",
          formatLetterValidationError(firstValidation.error),
          "Return the complete corrected JSON object. Keep the parts that were already valid.",
          "</validation_feedback>",
        ].join("\n"),
        timeoutMs,
      });

  if (retryDraft !== undefined && !retryDraft.ok) {
    io.writeError(
      "The first draft failed validation and the retry could not be generated. Using the first validation error.\n",
    );
  }

  const chosen =
    retryDraft !== undefined && retryDraft.ok
      ? { letter: retryDraft.value.letter, modelId: retryDraft.value.modelId }
      : { letter: firstDraft.value.letter, modelId: firstDraft.value.modelId };

  const finalValidation =
    retryDraft !== undefined && retryDraft.ok
      ? validateLetter(chosen.letter, profile, run.jdAnalysis, config.banned)
      : firstValidation;

  if (!finalValidation.ok) {
    return fail(
      "validate",
      formatLetterValidationError(finalValidation.error),
      run.folderPath,
    );
  }

  const salutation = deriveSalutation(run.jdText);
  const diff = buildLetterDiff(
    chosen.letter,
    profile,
    salutation,
    whyText,
  );

  const decision = await reviewDiff({
    io,
    render: () => renderLetterDiff(diff, io.write),
    question: "Approve this cover letter [a] or abort [q]: ",
  });

  if (decision.tag === "Aborted") {
    return {
      tag: "Aborted",
      message: "Aborted at letter approval. No letter files were written.",
    };
  }

  const templateCopy = copyUploadFile(
    paths.templatePath,
    run.folderPath,
    "letter.typ",
  );
  if (!templateCopy.ok) {
    return fail(
      "render",
      formatCopyError(templateCopy.error),
      run.folderPath,
    );
  }

  const renderData = buildLetterRenderData(profile, salutation, chosen.letter);
  const compiled = compileLetterTypst(
    templateCopy.value,
    renderData,
    run.folderPath,
    paths.fontPaths,
    timeoutMs,
  );

  if (!compiled.ok) {
    return fail("render", formatRenderError(compiled.error), run.folderPath);
  }

  const pageCount = getPageCount(compiled.value);
  if (!pageCount.ok) {
    return fail(
      "page-check",
      formatInspectError(pageCount.error),
      run.folderPath,
    );
  }

  if (pageCount.value !== 1) {
    return fail(
      "page-check",
      `The letter rendered to ${pageCount.value} pages; expected 1.`,
      run.folderPath,
    );
  }

  const textWrite = writeLetterText(
    run.folderPath,
    buildLetterText(renderData),
  );
  if (!textWrite.ok) {
    return fail(
      "render",
      formatRunFolderError(textWrite.error),
      run.folderPath,
    );
  }

  const wordCount = countLetterWords(chosen.letter);

  io.write(
    [
      "",
      "Cover letter complete.",
      `  Folder: ${run.folderPath}`,
      `  PDF: ${compiled.value}`,
      `  Text copy: ${run.folderPath}/letter.txt`,
      `  Model: ${chosen.modelId}`,
      `  Words: ${wordCount}`,
    ].join("\n") + "\n",
  );

  return {
    tag: "Completed",
    folderPath: run.folderPath,
    pdfPath: compiled.value,
    textPath: `${run.folderPath}/letter.txt`,
    modelId: chosen.modelId,
    wordCount,
  };
};
