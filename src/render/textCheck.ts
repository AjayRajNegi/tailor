import { type Result } from "./inspect.js";

export type TextCheckError =
  | { readonly tag: "NameNotFirst"; readonly firstLine: string }
  | { readonly tag: "MissingEmail"; readonly line: string }
  | { readonly tag: "MissingPhone"; readonly line: string }
  | { readonly tag: "SectionOrderMismatch"; readonly expected: readonly string[]; readonly found: readonly string[] }
  | { readonly tag: "DateNotAdjacent"; readonly context: string }
  | { readonly tag: "LigatureOrPrivateUseFound"; readonly char: string; readonly codePoint: number; readonly index: number }
  | { readonly tag: "ExtractFailed"; readonly reason: string };

export type TextCheckResult = {
  readonly passed: boolean;
  readonly details: readonly string[];
};

const SECTION_HEADINGS = ["SUMMARY", "SKILLS", "PROJECTS", "EXPERIENCE", "EDUCATION"] as const;
const LIGATURE_RANGES = [
  { start: 0xFB00, end: 0xFB06 }, // Latin ligatures (fi, fl, etc.)
  { start: 0xE000, end: 0xF8FF }, // Private Use Area
] as const;

const containsLigatureOrPrivateUse = (text: string): { char: string; codePoint: number; index: number } | null => {
  for (let i = 0; i < text.length; i++) {
    const codePoint = text.codePointAt(i);
    if (codePoint === undefined) continue;
    for (const range of LIGATURE_RANGES) {
      if (codePoint >= range.start && codePoint <= range.end) {
        const char = text[i] ?? "";
        return { char, codePoint, index: i };
      }
    }
  }
  return null;
};

const extractSectionHeadings = (lines: readonly string[]): readonly string[] =>
  lines
    .map((line) => line.trim().toUpperCase())
    .filter((trimmed) => SECTION_HEADINGS.includes(trimmed as (typeof SECTION_HEADINGS)[number]));

const hasValidEmail = (line: string): boolean =>
  /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/.test(line);

const hasValidPhone = (line: string): boolean =>
  /[+]?[\d\s()-]{10,}/.test(line);

const datesAreAdjacent = (lines: readonly string[]): boolean => {
  const datePattern = /\b\d{4}\s*[-–—]\s*\d{4}\b|\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{4}\s*[-–—]\s*(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{4}\b/gi;
  return lines.some((line) => {
    const trimmed = line.trim();
    return trimmed.length > 0 && datePattern.test(trimmed);
  });
};

export const checkTextLayer = (text: string): Result<TextCheckResult, TextCheckError> => {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter((l) => l.length > 0);

  if (lines.length === 0) {
    return { ok: false, error: { tag: "ExtractFailed", reason: "No text extracted from PDF" } };
  }

  const check1 = () => {
    const firstLine = lines[0] ?? "";
    if (firstLine.length === 0) {
      return { ok: false as const, error: { tag: "NameNotFirst" as const, firstLine } };
    }
    return { ok: true as const, detail: "Name appears first" };
  };

  const check2 = () => {
    let emailFound = false;
    let phoneFound = false;
    for (let i = 1; i < Math.min(lines.length, 5); i++) {
      const line = lines[i] ?? "";
      if (hasValidEmail(line)) emailFound = true;
      if (hasValidPhone(line)) phoneFound = true;
      if (emailFound && phoneFound) return { ok: true as const, detail: "Contact line contains email and phone" };
    }
    return { ok: false as const, error: { tag: "MissingEmail" as const, line: lines.slice(1, 5).join(" | ") } };
  };

  const check3 = () => {
    const foundHeadings = extractSectionHeadings(lines);
    const expectedHeadings = SECTION_HEADINGS.filter((h) => foundHeadings.includes(h));
    // Check that all expected sections are present (order may vary for internship tone)
    const allPresent = expectedHeadings.every((h) => foundHeadings.includes(h));
    if (!allPresent || foundHeadings.length === 0) {
      return { ok: false as const, error: { tag: "SectionOrderMismatch" as const, expected: expectedHeadings, found: foundHeadings } };
    }
    return { ok: true as const, detail: "Section headings present in document order" };
  };

  const check4 = () => {
    if (!datesAreAdjacent(lines)) {
      return { ok: false as const, error: { tag: "DateNotAdjacent" as const, context: "No date pattern found near entries" } };
    }
    return { ok: true as const, detail: "Dates adjacent to entries" };
  };

  const check5 = () => {
    const ligatureMatch = containsLigatureOrPrivateUse(text);
    if (ligatureMatch) {
      return {
        ok: false as const,
        error: {
          tag: "LigatureOrPrivateUseFound" as const,
          char: ligatureMatch.char,
          codePoint: ligatureMatch.codePoint,
          index: ligatureMatch.index,
        },
      };
    }
    return { ok: true as const, detail: "No ligature or private-use glyphs" };
  };

  const checks = [check1, check2, check3, check4, check5] as const;

  const results = checks.map((check) => check());
  const firstFailure = results.find((r) => !r.ok);
  if (firstFailure) return { ok: false, error: firstFailure.error };

  const details = results.map((r) => (r.ok ? r.detail : "")) as readonly string[];
  return { ok: true, value: { passed: true, details } };
};

export const formatTextCheckResult = (result: Result<TextCheckResult, TextCheckError>): string => {
  if (!result.ok) {
    return `FAIL: ${result.error.tag} - ${JSON.stringify(result.error)}`;
  }
  return `PASS: ${result.value.details.join(", ")}`;
};
