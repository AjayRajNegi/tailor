import { type BannedConfig } from "../schemas/run.js";

export type BannedTermMatch = {
  readonly term: string;
  readonly index: number;
};

export type ScanResult = {
  readonly matches: readonly BannedTermMatch[];
  readonly hasMatches: boolean;
};

const escapeRegExp = (string: string): string =>
  string.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const buildTermPatterns = (terms: readonly string[]): RegExp[] =>
  terms.map((term) => new RegExp(`\\b${escapeRegExp(term)}\\b`, "gi"));

const buildPatternRegexes = (patterns: readonly string[]): RegExp[] =>
  patterns.map((pattern) => new RegExp(pattern, "gi"));

const findAllMatches = (regex: RegExp, text: string): readonly BannedTermMatch[] =>
  Array.from(text.matchAll(regex), (match) => ({
    term: match[0],
    index: match.index ?? 0,
  }));

const scanText = (text: string, termPatterns: readonly RegExp[], patternRegexes: readonly RegExp[]): ScanResult => {
  const termMatches = termPatterns.flatMap((regex) => findAllMatches(regex, text));
  const patternMatches = patternRegexes.flatMap((regex) => findAllMatches(regex, text));
  const allMatches = [...termMatches, ...patternMatches].toSorted((a, b) => a.index - b.index);
  return { matches: allMatches, hasMatches: allMatches.length > 0 };
};

export const createBannedScanner = (config: BannedConfig) => {
  const termPatterns = buildTermPatterns(config.terms);
  const patternRegexes = buildPatternRegexes(config.patterns);

  return {
    scan: (text: string): ScanResult => scanText(text, termPatterns, patternRegexes),

    scanAll: (texts: readonly string[]): ScanResult => {
      const allMatches = texts.flatMap((text) => scanText(text, termPatterns, patternRegexes).matches);
      const sortedMatches = allMatches.toSorted((a, b) => a.index - b.index);
      return { matches: sortedMatches, hasMatches: sortedMatches.length > 0 };
    },
  };
};

export const scanForBannedTerms = (
  text: string,
  config: BannedConfig,
): ScanResult => createBannedScanner(config).scan(text);

export const scanAllForBannedTerms = (
  texts: readonly string[],
  config: BannedConfig,
): ScanResult => createBannedScanner(config).scanAll(texts);

export const formatBannedMatches = (result: ScanResult): string =>
  result.matches
    .map((m) => `  - "${m.term}" at index ${m.index}`)
    .join("\n");
