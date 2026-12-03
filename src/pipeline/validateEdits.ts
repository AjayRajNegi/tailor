import { type Profile } from "../schemas/profile.js";
import { type EditProposal } from "../schemas/edits.js";
import { type JdAnalysis } from "../schemas/jd.js";
import { type BannedConfig } from "../schemas/run.js";
import { type FactIndex, buildFactIndex } from "../profile/facts.js";
import { scanForBannedTerms, type BannedTermMatch } from "../rules/banned.js";

export type ValidationError =
  | { readonly tag: "InvalidLens"; readonly lens: string; readonly validLenses: readonly string[] }
  | { readonly tag: "SkillNotInJD"; readonly skill: string; readonly jdText: string }
  | { readonly tag: "SkillAlreadyInProfile"; readonly skill: string; readonly group: string }
  | { readonly tag: "InvalidProjectEdit"; readonly projectId: string; readonly reason: string }
  | { readonly tag: "MissingSourceFacts"; readonly projectId: string; readonly factIds: readonly string[] }
  | { readonly tag: "InvalidFactId"; readonly projectId: string; readonly factId: string }
  | { readonly tag: "FabricatedToken"; readonly projectId: string; readonly token: string; readonly bulletText: string }
  | { readonly tag: "BulletTooLong"; readonly projectId: string; readonly maxLength: number; readonly actualLength: number }
  | { readonly tag: "InvalidProjectOrder"; readonly expected: readonly string[]; readonly actual: readonly string[] }
  | { readonly tag: "InvalidSkillGroupOrder"; readonly expected: readonly string[]; readonly actual: readonly string[] }
  | { readonly tag: "BannedTermInOutput"; readonly term: string; readonly context: string }
  | { readonly tag: "ReferencesFrozenSection"; readonly section: "experience" | "education" | "basics"; readonly detail: string };

export type ValidationResult =
  | { readonly ok: true }
  | { readonly ok: false; readonly error: ValidationError };

const extractTokens = (text: string): readonly string[] => {
  const numberPattern = /\b\d+(?:\.\d+)?%?\b/g;
  const datePattern = /\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2}(?:st|nd|rd|th)?,?\s+\d{4}\b/gi;
  const yearPattern = /\b(?:19|20)\d{2}\b/g;
  const properNounPattern = /\b[A-Z][a-z]+(?:\s+[A-Z][a-z]+)*\b/g;

  const patterns = [numberPattern, datePattern, yearPattern, properNounPattern];

  return patterns.flatMap((pattern) =>
    Array.from(text.matchAll(pattern), (match) => match[0])
  );
};

const tokenExistsInSource = (token: string, sourceTexts: readonly string[]): boolean => {
  const lowerToken = token.toLowerCase();
  return sourceTexts.some((text) => text.toLowerCase().includes(lowerToken));
};

export const validateLens = (proposal: EditProposal, profile: Profile): ValidationResult => {
  const validLenses = profile.lenses.map((l) => l.id);
  if (!validLenses.includes(proposal.lens)) {
    return { ok: false, error: { tag: "InvalidLens", lens: proposal.lens, validLenses } };
  }
  return { ok: true };
};

export const validateSkillsToAdd = (
  proposal: EditProposal,
  profile: Profile,
  jdAnalysis: JdAnalysis,
): ValidationResult => {
  const jdTextLower = [
    ...jdAnalysis.requiredSkills.map((s) => s.term.toLowerCase()),
    ...jdAnalysis.preferredSkills.map((s) => s.term.toLowerCase()),
    ...jdAnalysis.requiredSkills.map((s) => s.expanded?.toLowerCase()).filter((e): e is string => !!e),
    ...jdAnalysis.preferredSkills.map((s) => s.expanded?.toLowerCase()).filter((e): e is string => !!e),
  ];

  const profileSkills = new Set(
    profile.skills.flatMap((g) => g.items.map((s) => s.name.toLowerCase()))
  );

  for (const skill of proposal.skillsToAdd) {
    const skillLower = skill.term.toLowerCase();
    const inJD = jdTextLower.some((jdSkill) => jdSkill.includes(skillLower) || skillLower.includes(jdSkill));
    if (!inJD) {
      return { ok: false, error: { tag: "SkillNotInJD", skill: skill.term, jdText: JSON.stringify(jdAnalysis.requiredSkills.concat(jdAnalysis.preferredSkills)) } };
    }
    if (profileSkills.has(skillLower)) {
      return { ok: false, error: { tag: "SkillAlreadyInProfile", skill: skill.term, group: skill.group } };
    }
  }
  return { ok: true };
};

export const validateProjectEdits = (
  proposal: EditProposal,
  profile: Profile,
  factIndex: FactIndex,
): ValidationResult => {
  for (const edit of proposal.projectEdits) {
    const project = factIndex.projectMap.get(edit.projectId);
    if (!project) {
      return { ok: false, error: { tag: "InvalidProjectEdit", projectId: edit.projectId, reason: "Project not found in profile" } };
    }

    const bullet = factIndex.bulletMap.get(edit.removeBulletId);
    if (!bullet || bullet.projectId !== edit.projectId) {
      return { ok: false, error: { tag: "InvalidProjectEdit", projectId: edit.projectId, reason: `Bullet ${edit.removeBulletId} not found in project` } };
    }

    if (edit.newBullet.sourceFactIds.length === 0) {
      return { ok: false, error: { tag: "MissingSourceFacts", projectId: edit.projectId, factIds: edit.newBullet.sourceFactIds } };
    }

    for (const factId of edit.newBullet.sourceFactIds) {
      const fact = factIndex.factMap.get(factId);
      if (!fact || fact.projectId !== edit.projectId) {
        return { ok: false, error: { tag: "InvalidFactId", projectId: edit.projectId, factId } };
      }
    }
  }
  return { ok: true };
};

export const validateNumericTokens = (
  proposal: EditProposal,
  factIndex: FactIndex,
): ValidationResult => {
  for (const edit of proposal.projectEdits) {
    const project = factIndex.projectMap.get(edit.projectId);
    if (!project) continue;

    const tokens = extractTokens(edit.newBullet.text);
    const factTexts = edit.newBullet.sourceFactIds
      .map((id) => factIndex.factMap.get(id)?.text)
      .filter((t): t is string => !!t);
    const bulletTexts = project.bullets.map((b) => b.text);
    const sourceTexts = [...factTexts, ...bulletTexts];

    for (const token of tokens) {
      if (!tokenExistsInSource(token, sourceTexts)) {
        return { ok: false, error: { tag: "FabricatedToken", projectId: edit.projectId, token, bulletText: edit.newBullet.text } };
      }
    }
  }
  return { ok: true };
};

export const validateBulletLength = (
  proposal: EditProposal,
  factIndex: FactIndex,
): ValidationResult => {
  for (const edit of proposal.projectEdits) {
    const project = factIndex.projectMap.get(edit.projectId);
    if (!project) continue;

    const maxLength = project.bullets.reduce((max, b) => Math.max(max, b.text.length), 0);
    if (edit.newBullet.text.length > maxLength) {
      return { ok: false, error: { tag: "BulletTooLong", projectId: edit.projectId, maxLength, actualLength: edit.newBullet.text.length } };
    }
  }
  return { ok: true };
};

export const validateProjectOrder = (proposal: EditProposal, profile: Profile): ValidationResult => {
  const profileProjectIds = profile.projects.map((p) => p.id);
  const proposedIds = proposal.projectOrder.filter((id) => profileProjectIds.includes(id));
  const isPermutation = proposedIds.length === profileProjectIds.length && proposedIds.every((id) => profileProjectIds.includes(id));
  if (!isPermutation) {
    return { ok: false, error: { tag: "InvalidProjectOrder", expected: profileProjectIds, actual: proposedIds } };
  }
  return { ok: true };
};

export const validateSkillGroupOrder = (proposal: EditProposal, profile: Profile): ValidationResult => {
  const profileGroupNames = profile.skills.map((s) => s.group);
  const proposedGroups = proposal.skillGroupOrder.filter((g) => profileGroupNames.includes(g));
  const isPermutation = proposedGroups.length === profileGroupNames.length && proposedGroups.every((g) => profileGroupNames.includes(g));
  if (!isPermutation) {
    return { ok: false, error: { tag: "InvalidSkillGroupOrder", expected: profileGroupNames, actual: proposedGroups } };
  }
  return { ok: true };
};

export const validateBannedTermsInProposal = (
  proposal: EditProposal,
  config: BannedConfig,
): ValidationResult => {
  const textsToScan: readonly string[] = [
    proposal.lensReason,
    ...proposal.skillsToAdd.map((s) => s.term),
    ...proposal.projectEdits.map((e) => e.newBullet.text),
  ];

  for (const text of textsToScan) {
    const result = scanForBannedTerms(text, config);
    if (result.hasMatches && result.matches.length > 0) {
      const firstMatch = result.matches[0] as BannedTermMatch;
      return { ok: false, error: { tag: "BannedTermInOutput", term: firstMatch.term, context: text } };
    }
  }
  return { ok: true };
};

export const validateNoFrozenReferences = (proposal: EditProposal, profile: Profile): ValidationResult => {
  const frozenSections = ["experience", "education", "basics"] as const;
  const proposalText = JSON.stringify(proposal);

  for (const section of frozenSections) {
    const sectionData = JSON.stringify(profile[section]);
    const keys = Object.keys(sectionData);
    for (const key of keys) {
      if (key.length > 2 && proposalText.includes(key)) {
        return { ok: false, error: { tag: "ReferencesFrozenSection", section, detail: `Proposal references ${section}.${key}` } };
      }
    }
  }
  return { ok: true };
};

export const validateEditProposal = (
  proposal: EditProposal,
  profile: Profile,
  jdAnalysis: JdAnalysis,
  config: BannedConfig,
): ValidationResult => {
  const factIndex = buildFactIndex(profile);

  const validators: readonly (() => ValidationResult)[] = [
    () => validateLens(proposal, profile),
    () => validateSkillsToAdd(proposal, profile, jdAnalysis),
    () => validateProjectEdits(proposal, profile, factIndex),
    () => validateNumericTokens(proposal, factIndex),
    () => validateBulletLength(proposal, factIndex),
    () => validateProjectOrder(proposal, profile),
    () => validateSkillGroupOrder(proposal, profile),
    () => validateBannedTermsInProposal(proposal, config),
    () => validateNoFrozenReferences(proposal, profile),
  ];

  for (const validator of validators) {
    const result = validator();
    if (!result.ok) return result;
  }

  return { ok: true };
};
