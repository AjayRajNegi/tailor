import { mkdirSync, writeFileSync, existsSync, copyFileSync } from "node:fs";
import { basename, join } from "node:path";
import { type RenderData } from "../schemas/run.js";
import { type Result } from "../render/inspect.js";

export type RunFolderError =
  | { readonly tag: "CreateFailed"; readonly path: string; readonly reason: string }
  | { readonly tag: "WriteFailed"; readonly file: string; readonly reason: string };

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
