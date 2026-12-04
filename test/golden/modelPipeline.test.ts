import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { callWithChain } from "../../src/llm/chain.js";
import { makeSequenceProvider } from "../../src/llm/fake.js";
import { type CallModel } from "../../src/llm/types.js";
import { analyseJd } from "../../src/pipeline/analyseJd.js";
import { chooseLens, LensChoiceSchema } from "../../src/pipeline/chooseLens.js";
import { compose } from "../../src/pipeline/compose.js";
import { evaluateExperienceGuard } from "../../src/pipeline/guard.js";
import { loadPrompt } from "../../src/pipeline/prompts.js";
import { proposeEdits } from "../../src/pipeline/proposeEdits.js";
import { loadProfile } from "../../src/profile/load.js";
import { EditProposalSchema } from "../../src/schemas/edits.js";
import { JdAnalysisSchema } from "../../src/schemas/jd.js";
import { type ApprovedEdits } from "../../src/schemas/run.js";

const root = process.cwd();
const goldenDir = resolve(root, "test/fixtures/golden");
const promptsDir = resolve(root, "prompts");

const readJson = (path: string): unknown => {
  const parsed: unknown = JSON.parse(readFileSync(path, "utf8"));
  return parsed;
};

const ModelOutputsSchema = z.object({
  analysis: JdAnalysisSchema,
  lensChoice: LensChoiceSchema,
  proposal: EditProposalSchema,
});

describe("M6 model-driven pipeline", () => {
  it("T6.5: canned model outputs produce the golden render data", async () => {
    const profileResult = loadProfile(
      resolve(root, "test/fixtures/profile.yaml"),
    );
    if (!profileResult.ok) {
      throw new Error(`Fixture profile did not load: ${profileResult.error.tag}`);
    }
    const profile = profileResult.value;

    const outputs = ModelOutputsSchema.parse(
      readJson(resolve(goldenDir, "model-outputs.json")),
    );
    const expectedRenderData = readJson(resolve(goldenDir, "render-data.json"));
    const jdText = readFileSync(resolve(goldenDir, "jd.txt"), "utf8");

    const analysePrompt = loadPrompt(promptsDir, "analyse-jd");
    const lensPrompt = loadPrompt(promptsDir, "choose-lens");
    const editsPrompt = loadPrompt(promptsDir, "propose-edits");
    if (!analysePrompt.ok || !lensPrompt.ok || !editsPrompt.ok) {
      throw new Error("A prompt file could not be loaded");
    }

    const provider = makeSequenceProvider("fake/model", [
      { tag: "Success", value: outputs.analysis },
      { tag: "Success", value: outputs.lensChoice },
      { tag: "Success", value: outputs.proposal },
    ]);
    const callModel: CallModel = (args) =>
      callWithChain([provider], args, { sleep: async () => undefined });

    const analysisResult = await analyseJd(callModel, {
      prompt: analysePrompt.value,
      jdText,
      timeoutMs: 1000,
    });
    if (!analysisResult.ok) {
      throw new Error("JD analysis failed");
    }
    expect(analysisResult.value.analysis).toEqual(outputs.analysis);

    const guard = evaluateExperienceGuard(analysisResult.value.analysis, 2);
    expect(guard.tag).toBe("Proceed");

    const lensResult = await chooseLens(callModel, {
      prompt: lensPrompt.value,
      analysis: analysisResult.value.analysis,
      profile,
      banned: {
        terms: ["fresher"],
        patterns: ["\\b\\d+\\+?\\s*(years?|yrs?)\\b"],
      },
      timeoutMs: 1000,
    });
    if (!lensResult.ok) {
      throw new Error("Lens choice failed");
    }
    expect(lensResult.value.choice).toEqual(outputs.lensChoice);

    const proposalResult = await proposeEdits(callModel, {
      prompt: editsPrompt.value,
      analysis: analysisResult.value.analysis,
      lensChoice: lensResult.value.choice,
      profile,
      banned: {
        terms: ["fresher"],
        patterns: ["\\b\\d+\\+?\\s*(years?|yrs?)\\b"],
      },
      timeoutMs: 1000,
    });
    if (!proposalResult.ok) {
      throw new Error("Edit proposal failed");
    }
    expect(proposalResult.value.retryAttempted).toBe(false);
    expect(proposalResult.value.dropped).toEqual([]);

    const proposal = proposalResult.value.proposal;
    const approved: ApprovedEdits = {
      lens: proposal.lens,
      lensReason: proposal.lensReason,
      skillsToAdd: proposal.skillsToAdd,
      projectEdits: proposal.projectEdits.map((edit) => ({
        ...edit,
        approved: true,
      })),
      projectOrder: proposal.projectOrder,
      skillGroupOrder: proposal.skillGroupOrder,
      rejectedSkillTerms: [],
    };

    const renderData = compose(
      profile,
      approved,
      analysisResult.value.analysis.isInternship,
    );

    expect(renderData).toEqual(expectedRenderData);
  });
});
