# AGENTS.md

Rules for any AI agent working in this repository. Read this file first, every
session.

## What this project is

A local CLI that tailors a one-page, ATS-parseable resume (and a cover letter)
to a pasted job description, using only facts from the user's master profile.

## Read before coding

1. `requirements.md`: what the system must do. Authoritative.
2. `architecture.md`: how it is built.
3. `implementation-plan.md`: the order of work and what "done" means.

Precedence on conflict: requirements > architecture > plan. If you find a
conflict or a gap, stop and ask the user. Do not resolve it silently and do not
edit these documents unless asked.

## Programming paradigm: functional, always

This is a hard rule for all code you write.

- **No classes.** No `class`, no `extends`, no `this`, no `new` on your own
  types. Use functions, plain objects and type aliases.
- **Data is plain and immutable.** Use `readonly` types. Never mutate arguments
  or shared state. Build new values with spread, `map`, `filter`, `reduce`.
  Avoid `let` unless a loop genuinely needs it; prefer expressions.
- **Pure by default.** A function's output depends only on its arguments. Keep
  side effects (filesystem, network, child processes, terminal I/O, clock,
  randomness) in thin edge modules: `src/llm/providers/`, `src/render/`,
  `src/records/`, `src/pipeline/approve.ts`, `src/cli.ts`.
- **Inject dependencies as arguments.** A pipeline step receives the provider,
  file reader, clock, etc. as parameters. No module-level singletons or hidden
  global state.
- **Errors are values.** Expected failures (invalid model output, validation
  failure, render failure, missing tool) return `Result<T, E>` with a tagged
  error. Throw only for programmer errors that should never happen.
- **Compose small functions.** One job per function. Build pipelines by
  composing functions, not by building objects with methods.
- **Factories, not constructors.** A provider is created by a function such as
  `makeOpenAiCompatProvider(config)` that returns a plain object.
- **Types come from zod schemas** (`z.infer`). No `any`; no unchecked casts.

Third-party libraries may use classes internally (for example a CLI or SDK
client). Wrap them at the edge so none of that leaks into the rest of the code.

## Content rules are enforced in code

The resume content rules (no invented facts, no banned terms, no changed
metrics, experience frozen) are enforced by validator functions, not by
prompts. Never rely on a prompt to uphold a rule that a validator can check.
Never weaken or bypass a validator to make a test or a model output pass.

## Working rules

- Work on one plan task at a time, in order. Do not start later milestones
  early.
- Write the tests before the code for validators and rules.
- Name tests after the requirement or acceptance criterion they cover
  (for example `AC-5: added skill must appear in JD`).
- Keep commits small, one task each, with the task ID in the message.
- Before saying a task is done, run `npm run check` (typecheck, lint, test,
  build) and report the result honestly.
- Do not add dependencies beyond those in `architecture.md` section 2 without
  stating the reason to the user first.
- Do not implement anything listed as out of scope in `requirements.md`.
- If something is ambiguous, ask one specific question rather than guessing.

## Data and secrets

- Never commit `.env`, `profile/`, `runs/`, or `applications.csv`.
- Committed fixtures must use a fictional person. Never copy the user's real
  resume data into tests, docs or examples.
- Never put API keys in code, logs or test output.
- Tests must never call a real model or the network. Use fake providers.
  Real-model checks belong only in the manual smoke script.

## Commands

Defined in plan task T0.2:

- `npm run typecheck`: TypeScript strict check
- `npm run lint`: lint, including the functional rules above
- `npm run test`: unit and acceptance tests
- `npm run build`: compile
- `npm run check`: all of the above

## When you are unsure it is allowed

Ask first if an action would: change a requirement, add a feature not in the
plan, touch the user's real profile data, delete files outside the task, or
send anything to an external service other than the configured model
providers.
