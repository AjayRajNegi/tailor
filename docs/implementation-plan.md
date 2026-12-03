# Resume Tailor: Implementation Plan

This plan says **in what order** to build the system and **how to know each step
is done**. It does not restate requirements (`requirements.md`) or design
(`architecture.md`); it points to them by ID and section.

Precedence if documents disagree: `requirements.md` > `architecture.md` >
this plan.

---

## How to use this plan

- Work one task at a time, in order. Each task ends with a green test run and a
  small commit.
- A task is done only when its **Done when** line is true and the full test
  suite passes.
- Tasks marked **[USER]** need the human; the agent must stop and ask rather
  than invent the data.
- Tasks marked **[SPIKE]** are short, throwaway investigations. Their result is
  a written note in `docs/spikes/`, not production code.

## Dependency overview

```
M0 -> M1 -> M2 -> M3 -> M4 -> M5 -> M6 -> M7 -> M8 -> M9
                    \__________________^        (M3, M4 need no model)
M0b spikes run in parallel with M1-M2 and must finish before M5 and M8.
```

---

## M0: Project skeleton

- **T0.1** Initialise the Node + TypeScript (strict) project with the folder
  layout from architecture §4 (empty modules are fine).
- **T0.2** Add scripts: `typecheck`, `lint`, `test`, `build`, and `check`
  (runs all four). `AGENTS.md` refers to these names.
- **T0.3** Configure linting to enforce the functional rules in `AGENTS.md`
  (no classes, no `this`, no mutation, no `any`). Add the lint plugin only for
  this purpose and note the reason in the commit. Verify its rule names against
  the installed version.
- **T0.4** Add `.gitignore` for `.env`, `profile/`, `runs/`,
  `applications.csv`, build output.
- **T0.5** Check-for-tools startup helper: detect `typst`, `pdftotext`,
  `pdfinfo`; print an install hint if missing (architecture §13).

**Done when:** `npm run check` passes on an empty-but-wired project, and a
deliberately added class makes `lint` fail.

## M0b: Spikes (parallel with M1 and M2)

- **T0b.1 [SPIKE] NVIDIA call.** Call the primary model with a small JSON task.
  Record: does it return clean JSON, how long it takes, whether the native
  structured-output option works, how it fails when rate limited.
- **T0b.2 [SPIKE] opencode SDK.** Start or connect to an opencode server, send
  one prompt with the `json_schema` format using the current SDK, record the
  exact working call shape and the model ids available to the user.
- **T0b.3 [SPIKE] Typst.** Compile a minimal single-column page with bundled
  fonts and ligatures off, using the PDF/UA-1 flag. Confirm `pdftotext` output
  is clean and `pdfinfo` reports page count.

**Done when:** three notes exist in `docs/spikes/` with the exact commands and
observed results. Findings that contradict `architecture.md` are reported to the
user, not silently worked around.

## M1: Schemas, profile, facts

- **T1.1** Zod schemas for profile, JD analysis, edit proposal, letter, run
  meta (architecture §5).
- **T1.2** Profile loader: read YAML, validate, return `Result` with readable
  error paths. (FR-1.4)
- **T1.3** Fact index: map fact ID to its text and project; map bullet ID to its
  text. (FR-1.2)
- **T1.4** A **fictional** fixture profile (invented person, two lenses, three
  projects with facts) in `test/fixtures/`. Never use the user's real data in
  committed fixtures.
- **T1.5** Config loader for `config.yaml` and env. (architecture §12)

**Done when:** loader accepts the fixture, and rejects at least five distinct
malformed variants (missing facts, duplicate IDs, wrong lens count, etc.), each
with a specific message. Covers FR-1.1 to FR-1.5.

## M2: Validators and rules (no model involved)

Write tests first for every item.

- **T2.1** Banned-terms and years-pattern scanner. (CR-1, CR-6)
- **T2.2** Edit-proposal validators, one function per row of architecture §8.
  (FR-5.1 to FR-5.7, AC-2, AC-5)
- **T2.3** Numeric/proper-noun token check for new bullets against cited facts.
  (FR-5.5, CR-3)
- **T2.4** Letter validators: word count, three paragraphs, source IDs.
  (FR-9.3, FR-9.4)

**Done when:** each validator has passing and failing cases, including
adversarial ones (a bullet with a fabricated number, a skill not in the JD, a
fact ID from the wrong project). Test names include the requirement ID.

## M3: Rendering (no model involved)

- **T3.1** `resume.typ` template and a `render-data.json` shape matching
  `compose` output. Single column, no tables or icons, ligatures off.
  (NFR-1, NFR-2)
- **T3.2** Typst wrapper returning `Result<pdfPath, RenderError>`.
- **T3.3** `pdfinfo` page counter and `pdftotext` extractor.
- **T3.4** Text-layer checker implementing the AC-4 conditions.
- **T3.5** Render the fixture profile as-is and pass the checker.

**Done when:** the fixture renders to exactly one page and passes every AC-4
condition; a deliberately broken template (a table, an icon glyph) fails the
checker. Covers AC-1 and AC-4.

## M4: Compose, fit, records (no model involved)

- **T4.1** `compose`: profile + approved edits + lens + tone to `RenderData`.
  Experience copied verbatim; internship tone rules. (FR-5.8, FR-5.9)
- **T4.2** Fit loop with the model-dependent step injected as a function
  argument; test it with a stub. (FR-7.2)
- **T4.3** Run folder creation with collision-safe naming. (FR-8.1, FR-8.3)
- **T4.4** `applications.csv` append. (FR-8.2)
- **T4.5** Upload-copy filename step. (FR-7.4, AC-13)

**Done when:** given a hand-written approved-edits fixture, a full
no-model run produces the folder, PDF, CSV row and clean-named copy. Experience
in the output equals the profile (AC-6). Two runs for the same company and
role produce two folders (AC-8).

## M5: LLM layer

Requires T0b.1 finished.

- **T5.1** `Provider` type, `Result`, `LlmError` (architecture §7.1).
- **T5.2** `openaiCompat` provider factory for NVIDIA.
- **T5.3** Chain: retry-with-error-feedback, backoff, fallback order, rate
  limiter, `AllModelsFailed`. (FR-10.2, FR-10.5)
- **T5.4** Fake-provider test helpers: invalid JSON, wrong schema, timeouts,
  rate limits, success.

**Done when:** fault-injection tests prove each branch of architecture §7.3,
and AC-7 passes against fakes. No test touches the network.

## M6: Model-driven pipeline steps

Requires M2 and M5.

- **T6.1** Prompt files and `analyseJd`. (FR-3.1, FR-3.2)
- **T6.2** Experience guard. (FR-4, AC-9)
- **T6.3** `chooseLens`. (FR-5.1)
- **T6.4** `proposeEdits` with validate-then-retry-failing-item-then-drop.
  (FR-5.2 to FR-5.7)
- **T6.5** Use fake providers with canned outputs for golden tests; one manual
  smoke script calls the real model on a fictional JD.

**Done when:** golden test (fixed fixture + canned outputs) yields identical
`render-data.json` every run, and the smoke script produces a plausible
proposal that passes all validators.

## M7: Approval and the `run` command

- **T7.1** Diff builder and terminal renderer. (FR-6.1)
- **T7.2** Decision handling: approve all, toggle, abort; rejected items fall
  back to profile content. (FR-6.2, FR-6.3, CR-5)
- **T7.3** JD input: stdin or file. (FR-2.1)
- **T7.4** Wire `tailor run` end to end, including step 10 text check and
  run status handling. (architecture §6, §13)
- **T7.5** Privacy notice listing providers that receive data. (NFR-7)

**Done when:** `tailor run` works end to end with fake providers, and an
abort leaves no complete run and no log row. AC-1 to AC-6, AC-8 to AC-10 and
AC-13 pass.

## M8: opencode fallback provider

Requires T0b.2.

- **T8.1** `opencode` provider factory using the call shape recorded in the
  spike.
- **T8.2** Add it to the chain via config only; no code changes in the
  pipeline.

**Done when:** with the first model forced unavailable, a run completes on the
opencode model and records it in `meta.json` and the CSV. (AC-7 with a real
second provider, verified manually.)

## M9: Cover letter

- **T9.1** Letter prompt, schema, and `--why` handling. (FR-9.2)
- **T9.2** Run-folder resolution (argument or latest). (FR-9.1)
- **T9.3** Letter approval diff reusing the approval component. (FR-9.4)
- **T9.4** `letter.typ`, salutation and signature filled by code, PDF and
  `.txt` output. (FR-9.5, FR-9.6)
- **T9.5** `tailor letter` command wiring.

**Done when:** AC-11 and AC-12 pass. Output for the fictional fixture is within
200 to 300 words.

## M10: Hardening and handover

- **T10.1** `check-profile` command.
- **T10.2** README: install prerequisites (Typst, poppler), key setup, example
  session.
- **T10.3** Verify every AC has a test named after it; list any gaps.
- **T10.4 [USER]** The user fills the real `profile.yaml` including facts
  lists, and resolves the data inconsistencies in `requirements.md` section 9.
- **T10.5 [USER]** First real run on a real JD; the user reviews the diff,
  the PDF and the extracted text.

**Done when:** the user completes one real run they would actually send, and
the AC coverage list shows no missing criteria.

---

## Acceptance coverage map

| AC | First satisfied in |
|---|---|
| AC-1, AC-4 | M3 |
| AC-6, AC-8, AC-13 | M4 |
| AC-2, AC-3, AC-5 | M2 (logic), M7 (end to end) |
| AC-7 | M5 (fakes), M8 (real) |
| AC-9 | M6 |
| AC-10 | M4 (compose), M7 (end to end) |
| AC-11, AC-12 | M9 |

## Risks to watch

1. **Model output quality on the swapped bullet.** If validators reject too
   often, tighten the prompt and examples before loosening any validator.
2. **Free-tier model changes.** Treat any provider id as configuration and
   re-run the smoke script after changing it.
3. **One-page overflow.** If the fit loop fails often on real data, report it
   to the user; trimming content is their decision, not the agent's.
4. **Spike findings.** Any contradiction with `architecture.md` goes to the
   user before design changes.
