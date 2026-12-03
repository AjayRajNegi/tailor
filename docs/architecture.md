# Resume Tailor: Architecture

This document states **how** the system in `requirements.md` is built. It refers
to requirement IDs instead of restating them. If the two documents ever
disagree, `requirements.md` wins and this file should be fixed.

---

## 1. Principles

1. **Deterministic spine, narrow LLM steps.** The pipeline is fixed code. The
   model is called only for steps that need language judgment, each with a small
   input and a strict output schema. (NFR-6)
2. **The model proposes, code disposes.** Every model output is validated by
   code against the profile before the user ever sees it. Validators, not
   prompts, enforce the content rules. (CR-1 to CR-6)
3. **Grounding by identifier.** New content must cite fact IDs. Code checks the
   IDs exist and checks the text against the cited facts. (FR-5.4, FR-5.5)
4. **Providers are plug-ins.** Nothing outside `src/llm/` knows which model
   answered. (FR-10.4, NFR-5)
5. **The user is a stage in the pipeline.** Approval is a first-class step with
   its own data type, not an afterthought. (FR-6)

## 2. Stack

| Concern | Choice | Note |
|---|---|---|
| Language / runtime | TypeScript (strict), Node 20+ | |
| CLI framework | `commander` | Subcommands `run`, `letter`, `check-profile` |
| Schemas / validation | `zod` | Single source for types and runtime checks |
| Profile / config files | YAML via `yaml` | Human-edited |
| LLM client (primary) | `openai` npm package pointed at an OpenAI-compatible base URL | Used for NVIDIA |
| LLM client (fallback) | `@opencode-ai/sdk` (v2 client) | Used for opencode models |
| PDF engine | Typst (external binary) | Tagged PDF output, template + data file |
| PDF inspection | `pdftotext`, `pdfinfo` (poppler-utils) | Text-layer check and page count |
| Terminal UI | `@inquirer/prompts` + `picocolors` | Diff review and prompts |
| Tests | `vitest` | |

## 3. Context and data flow

```
                +----------------------+
 JD text -----> |  tailor run          |
                |                      |
 profile.yaml ->|  1 load + validate   |
 config.yaml -->|  2 analyse JD   (LLM)|
                |  3 experience guard  |
                |  4 choose lens  (LLM)|
                |  5 propose edits(LLM)|
                |  6 validate edits    |
                |  7 user approval     |
                |  8 compose data      |
                |  9 render + fit loop |
                | 10 text-layer check  |
                | 11 write run + log   |
                +----------+-----------+
                           |
          runs/<date_company_role>/  +  applications.csv
                           |
                +----------v-----------+
                |  tailor letter       |
                |  reads a run folder  |
                |  (LLM) -> validate   |
                |  -> approval -> PDF  |
                +----------------------+
```

LLM steps are 2, 4 and 5 (resume) and one step in the letter command. All other
steps are plain code.

## 4. Repository layout

```
resume-tailor/
  profile/
    profile.yaml            # master profile (gitignored)
  config.yaml               # models, thresholds, banned terms (secrets excluded)
  .env                      # NVIDIA_API_KEY (gitignored)
  runs/                     # output archive (gitignored)
  applications.csv          # log (gitignored)
  templates/
    resume.typ
    letter.typ
  fonts/                    # bundled font files for reproducible output
  prompts/
    analyse-jd.md
    choose-lens.md
    propose-edits.md
    write-letter.md
  src/
    cli.ts                  # command wiring only
    config.ts               # load + validate config.yaml / env
    schemas/
      profile.ts
      jd.ts
      edits.ts
      letter.ts
      run.ts
    profile/
      load.ts               # parse + validate profile
      facts.ts              # fact index: id -> text, project
    pipeline/
      run.ts                # orchestrates steps 1-11
      analyseJd.ts
      guard.ts
      chooseLens.ts
      proposeEdits.ts
      validateEdits.ts
      compose.ts            # profile + approved edits -> render data
      fit.ts                # page-fit loop
      approve.ts            # diff rendering + prompts
    letter/
      run.ts
      validateLetter.ts
    llm/
      types.ts              # Provider interface
      chain.ts              # ordered fallback + retry
      providers/
        openaiCompat.ts     # NVIDIA and any OpenAI-compatible endpoint
        opencode.ts         # opencode SDK provider
    render/
      typst.ts              # invoke binary, return PDF path
      inspect.ts            # pdfinfo / pdftotext wrappers
      textCheck.ts          # AC-4 checks
    records/
      runFolder.ts
      log.ts                # applications.csv append
    rules/
      banned.ts             # CR-1, CR-6 checks
  test/
    fixtures/               # sample profile, sample JDs, canned model outputs
```

## 5. Data model

All types are defined once as zod schemas in `src/schemas/` and inferred for
TypeScript. Shapes below are illustrative, not exhaustive.

### 5.1 Profile (`profile/profile.yaml`)

```ts
Profile {
  basics:     { name, email, phone, location, links: {label, url}[] }
  education:  { institution, degree, start, end, score }[]
  skills:     SkillGroup[]            // { group: string, items: Skill[] }
  experience: Experience[]            // frozen, rendered verbatim
  projects:   Project[]
  lenses:     Lens[]                  // exactly two
}

Skill      { name: string, aliases?: string[] }

Experience { id, title, company, start, end, bullets: string[] }

Project {
  id: string,
  name: string,
  start: string, end: string, status?: string,
  stack: string,
  bullets: { id: string, text: string }[],   // published bullets
  facts:   { id: string, text: string }[]    // user-written, grounding source
}

Lens {
  id: "fullstack" | "ai",
  headline: string,
  summary: string,                    // fixed text, no experience-year claim
  skillGroupOrder: string[],
  projectOrder: string[],
  sectionOrder: Section[]
}
```

Fact IDs are stable strings (`cnippet.f03`). Bullet IDs likewise
(`cnippet.b02`). IDs let diffs, logs and validators refer to content precisely.

### 5.2 JD analysis (`schemas/jd.ts`)

```ts
JdAnalysis {
  roleTitle: string,
  company: string | null,
  isInternship: boolean,
  requiredYears: number | null,
  requiredSkills:  { term: string, expanded?: string }[],   // JD wording
  preferredSkills: { term: string, expanded?: string }[],
}
```

### 5.3 Edit proposal (`schemas/edits.ts`)

```ts
EditProposal {
  lens: "fullstack" | "ai",
  lensReason: string,
  skillsToAdd: { group: string, term: string }[],
  projectEdits: {
    projectId: string,
    removeBulletId: string,
    newBullet: { text: string, sourceFactIds: string[] }
  }[],
  projectOrder: string[],
  skillGroupOrder: string[]
}
```

### 5.4 Run folder

```
runs/2026-12-03_acme_full-stack-intern/
  jd.txt
  jd-analysis.json
  proposal.json          # raw validated model proposal
  approved.json          # after user decisions (what actually shipped)
  render-data.json       # exact data given to Typst
  resume.pdf
  letter.pdf / letter.txt   # only after `tailor letter`
  meta.json              # model used, timings, checks passed
```

`applications.csv` columns: `date, company, role, lens, internship,
skills_added, model, run_folder`.

## 6. Pipeline: `tailor run`

Steps in order. "LLM" marks the only model calls.

1. **Load and validate.** Parse profile and config. Build an in-memory fact
   index. Fail fast on schema errors (FR-1.4).
2. **Analyse JD (LLM).** Input: JD text. Output: `JdAnalysis`. Missing company
   or title triggers a prompt (FR-2.2).
3. **Experience guard.** If `requiredYears` exceeds the configured threshold,
   warn and ask to continue (FR-4).
4. **Choose lens (LLM).** Input: `JdAnalysis` plus lens headlines and project
   names only. Output: lens id and one-line reason. Kept separate from step 5
   so the small model task stays small and fallback is cheap.
5. **Propose edits (LLM).** Input: JD analysis, chosen lens, skills, and for
   each project its bullets and facts. Output: `EditProposal`.
6. **Validate edits (code).** See section 8. Failures are fed back to the model
   as error messages for one retry per failing item, then the item is dropped
   (the profile's original content is kept for that item).
7. **Approval (code).** Render the diff, collect decisions (section 10).
8. **Compose (code).** Apply approved edits to a copy of the profile to produce
   `RenderData`. Apply lens ordering and internship tone rules (FR-5.8).
   Experience is copied verbatim (FR-5.9).
9. **Render and fit (code).** Typst compile, page count, shrink loop
   (section 9).
10. **Text-layer check (code).** Run `pdftotext`, apply AC-4 checks and the
    banned-terms scan on the extracted text (CR-6).
11. **Persist.** Write run folder, copy upload file with the fixed name
    (FR-7.4), append the log row (FR-8.2).

## 7. LLM layer

### 7.1 Provider type

A provider is a plain value (an object holding an id and a function), created by
a factory function from config. There are no classes. Expected failures are
returned as values, not thrown.

```ts
type Provider = {
  readonly id: string;                 // e.g. "nvidia/nemotron-3-ultra"
  readonly generate: <T>(args: {
    readonly system: string;
    readonly user: string;
    readonly schema: ZodType<T>;       // output contract
    readonly timeoutMs: number;
  }) => Promise<Result<T, LlmError>>;
};

type Result<T, E> =
  | { readonly ok: true;  readonly value: T }
  | { readonly ok: false; readonly error: E };

type LlmError =
  | { readonly tag: "RateLimited"; readonly retryAfterMs?: number }
  | { readonly tag: "Unavailable"; readonly detail: string }
  | { readonly tag: "InvalidOutput"; readonly detail: string }
  | { readonly tag: "Timeout" };
```

The chain branches on `error.tag`. `Result` is used for every expected failure
in the codebase (validation, model calls, rendering). Exceptions are reserved
for programmer errors.

### 7.2 Providers

- **`openaiCompat`**: HTTP chat-completions client for any OpenAI-compatible
  endpoint. Primary configuration uses NVIDIA:
  base URL `https://integrate.api.nvidia.com/v1`, model
  `nvidia/nemotron-3-ultra-550b-a55b`, key from `NVIDIA_API_KEY`.
  This is a reasoning model, so default timeout is generous (120 s or more).
  Request JSON, extract it from the reply, then validate with zod. Use the
  endpoint's native structured-output option only if testing shows it works;
  never depend on it.
- **`opencode`**: uses the opencode SDK v2 client against a running or spawned
  opencode server, requesting its `json_schema` output format, with a session
  that has tools disabled. Model ids come from config. Verify the current SDK
  surface against opencode's docs when implementing, since V1 and V2 docs
  differ.

### 7.3 Chain and retry (`llm/chain.ts`)

- Models are read from `config.yaml` as an ordered list.
- For one call: try model 1. On `InvalidOutput`, retry once with the zod
  error appended to the prompt. On `RateLimited`, wait with backoff and
  retry once. On `Unavailable`, `Timeout`, or a second failure, move to the
  next model.
- The id of the model that finally succeeded is returned with the result and
  stored in `meta.json` and the log (FR-10.3).
- If the list is exhausted, return an `AllModelsFailed` error value carrying the
  per-model reasons. The run stops and writes nothing marked complete
  (FR-10.5).
- A simple in-process limiter keeps requests under the free tier's per-minute
  cap.

### 7.4 Prompts

Prompts live as markdown files in `prompts/` and are loaded at runtime. They
contain instructions and examples only. They contain no rules that code also
enforces; the code is the authority. Prompt inputs use delimited sections so JD
text can never be confused with instructions. JD text is always treated as
data.

## 8. Validators (`pipeline/validateEdits.ts`, `rules/banned.ts`)

Pure functions with unit tests. They are the enforcement point for the content
rules.

| Check | Rule enforced |
|---|---|
| Lens id is one of the profile's lenses | FR-5.1 |
| Each added skill's `term` appears in the JD text (case-insensitive, matching either the term or its expanded form) | FR-5.2, AC-5 |
| Added skill is not already present in the profile skills | FR-5.2 |
| Exactly one remove and one add per project, and `removeBulletId` exists | FR-5.3 |
| `sourceFactIds` is non-empty and every ID exists in that project's facts | FR-5.4, AC-2 |
| Every number/percent/date/proper-noun-like token in `newBullet.text` also occurs in the cited facts or the project's published text | FR-5.5, CR-3 |
| `newBullet.text` length ≤ longest existing bullet in that project | FR-5.6 |
| Project and skill-group order lists are permutations of the profile's own | FR-5.7 |
| Banned-terms scan (default: `fresher`, years-of-experience patterns) over every generated string | CR-1, CR-6 |
| Experience, education and basics are not referenced by the proposal at all | CR-2, FR-5.9 |

The same banned-terms and numeric-token checks run again on the final extracted
PDF text as a last line of defense (step 10).

## 9. Rendering

### 9.1 Template and data

- `templates/resume.typ` reads a JSON data file written next to it in the run
  folder (`json("render-data.json")`). A file is used instead of a command-line
  argument to avoid argument-length limits.
- Single column, no tables, no icons, no colour. Contact line is plain text.
- Fonts are bundled in `fonts/` and passed with `--font-path` so output is
  identical across machines.
- Ligatures are disabled in the template, since fused glyphs can extract badly.
- Compile with a tagged-PDF standard flag (PDF/UA-1) so text carries real
  heading structure.

### 9.2 Fit loop (`pipeline/fit.ts`)

```
render -> pdfinfo pages
while pages > 1:
    step 1: shorten swapped bullets (LLM, one narrow call per bullet,
            same validators) -- at most one retry per bullet
    step 2: drop lowest-priority added skill (priority = JD required > preferred)
    step 3: tighten spacing within the template's defined minimum
    if all steps exhausted: fail with message (NFR-9)
```

Font size is never reduced below the template's minimum (FR-7.2).

### 9.3 Text-layer check (`render/textCheck.ts`)

Runs `pdftotext` and verifies the AC-4 conditions: name first, parseable email
and phone, section headings in order, dates adjacent to entries, no
ligature or private-use glyphs. Result is stored in `meta.json` and printed.

## 10. Approval UI (`pipeline/approve.ts`)

- Renders a colourised terminal diff built from `EditProposal`: lens, headline,
  added skills, and per project the removed bullet (red), the added bullet
  (green) and its source facts (dim).
- Decisions: approve all, toggle individual changes, or abort. Output is
  `ApprovedEdits`, which is the only input `compose` accepts.
- Rejected skills are remembered in `approved.json` and never re-added in
  the same run (CR-5).
- The letter command reuses the same component with a different diff shape.

## 11. Cover letter pipeline (`tailor letter`)

1. Resolve the run folder (argument or most recent). Load `jd.txt`,
   `jd-analysis.json`, `approved.json`, and the profile.
2. Build the grounding set: the approved resume's skills and bullets plus the
   facts of the projects used.
3. **Write letter (LLM).** Output schema: three paragraphs, each with
   `sourceFactIds`. With `--why`, that text is supplied as the paragraph-one
   driver. Without it, the prompt instructs paragraph one to lead with a
   named project from the grounding set.
4. **Validate (code).** Word count 200 to 300 total, exactly three paragraphs,
   source IDs valid, numeric-token check, banned-terms scan, no claims outside
   the grounding set.
5. Approval, then render `letter.typ` to PDF (single column, one page) and
   write the `.txt` copy. Both saved into the run folder.
6. Salutation and signature are filled by code from the profile and JD analysis,
   not generated.

## 12. Configuration and secrets

`config.yaml` (no secrets):

```yaml
models:
  - { provider: openaiCompat, id: "nvidia/nemotron-3-ultra-550b-a55b",
      baseUrl: "https://integrate.api.nvidia.com/v1", keyEnv: NVIDIA_API_KEY,
      timeoutMs: 120000, maxRequestsPerMinute: 30 }
  - { provider: opencode, id: "<an opencode model id>", timeoutMs: 120000 }
guard:
  maxRequiredYears: 2
banned:
  terms: ["fresher"]
  patterns: ["\\b\\d+\\+?\\s*(years?|yrs?)\\b"]
output:
  uploadFilename: "Ajay_Raj_Pratap_Singh_Resume.pdf"
```

`.env` holds `NVIDIA_API_KEY`. `.gitignore` covers `.env`, `profile/`, `runs/`,
`applications.csv`. The CLI prints, once per run, which providers will receive
JD and profile content (NFR-7).

## 13. Error handling

| Situation | Behaviour |
|---|---|
| Profile invalid | Stop at step 1, print zod path and message |
| `typst` or `pdftotext` not installed | Stop at startup with install hint |
| Model output invalid after retry | Fall through chain; drop failing item as last resort |
| All models fail | `AllModelsFailed`, no run folder marked complete |
| Cannot fit on one page | Fail with the list of what was tried |
| User aborts at approval | Save nothing as complete; leave a partial folder flagged `aborted` |

Run folders get a `status` field in `meta.json` (`complete`, `aborted`,
`failed`). Only `complete` runs are written to the log.

## 14. Testing

- **Unit:** every validator, banned-terms scan, diff builder, compose, CSV
  append, folder naming.
- **Golden:** fixed profile + fixed JD + canned model outputs produce an
  identical `render-data.json`.
- **Render:** compile the fixture and assert page count, then run the
  text-layer check.
- **Fault injection:** fake providers that return invalid JSON, hallucinated
  fact IDs, fabricated numbers, banned words, timeouts and rate limits. Each
  must hit the correct branch of section 7.3 and section 8.
- **Acceptance:** one test per AC in `requirements.md`, named by its ID.
- No test calls a real model. A separate manual smoke script does.

## 15. Implementation order (suggested)

1. Schemas, profile loader and fact index, with a fixture profile.
2. Validators and banned-terms rules, fully unit tested.
3. Typst template, render wrapper, page-count and text-layer checks, using a
   hard-coded `render-data.json`.
4. Compose step and fit loop without any model.
5. LLM layer: `openaiCompat` provider, chain, retry, fault-injection tests.
6. JD analysis, lens choice, edit proposal prompts wired to the pipeline.
7. Approval UI and run folders and log.
8. `opencode` fallback provider.
9. `tailor letter`.
10. Polish: error messages, README, `check-profile` command.

## 16. Code paradigm

The codebase is functional: modules export functions and types, data is plain
immutable objects validated by zod, and there are no classes. Side effects
(filesystem, network, child processes, terminal I/O) live only in thin edge
modules (`llm/providers/`, `render/`, `records/`, `pipeline/approve.ts`,
`cli.ts`). Everything else is pure and takes its dependencies (a `Provider`, a
clock, a file reader) as function arguments. The full coding rules are in
`AGENTS.md`.
