# Resume Tailor: Requirements

This document states **what** the system must do and the rules it must obey.
It deliberately says nothing about **how** it is built. Design, libraries, file
layouts and data schemas live in `architecture.md`.

Requirement IDs (FR, NFR, AC) are stable so tests and commits can reference them.

---

## 1. Purpose

A personal command-line tool that takes a pasted job description (JD) and
produces a tailored, ATS-parseable, one-page resume PDF, plus an optional
tailored cover letter. The tool must raise the chance that the resume is found
and shortlisted by applicant tracking systems and job-portal search (Indeed
first, Naukri and company portals also), without ever inventing facts about the
user.

## 2. User and context

- Single user: the author of the master profile (a recent graduate applying to
  fresher and internship roles in Full-Stack and AI Integration).
- The user reads and approves every job before applying, so the user knows which
  skills they have. The user is the final verification step for every change.
- Most applications go through Indeed. Naukri and company career portals are
  secondary. The resume layout is the same for all platforms.
- The user has no paid LLM API subscription. Only free-tier model access is
  available.
- Runs locally from a terminal.

## 3. Scope

### In scope
1. Maintaining a master profile as the single source of truth.
2. `tailor` command: JD in, approved tailored resume PDF out.
3. `tailor letter` command: tailored cover letter for a previous run.
4. Per-run records and an application log.
5. Using free-tier models with automatic fallback between them.

### Out of scope (explicitly)
- Scraping or fetching JDs from URLs; browser extensions.
- Logging in to or automating Indeed, Naukri or any job portal.
- Generating text for portal profile fields (headline, key skills, summary).
- Drafting answers to portal screening questions.
- Multiple resume visual templates, colours or design variants.
- Multi-user support, web UI, accounts, hosting.
- Editing Experience entries.

## 4. Definitions

| Term | Meaning |
|---|---|
| Master profile | The user's complete, true data: contact, education, skills, experience, projects. The only source the system may draw facts from. |
| Facts list | Per project, a list of plain true statements written by the user. The only raw material allowed for new project bullets. |
| Published bullet | A bullet that appears on the user's standard resume for a project. |
| Lens | A predefined positioning of the resume. Two exist: **Full-Stack (with DevOps)** and **AI Integration**. |
| Run | One execution of `tailor` for one JD. |
| Diff | The summary of changes a run proposes relative to the master profile, shown for approval. |
| Tone: internship | A mode applied when the JD is for an internship. It is not a lens. |

## 5. Functional requirements

### 5.1 Master profile
- **FR-1.1** All resume content comes from the master profile. The system shall
  not read facts from anywhere else.
- **FR-1.2** Each project holds published bullets and a facts list. Each fact has
  a stable identifier so a bullet can be traced to the facts it came from.
- **FR-1.3** New projects (for example a future DevOps project) can be added by
  editing the profile only, with no change to the tool.
- **FR-1.4** The profile is validated on every run. Invalid or incomplete
  profiles stop the run with a message naming the problem.
- **FR-1.5** The profile defines the two lenses and what each one leads with.

### 5.2 Input
- **FR-2.1** The user supplies the JD by pasting text. Reading it from a file or
  standard input is also acceptable. No network fetching.
- **FR-2.2** If company name or role title cannot be determined from the JD,
  the system asks the user for them.

### 5.3 JD analysis
- **FR-3.1** From the JD the system determines: role title, company name (if
  present), required skills, preferred skills, stated experience requirement,
  and whether the role is an internship.
- **FR-3.2** Skills extracted from the JD are recorded with the JD's own wording.

### 5.4 Experience guard
- **FR-4.1** If the JD requires more experience than a fresher has (default
  threshold: more than 2 years required), the system warns the user and asks
  whether to continue. Continuing is allowed.
- **FR-4.2** The threshold is configurable.

### 5.5 Tailoring
- **FR-5.1** The system selects exactly one lens for the JD, and tells the user
  which one and why in one line.
- **FR-5.2** **Skills:** the system may add skills that appear in the JD to the
  Skills section, using the JD's exact wording and, where the JD uses an
  acronym, also the spelled-out form once. Added skills are listed in the diff.
- **FR-5.3** **Project bullets:** for each project shown, the system may remove
  exactly one published bullet and add exactly one new bullet tailored to the
  JD.
- **FR-5.4** Every new bullet shall be grounded in the project's facts list and
  shall name the fact identifiers it used. A bullet with no valid source is
  rejected.
- **FR-5.5** A new bullet shall not state any number, metric, date or proper
  name that is not present in its source facts or the project's published
  content.
- **FR-5.6** A new bullet shall not be longer than the longest existing bullet of
  that project.
- **FR-5.7** The system may reorder projects and skill groups by relevance to
  the JD and the chosen lens.
- **FR-5.8** In internship tone, the headline uses the JD's own role title and
  the Education section moves directly below the summary.
- **FR-5.9** Experience entries are always included, in reverse-chronological
  order, exactly as written in the profile. They are never rewritten.
- **FR-5.10** JD keywords that are legitimately supported by Experience content
  may be surfaced in the Skills section.

### 5.6 Approval
- **FR-6.1** Before any PDF is produced, the system shows the user a diff:
  skills added, bullet removed and bullet added per project (with source fact
  identifiers), lens chosen, headline used.
- **FR-6.2** The user can approve all, reject individual changes, or abort.
  Rejected changes fall back to the master profile content.
- **FR-6.3** Nothing is rendered or logged as "sent" without approval.

### 5.7 Resume output
- **FR-7.1** Output is a PDF of exactly one page.
- **FR-7.2** If content overflows one page, the system shortens only the swapped
  bullets first, then drops the lowest-priority added skills. It does not
  shrink fonts or margins below a defined minimum.
- **FR-7.3** After rendering, the system verifies the PDF text layer (see AC-4)
  and reports pass or fail.
- **FR-7.4** Alongside the dated archive copy, the system writes an upload copy
  with a fixed clean filename: `Ajay_Raj_Pratap_Singh_Resume.pdf`.

### 5.8 Records
- **FR-8.1** Each run saves a folder named `YYYY-MM-DD_company_role` containing:
  the pasted JD, the JD analysis, the approved diff, the tailored data, and the
  PDF.
- **FR-8.2** Each completed run appends one row to `applications.csv`: date,
  company, role, lens, internship flag, skills added, model used, run folder.
- **FR-8.3** Re-running for the same company and role creates a new folder and
  never overwrites an earlier one.

### 5.9 Cover letter
- **FR-9.1** `tailor letter` operates on an existing run (default: the most
  recent) and reuses its JD, lens, and approved skills and bullets.
- **FR-9.2** Optional `--why "<text>"`: the user's one-line reason for wanting
  the role. When given, the first paragraph is built around it. When absent, the
  letter opens with the most relevant project and contains no generic
  enthusiasm statement.
- **FR-9.3** The letter is 200 to 300 words in three short paragraphs: why this
  role, what the user has built that fits, a brief close.
- **FR-9.4** The letter is written only from the master profile and facts lists.
  Every claim is traced to its source and shown in an approval diff, as in
  FR-6.
- **FR-9.5** The letter is addressed "Dear Hiring Team," unless a name appears in
  the JD, and signed with the user's name only.
- **FR-9.6** Output is a one-page plain PDF and a `.txt` copy, saved in the run
  folder.

### 5.10 Models
- **FR-10.1** The system works with free-tier models only and shall not require
  a paid subscription.
- **FR-10.2** The system uses an ordered list of models. If the first is
  unavailable, rate-limited or repeatedly returns unusable output, it moves to
  the next without user action.
- **FR-10.3** The model that produced each run is recorded (FR-8.2).
- **FR-10.4** Replacing or reordering models is a configuration change, not a
  code change.
- **FR-10.5** If every model fails, the run stops with a clear message and
  leaves no partial output marked as complete.

## 6. Content rules (hard constraints)

These apply to every generated resume and letter and are never overridable
by the model.

- **CR-1** Never write the word "fresher" or any claim of years of experience
  (for example "2+ years"). Dates on entries are kept.
- **CR-2** Never alter education details, company names, job titles or dates.
- **CR-3** Never alter or invent metrics, counts or percentages.
- **CR-4** Never insert hidden text, white text, tiny text or any content not
  visible to a human reader.
- **CR-5** Never include a skill the user rejected in the approval step.
- **CR-6** The banned-terms list in CR-1 is configurable and checked on the final
  text of every output.

## 7. Non-functional requirements

- **NFR-1 ATS parseability.** The resume is a single column with standard
  section headings, no tables, images, icons, text boxes, headers or footers.
  Text extracts in correct reading order.
- **NFR-2 Appearance.** Plain and text-first. No colour accents.
- **NFR-3 Cost.** Zero monetary cost to run.
- **NFR-4 Speed.** A typical run, excluding time the user spends approving,
  completes in under 3 minutes.
- **NFR-5 Robustness to model churn.** Free models get retired or rate-limited.
  The system shall keep working after a model change with no code edits.
- **NFR-6 Determinism where possible.** Anything that does not need language
  judgment (layout, ordering rules, page-fit, validation, logging) behaves
  identically for identical inputs.
- **NFR-7 Privacy.** The profile and runs stay on the user's machine and are not
  committed to version control. The user is told that JD and profile content is
  sent to the configured model providers.
- **NFR-8 Transparency.** Every change relative to the master profile is visible
  to the user before output is produced.
- **NFR-9 Failure behavior.** Failures stop with a specific, actionable message.
  They never silently produce a degraded resume.
- **NFR-10 Portability.** Runs on the user's laptop with documented, free
  prerequisites.

## 8. Acceptance criteria

Each criterion is testable without judgment calls.

- **AC-1** Given a valid profile and a JD, `tailor` produces a PDF with exactly
  one page.
- **AC-2** Every new bullet in the diff lists at least one valid fact
  identifier; a bullet citing a nonexistent identifier is rejected.
- **AC-3** The final resume text contains none of the banned terms (CR-1, CR-6)
  and every metric, date and company name in it exists in the profile.
- **AC-4** Extracting the PDF's text produces: the user's name first, a contact
  line containing a readable email and phone, section headings in order, dates
  adjacent to their entries, and no ligature glyphs or stray symbols.
- **AC-5** Every skill added by the system appears in the JD text (case
  insensitive) and in the diff.
- **AC-6** Experience entries in the output are identical to the profile.
- **AC-7** With the first model made unavailable, a run still completes using
  the next model and records which one was used.
- **AC-8** Running twice for the same company and role yields two separate run
  folders and two log rows.
- **AC-9** A JD requiring 4+ years triggers the warning in FR-4.1.
- **AC-10** An internship JD yields a resume whose headline matches the JD's
  role title and whose Education section sits directly below the summary.
- **AC-11** `tailor letter` output is 200 to 300 words, signed with the user's
  name, with no banned terms, and every claim in it traces to a profile fact.
- **AC-12** With `--why`, the first paragraph contains the user's reasoning; without
  it, the first paragraph names a project from the profile.
- **AC-13** The upload copy filename is exactly `Ajay_Raj_Pratap_Singh_Resume.pdf`.

## 9. Prerequisites owned by the user

These are data tasks, not software tasks, but the system depends on them.

1. Write a facts list for each project: Cnippet, Ui.Cnippet, DesignAI, and
   the DevOps project when it exists.
2. Resolve inconsistencies in the current resume before they become the
   source of truth:
   - Cnippet and Ui.Cnippet both show "10.4K bookmarks" with different view
     counts. Confirm whether this is a copy error or a double count.
   - Ui.Cnippet is marked "Live" but has an end date of Oct 2026.
   - Stray double periods in two bullets.
   - Decide whether `xxxrated.in` stays in the (frozen) REDSAN entry.
3. Provide a free model API key (NVIDIA) and keep the opencode setup as a
   fallback.
