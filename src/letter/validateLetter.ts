import { buildFactIndex, type FactIndex } from "../profile/facts.js";
import { type BannedTermMatch, scanForBannedTerms } from "../rules/banned.js";
import type { JdAnalysis } from "../schemas/jd.js";
import type { Letter } from "../schemas/letter.js";
import type { Profile } from "../schemas/profile.js";
import type { BannedConfig } from "../schemas/run.js";

export type LetterValidationError =
	| {
			readonly tag: "InvalidParagraphCount";
			readonly expected: number;
			readonly actual: number;
	  }
	| {
			readonly tag: "WordCountOutOfRange";
			readonly min: number;
			readonly max: number;
			readonly actual: number;
	  }
	| {
			readonly tag: "InvalidSourceFactId";
			readonly paragraphIndex: number;
			readonly factId: string;
	  }
	| {
			readonly tag: "FabricatedTokenInLetter";
			readonly paragraphIndex: number;
			readonly token: string;
			readonly text: string;
	  }
	| {
			readonly tag: "BannedTermInLetter";
			readonly paragraphIndex: number;
			readonly term: string;
			readonly context: string;
	  }
	| {
			readonly tag: "ClaimNotGrounded";
			readonly paragraphIndex: number;
			readonly claim: string;
	  };

export type LetterValidationResult =
	| { readonly ok: true }
	| { readonly ok: false; readonly error: LetterValidationError };

const MIN_WORDS = 200;
const MAX_WORDS = 300;

const numericTokenPatterns: readonly RegExp[] = [
	/\b\d+(?:\.\d+)?%?\b/g,
	/\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4}\b/gi,
	/\b(?:19|20)\d{2}\b/g,
];

const properNounPattern =
	/\b[A-Z][a-zA-Z0-9]*(?:[.+#/-][a-zA-Z0-9]+)*(?:\s+[A-Z][a-zA-Z0-9]*(?:[.+#/-][a-zA-Z0-9]+)*)*\b/g;

const sentenceBoundaryPattern = /(?:^|[.!?:;]\s+|\n\s*)/g;

export const countLetterWords = (letter: Letter): number =>
	letter.paragraphs.reduce(
		(sum, paragraph) =>
			sum + paragraph.text.split(/\s+/).filter((word) => word.length > 0).length,
		0,
	);

const extractNumericTokens = (text: string): readonly string[] =>
	numericTokenPatterns.flatMap((pattern) =>
		Array.from(text.matchAll(pattern), (match) => match[0]),
	);

const sentenceStartIndices = (text: string): ReadonlySet<number> =>
	new Set(
		Array.from(
			text.matchAll(sentenceBoundaryPattern),
			(match) => (match.index ?? 0) + match[0].length,
		),
	);

const extractGroundingTokens = (text: string): readonly string[] => {
	const starts = sentenceStartIndices(text);
	return Array.from(text.matchAll(properNounPattern), (match) => {
		const token = match[0];
		const index = match.index ?? 0;

		if (starts.has(index)) {
			const [, ...rest] = token.split(/\s+/);
			return rest.join(" ");
		}

		return token;
	}).filter((token) => token.length > 1);
};

const tokenExistsInSource = (
	token: string,
	sourceTexts: readonly string[],
): boolean => {
	const lowerToken = token.toLowerCase();
	return sourceTexts.some((text) => text.toLowerCase().includes(lowerToken));
};

const collectNumericSourceTexts = (profile: Profile): readonly string[] => [
	...profile.projects.flatMap((project) => [
		project.stack,
		...project.facts.map((fact) => fact.text),
		...project.bullets.map((bullet) => bullet.text),
	]),
	...profile.experience.flatMap((entry) => [
		entry.title,
		entry.company,
		entry.start,
		entry.end,
		...entry.bullets,
	]),
	...profile.education.flatMap((entry) => [
		entry.institution,
		entry.degree,
		entry.score ?? "",
		entry.start,
		entry.end,
	]),
];

const collectGroundingSourceTexts = (
	profile: Profile,
	jdAnalysis: JdAnalysis,
): readonly string[] => [
	...profile.projects.flatMap((project) => [
		project.name,
		project.stack,
		...project.facts.map((fact) => fact.text),
		...project.bullets.map((bullet) => bullet.text),
	]),
	...profile.skills.flatMap((group) =>
		group.items.flatMap((skill) => [skill.name, ...skill.aliases]),
	),
	...profile.experience.flatMap((entry) => [
		entry.title,
		entry.company,
		...entry.bullets,
	]),
	...profile.education.flatMap((entry) => [entry.institution, entry.degree]),
	...profile.lenses.flatMap((lens) => [lens.headline, lens.summary]),
	jdAnalysis.roleTitle,
	...(jdAnalysis.company !== null ? [jdAnalysis.company] : []),
	...jdAnalysis.requiredSkills.flatMap((skill) => [
		skill.term,
		...(skill.expanded !== undefined ? [skill.expanded] : []),
	]),
	...jdAnalysis.preferredSkills.flatMap((skill) => [
		skill.term,
		...(skill.expanded !== undefined ? [skill.expanded] : []),
	]),
];

export const validateLetterParagraphCount = (
	letter: Letter,
): LetterValidationResult => {
	if (letter.paragraphs.length !== 3) {
		return {
			ok: false,
			error: {
				tag: "InvalidParagraphCount",
				expected: 3,
				actual: letter.paragraphs.length,
			},
		};
	}
	return { ok: true };
};

export const validateLetterWordCount = (
	letter: Letter,
): LetterValidationResult => {
	const totalWords = countLetterWords(letter);
	if (totalWords < MIN_WORDS || totalWords > MAX_WORDS) {
		return {
			ok: false,
			error: {
				tag: "WordCountOutOfRange",
				min: MIN_WORDS,
				max: MAX_WORDS,
				actual: totalWords,
			},
		};
	}
	return { ok: true };
};

export const validateLetterSourceFacts = (
	letter: Letter,
	factIndex: FactIndex,
): LetterValidationResult => {
	for (const [i, paragraph] of letter.paragraphs.entries()) {
		for (const factId of paragraph.sourceFactIds) {
			const fact = factIndex.factMap.get(factId);
			if (!fact) {
				return {
					ok: false,
					error: { tag: "InvalidSourceFactId", paragraphIndex: i, factId },
				};
			}
		}
	}
	return { ok: true };
};

export const validateLetterNumericTokens = (
	letter: Letter,
	_factIndex: FactIndex,
	profile: Profile,
): LetterValidationResult => {
	const sourceTexts = collectNumericSourceTexts(profile);

	for (const [i, paragraph] of letter.paragraphs.entries()) {
		for (const token of extractNumericTokens(paragraph.text)) {
			if (!tokenExistsInSource(token, sourceTexts)) {
				return {
					ok: false,
					error: {
						tag: "FabricatedTokenInLetter",
						paragraphIndex: i,
						token,
						text: paragraph.text,
					},
				};
			}
		}
	}
	return { ok: true };
};

export const validateLetterBannedTerms = (
	letter: Letter,
	config: BannedConfig,
): LetterValidationResult => {
	for (const [i, paragraph] of letter.paragraphs.entries()) {
		const result = scanForBannedTerms(paragraph.text, config);
		if (result.hasMatches && result.matches.length > 0) {
			const firstMatch = result.matches[0] as BannedTermMatch;
			return {
				ok: false,
				error: {
					tag: "BannedTermInLetter",
					paragraphIndex: i,
					term: firstMatch.term,
					context: paragraph.text,
				},
			};
		}
	}
	return { ok: true };
};

export const validateLetterGrounding = (
	letter: Letter,
	profile: Profile,
	jdAnalysis: JdAnalysis,
): LetterValidationResult => {
	const sourceTexts = collectGroundingSourceTexts(profile, jdAnalysis);

	for (const [i, paragraph] of letter.paragraphs.entries()) {
		for (const token of extractGroundingTokens(paragraph.text)) {
			if (!tokenExistsInSource(token, sourceTexts)) {
				return {
					ok: false,
					error: { tag: "ClaimNotGrounded", paragraphIndex: i, claim: token },
				};
			}
		}
	}
	return { ok: true };
};

export const validateLetter = (
	letter: Letter,
	profile: Profile,
	jdAnalysis: JdAnalysis,
	config: BannedConfig,
): LetterValidationResult => {
	const factIndex = buildFactIndex(profile);

	const validators: readonly (() => LetterValidationResult)[] = [
		() => validateLetterParagraphCount(letter),
		() => validateLetterWordCount(letter),
		() => validateLetterSourceFacts(letter, factIndex),
		() => validateLetterNumericTokens(letter, factIndex, profile),
		() => validateLetterBannedTerms(letter, config),
		() => validateLetterGrounding(letter, profile, jdAnalysis),
	];

	for (const validator of validators) {
		const result = validator();
		if (!result.ok) return result;
	}

	return { ok: true };
};

export const formatLetterValidationError = (
	error: LetterValidationError,
): string => {
	switch (error.tag) {
		case "InvalidParagraphCount":
			return `The letter has ${error.actual} paragraph(s); expected ${error.expected}.`;
		case "WordCountOutOfRange":
			return `The letter is ${error.actual} words; it must be between ${error.min} and ${error.max}.`;
		case "InvalidSourceFactId":
			return `Paragraph ${error.paragraphIndex + 1} cites unknown fact "${error.factId}".`;
		case "FabricatedTokenInLetter":
			return `Paragraph ${error.paragraphIndex + 1} contains "${error.token}", which does not appear in the profile.`;
		case "BannedTermInLetter":
			return `Paragraph ${error.paragraphIndex + 1} contains the banned term "${error.term}".`;
		case "ClaimNotGrounded":
			return `Paragraph ${error.paragraphIndex + 1} mentions "${error.claim}", which is not in the grounding set.`;
	}
};
