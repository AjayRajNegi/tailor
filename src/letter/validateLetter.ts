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

const extractTokens = (text: string): readonly string[] => {
	const numberPattern = /\b\d+(?:\.\d+)?%?\b/g;
	const datePattern =
		/\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4}\b/gi;
	const yearPattern = /\b(?:19|20)\d{2}\b/g;
	const properNounPattern = /\b[A-Z][a-z]+(?:\s+[A-Z][a-z]+)*\b/g;

	const patterns = [numberPattern, datePattern, yearPattern, properNounPattern];

	return patterns.flatMap((pattern) =>
		Array.from(text.matchAll(pattern), (match) => match[0]),
	);
};

const tokenExistsInSource = (
	token: string,
	sourceTexts: readonly string[],
): boolean => {
	const lowerToken = token.toLowerCase();
	return sourceTexts.some((text) => text.toLowerCase().includes(lowerToken));
};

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
	const totalWords = letter.paragraphs.reduce(
		(sum, p) => sum + p.text.split(/\s+/).filter((w) => w.length > 0).length,
		0,
	);
	if (totalWords < 200 || totalWords > 300) {
		return {
			ok: false,
			error: {
				tag: "WordCountOutOfRange",
				min: 200,
				max: 300,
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
	factIndex: FactIndex,
	profile: Profile,
): LetterValidationResult => {
	const allFactTexts = profile.projects.flatMap((p) =>
		p.facts.map((f) => f.text),
	);
	const allBulletTexts = profile.projects.flatMap((p) =>
		p.bullets.map((b) => b.text),
	);
	const sourceTexts = [...allFactTexts, ...allBulletTexts];

	for (const [i, paragraph] of letter.paragraphs.entries()) {
		const tokens = extractTokens(paragraph.text);
		const relevantSourceTexts = paragraph.sourceFactIds
			.map((id) => factIndex.factMap.get(id)?.text)
			.filter((t): t is string => !!t);

		for (const token of tokens) {
			if (
				!tokenExistsInSource(token, [...relevantSourceTexts, ...sourceTexts])
			) {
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
	const allFactTexts = profile.projects.flatMap((p) =>
		p.facts.map((f) => f.text),
	);
	const allBulletTexts = profile.projects.flatMap((p) =>
		p.bullets.map((b) => b.text),
	);
	const jdSkills = [
		...jdAnalysis.requiredSkills.map((s) => s.term.toLowerCase()),
		...jdAnalysis.preferredSkills.map((s) => s.term.toLowerCase()),
	];

	for (const [i, paragraph] of letter.paragraphs.entries()) {
		const tokens = extractTokens(paragraph.text);

		for (const token of tokens) {
			const tokenLower = token.toLowerCase();
			const inProfile =
				allFactTexts.some((t) => t.toLowerCase().includes(tokenLower)) ||
				allBulletTexts.some((t) => t.toLowerCase().includes(tokenLower));
			const inJD = jdSkills.some(
				(s) => s.includes(tokenLower) || tokenLower.includes(s),
			);

			if (!inProfile && !inJD && token.length > 2) {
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
