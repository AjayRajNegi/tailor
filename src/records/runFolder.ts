import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
import { basename, isAbsolute, join, resolve } from "node:path";
import { JdAnalysisSchema, type JdAnalysis } from "../schemas/jd.js";
import {
  ApprovedEditsSchema,
  type ApprovedEdits,
  type RenderData,
} from "../schemas/run.js";
import { type Result } from "../render/inspect.js";

export type RunFolderError =
  | { readonly tag: "CreateFailed"; readonly path: string; readonly reason: string }
  | { readonly tag: "WriteFailed"; readonly file: string; readonly reason: string };

export type RunFolderLoadError =
  | { readonly tag: "RunsDirectoryNotFound"; readonly path: string }
  | { readonly tag: "NoUsableRuns"; readonly path: string }
  | { readonly tag: "RunFolderNotFound"; readonly path: string }
  | {
      readonly tag: "RunFileMissing";
      readonly folderPath: string;
      readonly file: string;
    }
  | {
      readonly tag: "RunFileInvalid";
      readonly folderPath: string;
      readonly file: string;
      readonly reason: string;
    };

export type LoadedRun = {
  readonly folderPath: string;
  readonly folderName: string;
  readonly jdText: string;
  readonly jdAnalysis: JdAnalysis;
  readonly approvedEdits: ApprovedEdits;
};

export type RunFolderResult =
  | {
      readonly ok: true;
      readonly value: {
        readonly folderPath: string;
        readonly runId: string;
        readonly folderName: string;
      };
    }
  | { readonly ok: false; readonly error: RunFolderError };

export type RunFileResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly error: RunFolderError };

export type RunFolderData = {
  readonly jdText: string;
  readonly jdAnalysis: object;
  readonly proposal?: object;
  readonly approvedEdits?: object;
  readonly renderData?: RenderData;
  readonly meta: object;
  readonly date?: string;
};

const sanitizeForFilename = (text: string): string =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 50);

const generateRunId = (company: string, role: string, date?: string): string => {
  const runDate = date ?? new Date().toISOString().split("T")[0];
  const safeCompany = sanitizeForFilename(company);
  const safeRole = sanitizeForFilename(role);
  return `${runDate}_${safeCompany}_${safeRole}`;
};

const ensureUniqueFolder = (baseDir: string, runId: string): string => {
  let folderPath = join(baseDir, runId);
  let counter = 1;
  
  while (existsSync(folderPath)) {
    folderPath = join(baseDir, `${runId}-${counter}`);
    counter++;
  }
  
  return folderPath;
};

export const createRunFolder = (
  baseDir: string,
  runData: RunFolderData,
): RunFolderResult => {
  const jdAnalysis = runData.jdAnalysis as { company: string; roleTitle: string };
  const runId = generateRunId(jdAnalysis.company, jdAnalysis.roleTitle, runData.date);
  const folderPath = ensureUniqueFolder(baseDir, runId);
  const folderName = basename(folderPath);
  
  try {
    mkdirSync(folderPath, { recursive: true });
  } catch (e) {
    return { ok: false, error: { tag: "CreateFailed", path: folderPath, reason: String(e) } };
  }
  
  const meta = { ...runData.meta, runFolder: folderName };
  const files: readonly { readonly name: string; readonly content: string }[] = [
    { name: "jd.txt", content: runData.jdText },
    { name: "jd-analysis.json", content: JSON.stringify(runData.jdAnalysis, null, 2) },
    ...(runData.proposal !== undefined
      ? [{ name: "proposal.json", content: JSON.stringify(runData.proposal, null, 2) }]
      : []),
    ...(runData.approvedEdits !== undefined
      ? [{ name: "approved.json", content: JSON.stringify(runData.approvedEdits, null, 2) }]
      : []),
    ...(runData.renderData !== undefined
      ? [{ name: "render-data.json", content: JSON.stringify(runData.renderData, null, 2) }]
      : []),
    { name: "meta.json", content: JSON.stringify(meta, null, 2) },
  ];
  
  for (const file of files) {
    const filePath = join(folderPath, file.name);
    try {
      writeFileSync(filePath, file.content);
    } catch (e) {
      return { ok: false, error: { tag: "WriteFailed", file: file.name, reason: String(e) } };
    }
  }
  
  return { ok: true, value: { folderPath, runId, folderName } };
};

export const writeRunMeta = (
  folderPath: string,
  meta: object,
): RunFileResult => {
  try {
    writeFileSync(join(folderPath, "meta.json"), JSON.stringify(meta, null, 2));
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      error: { tag: "WriteFailed", file: "meta.json", reason: String(e) },
    };
  }
};

export const copyUploadFile = (
  pdfPath: string,
  outputDir: string,
  uploadFilename: string,
): Result<string, { readonly tag: "CopyFailed"; readonly reason: string }> => {
  const destPath = join(outputDir, uploadFilename);
  try {
    copyFileSync(pdfPath, destPath);
    return { ok: true, value: destPath };
  } catch (e) {
    return { ok: false, error: { tag: "CopyFailed", reason: String(e) } };
  }
};

const RUN_FILES = ["jd.txt", "jd-analysis.json", "approved.json"] as const;

const hasRunFiles = (folderPath: string): boolean =>
  RUN_FILES.every((file) => existsSync(join(folderPath, file)));

export const listRunFolders = (runsDir: string): readonly string[] => {
  try {
    return readdirSync(runsDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => join(runsDir, entry.name))
      .filter(hasRunFiles)
      .toSorted((a, b) => b.localeCompare(a));
  } catch {
    return [];
  }
};

export const resolveRunFolder = (
  runsDir: string,
  requested?: string,
): Result<string, RunFolderLoadError> => {
  if (requested !== undefined && requested.length > 0) {
    const candidate = isAbsolute(requested)
      ? requested
      : requested.includes("/")
        ? resolve(requested)
        : join(runsDir, requested);

    if (!existsSync(candidate)) {
      return {
        ok: false,
        error: { tag: "RunFolderNotFound", path: candidate },
      };
    }

    return { ok: true, value: candidate };
  }

  if (!existsSync(runsDir)) {
    return {
      ok: false,
      error: { tag: "RunsDirectoryNotFound", path: runsDir },
    };
  }

  const folders = listRunFolders(runsDir);
  const latest = folders[0];

  if (latest === undefined) {
    return { ok: false, error: { tag: "NoUsableRuns", path: runsDir } };
  }

  return { ok: true, value: latest };
};

const readRunFile = (
  folderPath: string,
  file: string,
): Result<string, RunFolderLoadError> => {
  const path = join(folderPath, file);
  try {
    return { ok: true, value: readFileSync(path, "utf8") };
  } catch (e) {
    if (e instanceof Error && "code" in e && e.code === "ENOENT") {
      return {
        ok: false,
        error: { tag: "RunFileMissing", folderPath, file },
      };
    }
    return {
      ok: false,
      error: {
        tag: "RunFileInvalid",
        folderPath,
        file,
        reason: e instanceof Error ? e.message : String(e),
      },
    };
  }
};

const parseRunJson = (
  folderPath: string,
  file: string,
  text: string,
): Result<unknown, RunFolderLoadError> => {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch (e) {
    return {
      ok: false,
      error: {
        tag: "RunFileInvalid",
        folderPath,
        file,
        reason: e instanceof Error ? e.message : String(e),
      },
    };
  }
};

export const loadRunFolder = (
  folderPath: string,
): Result<LoadedRun, RunFolderLoadError> => {
  const jd = readRunFile(folderPath, "jd.txt");
  if (!jd.ok) return jd;

  const analysisText = readRunFile(folderPath, "jd-analysis.json");
  if (!analysisText.ok) return analysisText;

  const analysisJson = parseRunJson(
    folderPath,
    "jd-analysis.json",
    analysisText.value,
  );
  if (!analysisJson.ok) return analysisJson;

  const analysis = JdAnalysisSchema.safeParse(analysisJson.value);
  if (!analysis.success) {
    return {
      ok: false,
      error: {
        tag: "RunFileInvalid",
        folderPath,
        file: "jd-analysis.json",
        reason: analysis.error.issues
          .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
          .join("; "),
      },
    };
  }

  const approvedText = readRunFile(folderPath, "approved.json");
  if (!approvedText.ok) return approvedText;

  const approvedJson = parseRunJson(
    folderPath,
    "approved.json",
    approvedText.value,
  );
  if (!approvedJson.ok) return approvedJson;

  const approved = ApprovedEditsSchema.safeParse(approvedJson.value);
  if (!approved.success) {
    return {
      ok: false,
      error: {
        tag: "RunFileInvalid",
        folderPath,
        file: "approved.json",
        reason: approved.error.issues
          .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
          .join("; "),
      },
    };
  }

  return {
    ok: true,
    value: {
      folderPath,
      folderName: basename(folderPath),
      jdText: jd.value,
      jdAnalysis: analysis.data,
      approvedEdits: approved.data,
    },
  };
};

export const writeLetterText = (
  folderPath: string,
  content: string,
): RunFileResult => {
  try {
    writeFileSync(join(folderPath, "letter.txt"), content);
    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      error: { tag: "WriteFailed", file: "letter.txt", reason: String(e) },
    };
  }
};

export const formatRunFolderLoadError = (
  error: RunFolderLoadError,
): string => {
  switch (error.tag) {
    case "RunsDirectoryNotFound":
      return `No runs directory found at ${error.path}. Run "tailor run" first.`;
    case "NoUsableRuns":
      return `No completed runs with an approved resume were found in ${error.path}. Run "tailor run" first.`;
    case "RunFolderNotFound":
      return `Run folder not found: ${error.path}`;
    case "RunFileMissing":
      return `Run folder ${error.folderPath} is missing ${error.file}.`;
    case "RunFileInvalid":
      return `Run folder ${error.folderPath} has an invalid ${error.file}: ${error.reason}`;
  }
};
