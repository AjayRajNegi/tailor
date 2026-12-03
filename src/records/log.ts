import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { type Result } from "../render/inspect.js";

export type LogError =
  | { readonly tag: "WriteFailed"; readonly reason: string };

export type LogResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly error: LogError };

export type LogEntry = {
  readonly date: string;
  readonly company: string;
  readonly role: string;
  readonly lens: string;
  readonly internship: boolean;
  readonly skillsAdded: string;
  readonly model: string;
  readonly runFolder: string;
};

const CSV_HEADERS = "date,company,role,lens,internship,skills_added,model,run_folder\n";

export const appendLog = (
  csvPath: string,
  entry: LogEntry,
): LogResult => {
  try {
    if (!existsSync(csvPath)) {
      appendFileSync(csvPath, CSV_HEADERS);
    }
    
    const skillsAdded = entry.skillsAdded.replace(/"/g, '""');
    const role = entry.role.replace(/"/g, '""');
    const company = entry.company.replace(/"/g, '""');
    
    const line = [
      entry.date,
      `"${company}"`,
      `"${role}"`,
      entry.lens,
      entry.internship ? "true" : "false",
      `"${skillsAdded}"`,
      entry.model,
      entry.runFolder,
    ].join(",");
    
    appendFileSync(csvPath, line + "\n");
    return { ok: true };
  } catch (e) {
    return { ok: false, error: { tag: "WriteFailed", reason: String(e) } };
  }
};

export const readLog = (csvPath: string): Result<LogEntry[], LogError> => {
  try {
    if (!existsSync(csvPath)) {
      return { ok: true, value: [] };
    }
    const content = readFileSync(csvPath, "utf8");
    const lines = content.trim().split("\n");
    if (lines.length <= 1) return { ok: true, value: [] };
    
    const entries = lines.slice(1).map((line: string) => {
      const parts = parseCSVLine(line);
      const date = parts[0] ?? "";
      const company = parts[1] ?? "";
      const role = parts[2] ?? "";
      const lens = parts[3] ?? "";
      const internship = parts[4] ?? "";
      const skillsAdded = parts[5] ?? "";
      const model = parts[6] ?? "";
      const runFolder = parts[7] ?? "";
      return {
        date,
        company: company.replace(/^"|"$/g, ""),
        role: role.replace(/^"|"$/g, ""),
        lens,
        internship: internship === "true",
        skillsAdded: skillsAdded.replace(/^"|"$/g, ""),
        model,
        runFolder,
      };
    });
    return { ok: true, value: entries };
  } catch (e) {
    return { ok: false, error: { tag: "WriteFailed", reason: String(e) } };
  }
};

const parseCSVLine = (line: string): readonly string[] => {
  let result: string[] = [];
  let current = "";
  let inQuotes = false;
  
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (char === "," && !inQuotes) {
      result = [...result, current];
      current = "";
    } else {
      current += char;
    }
  }
  result = [...result, current];
  return result;
};
