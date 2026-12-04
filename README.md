# tailor

A local command-line tool that tailors a one-page, ATS-parseable resume and an
optional cover letter to a pasted job description. Every claim comes from your
master profile; the tool never invents experience, metrics, dates, or skills.

The tool uses free-tier model access only. If the first configured model is
unavailable or returns unusable output, it falls through to the next model in
`config.yaml`.

## What it does

- `tailor run` analyses a job description, chooses a resume lens, proposes
  grounded edits, shows them for approval, renders `resume.pdf`, and appends a
  row to `applications.csv`.
- `tailor letter` writes a cover letter for a previous run, shows every
  paragraph and its source facts for approval, then writes `letter.pdf` and
  `letter.txt`.
- `tailor check-profile` validates `profile/profile.yaml` without calling a
  model.

## Prerequisites

- **Node.js 20 or newer** to run the built tool.
- **Bun** for installing dependencies, running scripts, and building.
- **Typst** to render PDFs.
- **Poppler** for `pdfinfo` and `pdftotext`.
- A free-tier model key. The default configuration uses NVIDIA's
  OpenAI-compatible endpoint. An `opencode` model can be used as a fallback.

Install the external tools on macOS:

```bash
brew install typst poppler
```

On Debian or Ubuntu:

```bash
sudo apt install poppler-utils
# Install Typst from https://typst.app/docs/installation/
```

The renderer ignores system fonts and only uses the files in `fonts/`. The
repository includes a bundled font. If Typst reports a missing font, add the
font file used by `templates/resume.typ` and `templates/letter.typ` to
`fonts/`.

## Setup

1. Install dependencies:

   ```bash
   bun install
   ```

2. Create `.env` in the repository root with your model key:

   ```bash
   NVIDIA_API_KEY=your_key_here
   ```

   `.env` is gitignored. Never commit API keys.

3. Fill in `profile/profile.yaml`. The profile is the only source of resume
   content. Each project needs published bullets and a facts list with stable
   fact ids such as `project.f01`.

4. Review `config.yaml`:

   - `models`: ordered provider list. The first working model is used.
     `keyEnv` names the environment variable that holds the API key.
   - `guard.maxRequiredYears`: the experience threshold that triggers the
     warning prompt.
   - `banned.terms` / `banned.patterns`: terms that must never appear in output.
   - `output.uploadFilename`: the fixed clean filename for the upload copy.

5. Validate the profile before your first run:

   ```bash
   bun index.ts check-profile
   ```

   To check a different file:

   ```bash
   bun index.ts check-profile path/to/profile.yaml
   ```

   The command exits with status `1` and names the exact problem when the
   profile is invalid.

## Example session

Paste a job description and press `Ctrl-D` when it is complete:

```bash
bun index.ts run
```

You can also pass a file:

```bash
bun index.ts run jd.txt
```

The tool prints the model providers that will receive the job description and
profile content, then:

1. analyses the JD;
2. chooses a lens and shows the reason;
3. proposes skills and bullet changes;
4. shows the approval diff with source fact ids.

At the approval prompt:

- `a` approves all changes;
- `t` toggles individual changes;
- `c` approves the current selection;
- `q` aborts without logging a complete run.

After approval it renders the PDF, checks the text layer, writes the upload
copy, and appends a row to `applications.csv`.

To write a cover letter for the most recent run:

```bash
bun index.ts letter
```

To explain why you want the role, pass `--why`:

```bash
bun index.ts letter --why "I want to work on developer tools that help teams ship faster"
```

To use a specific run folder:

```bash
bun index.ts letter runs/2026-01-15_acme_full-stack-engineer
```

## Output

Each completed run creates a folder under `runs/`, named
`YYYY-MM-DD_company_role`, containing:

- `jd.txt` and `jd-analysis.json`
- `proposal.json` and `approved.json`
- `render-data.json`
- `resume.pdf`
- the fixed upload copy named by `config.yaml`
- `meta.json`

After `tailor letter`, the same folder also contains:

- `letter.pdf`
- `letter.txt`

`applications.csv` has one row per completed run: date, company, role, lens,
internship flag, skills added, model used, and run folder.

## Privacy

The job description and profile content are sent only to the model providers
listed in `config.yaml`. The warning is printed at the start of every run.
`profile/`, `runs/`, `.env`, and `applications.csv` are gitignored.

## Development

```bash
bun install
npm run typecheck
npm run lint
npm run test
npm run build
npm run check
```

`npm run check` runs typecheck, lint, tests, and build.

The manual smoke script calls real configured models and is not part of
`npm test`:

```bash
bun test/manual/smoke.ts
```

It uses the fictional fixture profile and a fictional job description.
