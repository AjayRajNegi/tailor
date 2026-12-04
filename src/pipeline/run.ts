import {
  type Config,
  type ModelConfig,
  type RunMeta,
} from "../schemas/run.js";
import { loadConfig, formatConfigError } from "../config.js";
import {
  loadProfile,
  formatValidationError as formatProfileValidationError,
} from "../profile/load.js";
import {
  type AllModelsFailedError,
  type CallModel,
} from "../llm/types.js";
import { callWithChain, createProviders } from "../llm/chain.js";
import { analyseJd } from "./analyseJd.js";
import { type ChooseLensError, chooseLens } from "./chooseLens.js";
import { type ProposeEditsError, proposeEdits } from "./proposeEdits.js";
import {
  type PromptError,
  loadPrompt,
} from "./prompts.js";
import {
  approveChanges,
  formatDiffError,
} from "./approve.js";
import { compose } from "./compose.js";
import { type FitError, fit } from "./fit.js";
import { evaluateExperienceGuard } from "./guard.js";
import {
  checkTextLayer,
  formatTextCheckResult,
} from "../render/textCheck.js";
import {
  type InspectError,
  extractText,
} from "../render/inspect.js";
import { scanForBannedTerms } from "../rules/banned.js";
import {
  type RunFolderError,
  copyUploadFile,
  createRunFolder,
  writeRunMeta,
} from "../records/runFolder.js";
import { appendLog } from "../records/log.js";

export type RunStage =
  | "config"
  | "profile"
  | "prompts"
  | "jd-analysis"
  | "guard"
  | "lens"
  | "proposal"
  | "approval"
  | "run-folder"
  | "render"
  | "text-check"
  | "upload"
  | "log";

export type RunIo = {
  readonly write: (text: string) => void;
  readonly writeError: (text: string) => void;
  readonly ask: (question: string) => Promise<string>;
};

export type RunPaths = {
  readonly jdText: string;
  readonly profilePath: string;
  readonly configPath: string;
  readonly promptsDir: string;
  readonly templatePath: string;
  readonly fontPaths: readonly string[];
  readonly runsDir: string;
  readonly logPath: string;
};

export type RunDeps = {
  readonly io: RunIo;
  readonly callModel?: CallModel;
  readonly env?: Record<string, string | undefined>;
  readonly now?: () => number;
  readonly color?: boolean;
};

export type RunOutcome =
  | {
      readonly tag: "Completed";
      readonly folderPath: string;
      readonly uploadPath: string;
      readonly modelId: string;
    }
  | {
      readonly tag: "Aborted";
      readonly message: string;
      readonly folderPath?: string;
    }
  | {
      readonly tag: "Failed";
      readonly stage: RunStage;
      readonly message: string;
      readonly folderPath?: string;
    };

const defaultNow = (): number => Date.now();

const formatDate = (timeMs: number): string =>
  new Date(timeMs).toISOString().split("T")[0] ?? "1970-01-01";

export const formatPrivacyNotice = (
  models: readonly ModelConfig[],
): string =>
  [
    "Privacy notice: this run sends the job description and profile content to the configured model providers:",
    ...models.map((model) => `  - ${model.provider} (${model.id})`),
    "Nothing else leaves this machine.",
  ].join("\n");

export const formatAllModelsFailed = (error: AllModelsFailedError): string =>
  [
    "All configured models failed:",
    ...error.reasons.map((reason) => {
      const detail =
        reason.error.tag === "Unavailable" ||
        reason.error.tag === "InvalidOutput"
          ? ` - ${reason.error.detail}`
          : "";
      return `  - ${reason.modelId}: ${reason.error.tag}${detail}`;
    }),
  ].join("\n");

export const formatPromptError = (error: PromptError): string =>
  error.tag === "PromptNotFound"
    ? `Prompt file not found: ${error.path}`
    : `Could not read prompt file ${error.path}: ${error.message}`;

const formatLensError = (error: ChooseLensError): string => {
  switch (error.tag) {
    case "AllModelsFailed":
      return formatAllModelsFailed(error.error);
    case "InvalidLens":
      return `The model chose lens "${error.lens}", which is not in the profile.`;
    case "BannedReason":
      return `The lens reason contains the banned term "${error.term}" after a retry.`;
  }
};

const formatProposalError = (error: ProposeEditsError): string => {
  switch (error.tag) {
    case "AllModelsFailed":
      return formatAllModelsFailed(error.error);
    case "InvalidLens":
      return `The proposal used lens "${error.lens}", which is not in the profile.`;
  }
};

const formatFitError = (error: FitError): string => {
  switch (error.tag) {
    case "RenderFailed":
      return `Typst could not render the resume: ${error.reason}`;
    case "PageCountFailed":
      return `Could not read the PDF page count: ${error.reason}`;
    case "CannotFit":
      return `The resume cannot fit on one page. Steps tried: ${error.triedSteps.join(", ") || "(none)"}.`;
    case "ShortenFailed":
      return `Could not shorten bullet "${error.bulletId}": ${error.reason}`;
    case "NoMoreSteps":
      return "The resume cannot fit on one page after every allowed adjustment.";
  }
};

export const formatInspectError = (error: InspectError): string =>
  error.tag === "ToolNotFound"
    ? `${error.tool} is not installed. ${error.hint}`
    : `${error.tool} failed with exit code ${error.exitCode}: ${error.stderr}`;

export const formatRunFolderError = (error: RunFolderError): string =>
  error.tag === "CreateFailed"
    ? `Could not create run folder ${error.path}: ${error.reason}`
    : `Could not write ${error.file}: ${error.reason}`;

export const formatCopyError = (error: {
  readonly tag: "CopyFailed";
  readonly reason: string;
}): string => `Could not copy file: ${error.reason}`;

const makeChainCallModel = (
  config: Config,
  env: Record<string, string | undefined>,
): CallModel => {
  const providers = createProviders(config.models, env);
  return (args) => callWithChain(providers, args);
};

const formatSkillsAdded = (terms: readonly string[]): readonly string[] =>
  terms.map((term) => term.trim()).filter((term) => term.length > 0);

export const runPipeline = async (
  paths: RunPaths,
  deps: RunDeps,
): Promise<RunOutcome> => {
  const now = deps.now ?? defaultNow;
  const startedAt = now();
  const date = formatDate(startedAt);
  const io = deps.io;

  const configResult = loadConfig(paths.configPath);
  if (!configResult.ok) {
    return {
      tag: "Failed",
      stage: "config",
      message: formatConfigError(configResult.error),
    };
  }
  const config = configResult.value;

  const profileResult = loadProfile(paths.profilePath);
  if (!profileResult.ok) {
    return {
      tag: "Failed",
      stage: "profile",
      message:
        profileResult.error.tag === "ValidationError"
          ? formatProfileValidationError(profileResult.error.issues)
          : profileResult.error.tag === "FileNotFound"
            ? `Profile file not found: ${profileResult.error.path}`
            : `Profile parse error: ${profileResult.error.message}`,
    };
  }
  const profile = profileResult.value;

  const analysePromptResult = loadPrompt(paths.promptsDir, "analyse-jd");
  if (!analysePromptResult.ok) {
    return {
      tag: "Failed",
      stage: "prompts",
      message: formatPromptError(analysePromptResult.error),
    };
  }

  const lensPromptResult = loadPrompt(paths.promptsDir, "choose-lens");
  if (!lensPromptResult.ok) {
    return {
      tag: "Failed",
      stage: "prompts",
      message: formatPromptError(lensPromptResult.error),
    };
  }

  const editsPromptResult = loadPrompt(paths.promptsDir, "propose-edits");
  if (!editsPromptResult.ok) {
    return {
      tag: "Failed",
      stage: "prompts",
      message: formatPromptError(editsPromptResult.error),
    };
  }

  const timeouts = config.models.map((model) => model.timeoutMs);
  const timeoutMs = Math.max(...timeouts, 1);

  io.write(`${formatPrivacyNotice(config.models)}\n\n`);

  const env = deps.env ?? process.env;
  const callModel = deps.callModel ?? makeChainCallModel(config, env);

  io.write("Analysing the job description...\n");
  const analysisStartedAt = now();
  const analysisResult = await analyseJd(callModel, {
    prompt: analysePromptResult.value,
    jdText: paths.jdText,
    timeoutMs,
  });
  let llmMs = now() - analysisStartedAt;

  if (!analysisResult.ok) {
    return {
      tag: "Failed",
      stage: "jd-analysis",
      message: formatAllModelsFailed(analysisResult.error),
    };
  }

  const rawAnalysis = analysisResult.value.analysis;
  const companyAnswer =
    rawAnalysis.company === null
      ? (
          await io.ask(
            "The company name could not be determined from the job description. Enter the company name: ",
          )
        ).trim()
      : rawAnalysis.company.trim();

  if (companyAnswer.length === 0) {
    return {
      tag: "Failed",
      stage: "jd-analysis",
      message: "A company name is required to name the run folder.",
    };
  }

  const analysis = { ...rawAnalysis, company: companyAnswer };

  io.write(
    `Role: ${analysis.roleTitle} at ${companyAnswer}${analysis.isInternship ? " (internship)" : ""}\n`,
  );

  const guard = evaluateExperienceGuard(
    analysis,
    config.guard.maxRequiredYears,
  );
  if (guard.tag === "Confirm") {
    const answer = (
      await io.ask(`${guard.message} [y/N] `)
    )
      .trim()
      .toLowerCase();

    if (answer !== "y" && answer !== "yes") {
      return {
        tag: "Aborted",
        message: "Aborted at the experience guard.",
      };
    }
  }

  io.write("Choosing the best lens...\n");
  const lensStartedAt = now();
  const lensResult = await chooseLens(callModel, {
    prompt: lensPromptResult.value,
    analysis,
    profile,
    banned: config.banned,
    timeoutMs,
  });
  llmMs += now() - lensStartedAt;

  if (!lensResult.ok) {
    return {
      tag: "Failed",
      stage: "lens",
      message: formatLensError(lensResult.error),
    };
  }

  io.write(
    `Lens: ${lensResult.value.choice.lens} - ${lensResult.value.choice.reason}\n`,
  );

  io.write("Proposing tailored edits...\n");
  const proposalStartedAt = now();
  const proposalResult = await proposeEdits(callModel, {
    prompt: editsPromptResult.value,
    analysis,
    lensChoice: lensResult.value.choice,
    profile,
    banned: config.banned,
    timeoutMs,
  });
  llmMs += now() - proposalStartedAt;

  if (!proposalResult.ok) {
    return {
      tag: "Failed",
      stage: "proposal",
      message: formatProposalError(proposalResult.error),
    };
  }

  const proposal = proposalResult.value.proposal;
  const modelId = proposalResult.value.modelId;

  if (proposalResult.value.dropped.length > 0) {
    io.writeError(
      `${proposalResult.value.dropped.length} proposed change(s) failed validation and were dropped.\n`,
    );
  }

  const approvalResult = await approveChanges({
    profile,
    proposal,
    io,
    color: deps.color,
  });

  if (!approvalResult.ok) {
    return {
      tag: "Failed",
      stage: "approval",
      message: formatDiffError(approvalResult.error),
    };
  }

  const approval = approvalResult.value;

  if (approval.tag === "Aborted") {
    const abortedMeta: RunMeta = {
      date,
      company: companyAnswer,
      role: analysis.roleTitle,
      lens: proposal.lens,
      internship: analysis.isInternship,
      skillsAdded: [],
      model: modelId,
      runFolder: "",
      status: "aborted",
    };

    const abortedFolder = createRunFolder(paths.runsDir, {
      jdText: paths.jdText,
      jdAnalysis: analysis,
      proposal,
      meta: abortedMeta,
      date,
    });

    if (!abortedFolder.ok) {
      return {
        tag: "Aborted",
        message: `Aborted at approval. The partial run folder could not be saved: ${formatRunFolderError(abortedFolder.error)}`,
      };
    }

    return {
      tag: "Aborted",
      message: "Aborted at approval. No complete run was saved and no log row was added.",
      folderPath: abortedFolder.value.folderPath,
    };
  }

  const renderData = compose(
    profile,
    approval.edits,
    analysis.isInternship,
  );

  const skillsAdded = formatSkillsAdded(
    approval.edits.skillsToAdd.map((skill) => skill.term),
  );

  const metaBase = {
    date,
    company: companyAnswer,
    role: analysis.roleTitle,
    lens: approval.edits.lens,
    internship: analysis.isInternship,
    skillsAdded: [...skillsAdded],
    model: modelId,
  };

  const folderResult = createRunFolder(paths.runsDir, {
    jdText: paths.jdText,
    jdAnalysis: analysis,
    proposal,
    approvedEdits: approval.edits,
    renderData,
    meta: { ...metaBase, runFolder: "", status: "failed" },
    date,
  });

  if (!folderResult.ok) {
    return {
      tag: "Failed",
      stage: "run-folder",
      message: formatRunFolderError(folderResult.error),
    };
  }

  const folder = folderResult.value;

  const templateCopy = copyUploadFile(
    paths.templatePath,
    folder.folderPath,
    "resume.typ",
  );

  if (!templateCopy.ok) {
    return {
      tag: "Failed",
      stage: "run-folder",
      message: formatCopyError(templateCopy.error),
      folderPath: folder.folderPath,
    };
  }

  io.write("Rendering the PDF and checking that it fits on one page...\n");
  const renderStartedAt = now();
  const fitResult = await fit(
    renderData,
    {
      templatePath: templateCopy.value,
      outputDir: folder.folderPath,
      fontPaths: paths.fontPaths,
      maxPages: 1,
      timeoutMs,
    },
    analysis.requiredSkills.map((skill) => skill.term),
    analysis.preferredSkills.map((skill) => skill.term),
  );
  const renderMs = now() - renderStartedAt;

  if (!fitResult.ok) {
    const failedMeta: RunMeta = {
      ...metaBase,
      runFolder: folder.folderName,
      status: "failed",
      timings: {
        totalMs: now() - startedAt,
        llmMs,
        renderMs,
      },
    };
    writeRunMeta(folder.folderPath, failedMeta);

    return {
      tag: "Failed",
      stage: "render",
      message: formatFitError(fitResult.error),
      folderPath: folder.folderPath,
    };
  }

  const pdfPath = fitResult.value.pdfPath;

  const extracted = extractText(pdfPath);
  if (!extracted.ok) {
    const details = [formatInspectError(extracted.error)];
    const failedMeta: RunMeta = {
      ...metaBase,
      runFolder: folder.folderName,
      status: "failed",
      textLayerCheck: { passed: false, details },
      timings: {
        totalMs: now() - startedAt,
        llmMs,
        renderMs,
      },
    };
    writeRunMeta(folder.folderPath, failedMeta);

    return {
      tag: "Failed",
      stage: "text-check",
      message: details.join("\n"),
      folderPath: folder.folderPath,
    };
  }

  const textCheck = checkTextLayer(extracted.value);
  const bannedScan = scanForBannedTerms(extracted.value, config.banned);

  const details: readonly string[] = [
    ...(textCheck.ok
      ? textCheck.value.details
      : [formatTextCheckResult(textCheck)]),
    ...bannedScan.matches.map(
      (match) => `Banned term "${match.term}" appears in the final PDF text at index ${match.index}.`,
    ),
  ];

  const textLayerPassed = textCheck.ok && !bannedScan.hasMatches;

  if (!textLayerPassed) {
    const failedMeta: RunMeta = {
      ...metaBase,
      runFolder: folder.folderName,
      status: "failed",
      textLayerCheck: { passed: false, details: [...details] },
      timings: {
        totalMs: now() - startedAt,
        llmMs,
        renderMs,
      },
    };
    writeRunMeta(folder.folderPath, failedMeta);

    io.writeError(
      [
        "The final PDF failed the text-layer check. The run was not logged as complete.",
        ...details.map((detail) => `  - ${detail}`),
      ].join("\n") + "\n",
    );

    return {
      tag: "Failed",
      stage: "text-check",
      message: details.join("\n"),
      folderPath: folder.folderPath,
    };
  }

  const uploadResult = copyUploadFile(
    pdfPath,
    folder.folderPath,
    config.output.uploadFilename,
  );

  if (!uploadResult.ok) {
    const failedMeta: RunMeta = {
      ...metaBase,
      runFolder: folder.folderName,
      status: "failed",
      textLayerCheck: { passed: true, details: [...details] },
      timings: {
        totalMs: now() - startedAt,
        llmMs,
        renderMs,
      },
    };
    writeRunMeta(folder.folderPath, failedMeta);

    return {
      tag: "Failed",
      stage: "upload",
      message: formatCopyError(uploadResult.error),
      folderPath: folder.folderPath,
    };
  }

  const completeMeta: RunMeta = {
    ...metaBase,
    runFolder: folder.folderName,
    status: "complete",
    textLayerCheck: { passed: true, details: [...details] },
    timings: {
      totalMs: now() - startedAt,
      llmMs,
      renderMs,
    },
  };

  const metaWrite = writeRunMeta(folder.folderPath, completeMeta);
  if (!metaWrite.ok) {
    return {
      tag: "Failed",
      stage: "run-folder",
      message: formatRunFolderError(metaWrite.error),
      folderPath: folder.folderPath,
    };
  }

  const logResult = appendLog(paths.logPath, {
    date,
    company: companyAnswer,
    role: analysis.roleTitle,
    lens: approval.edits.lens,
    internship: analysis.isInternship,
    skillsAdded: skillsAdded.join(", "),
    model: modelId,
    runFolder: folder.folderName,
  });

  if (!logResult.ok) {
    const failedMeta: RunMeta = {
      ...completeMeta,
      status: "failed",
    };
    writeRunMeta(folder.folderPath, failedMeta);

    return {
      tag: "Failed",
      stage: "log",
      message: `Could not append applications.csv: ${logResult.error.reason}`,
      folderPath: folder.folderPath,
    };
  }

  io.write(
    [
      "",
      "Resume complete.",
      `  Folder: ${folder.folderPath}`,
      `  Upload copy: ${uploadResult.value}`,
      `  Model: ${modelId}`,
      `  Text-layer check: passed`,
    ].join("\n") + "\n",
  );

  return {
    tag: "Completed",
    folderPath: folder.folderPath,
    uploadPath: uploadResult.value,
    modelId,
  };
};
