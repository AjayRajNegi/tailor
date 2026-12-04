/**
 * Manual smoke script. It calls the real configured model providers.
 *
 * Run from the repository root with Bun so that `.env` is loaded:
 *
 *   bun test/manual/smoke.ts
 *
 * This script uses the fictional fixture profile and a fictional JD. It is not
 * a test and is never run by `npm test`.
 */
import { resolve } from "node:path";
import { callWithChain, createProviders } from "../../src/llm/chain.js";
import {
  type AllModelsFailedError,
  type CallModel,
  type Result,
} from "../../src/llm/types.js";
import { loadConfig } from "../../src/config.js";
import { analyseJd } from "../../src/pipeline/analyseJd.js";
import { chooseLens } from "../../src/pipeline/chooseLens.js";
import { evaluateExperienceGuard } from "../../src/pipeline/guard.js";
import { loadPrompt } from "../../src/pipeline/prompts.js";
import { proposeEdits } from "../../src/pipeline/proposeEdits.js";
import { loadProfile } from "../../src/profile/load.js";

const root = process.cwd();

const formatAllModelsFailed = (error: AllModelsFailedError): string =>
  error.reasons
    .map((reason) => `${reason.modelId}: ${reason.error.tag}`)
    .join("\n");

const unwrap = <T, E>(result: Result<T, E>, label: string): T => {
  if (result.ok) return result.value;
  console.error(`${label} failed:`);
  console.error(JSON.stringify(result.error, null, 2));
  process.exit(1);
};

const config = unwrap(loadConfig(resolve(root, "config.yaml")), "Config load");
const profile = unwrap(
  loadProfile(resolve(root, "test/fixtures/profile.yaml")),
  "Profile load",
);

const analysePrompt = unwrap(
  loadPrompt(resolve(root, "prompts"), "analyse-jd"),
  "Analyse prompt",
);
const lensPrompt = unwrap(
  loadPrompt(resolve(root, "prompts"), "choose-lens"),
  "Lens prompt",
);
const editsPrompt = unwrap(
  loadPrompt(resolve(root, "prompts"), "propose-edits"),
  "Edits prompt",
);

const providers = createProviders(config.models, process.env);
const callModel: CallModel = (args) => callWithChain(providers, args);

const jdText = [
  "Acme Inc is hiring a Full-Stack Engineer with 1 year of experience to build",
  "and maintain web applications. You will work with TypeScript, React,",
  "Node.js, and GraphQL. Experience with Docker, AWS, and Kubernetes is",
  "preferred.",
  "",
  "This is a full-time role, not an internship.",
].join("\n");

const timeoutMs = config.models[0]?.timeoutMs ?? 120_000;

const analysisResult = await analyseJd(callModel, {
  prompt: analysePrompt,
  jdText,
  timeoutMs,
});
if (!analysisResult.ok) {
  console.error(formatAllModelsFailed(analysisResult.error));
  process.exit(1);
}

console.log("JD analysis:", JSON.stringify(analysisResult.value.analysis, null, 2));

const guard = evaluateExperienceGuard(
  analysisResult.value.analysis,
  config.guard.maxRequiredYears,
);
if (guard.tag === "Confirm") {
  console.log(`Guard warning: ${guard.message}`);
}

const lensResult = await chooseLens(callModel, {
  prompt: lensPrompt,
  analysis: analysisResult.value.analysis,
  profile,
  banned: config.banned,
  timeoutMs,
});
if (!lensResult.ok) {
  console.error(`Lens choice failed: ${lensResult.error.tag}`);
  process.exit(1);
}

console.log("Lens choice:", JSON.stringify(lensResult.value.choice, null, 2));

const proposalResult = await proposeEdits(callModel, {
  prompt: editsPrompt,
  analysis: analysisResult.value.analysis,
  lensChoice: lensResult.value.choice,
  profile,
  banned: config.banned,
  timeoutMs,
});
if (!proposalResult.ok) {
  console.error(`Edit proposal failed: ${proposalResult.error.tag}`);
  process.exit(1);
}

console.log(
  "Proposal:",
  JSON.stringify(proposalResult.value.proposal, null, 2),
);
console.log("Dropped items:", proposalResult.value.dropped.length);
console.log("Model used:", proposalResult.value.modelId);
