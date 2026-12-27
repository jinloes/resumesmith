# ResumeSmith

**Your experience, beautifully told.**

A local-first desktop resume studio built with Tauri 2, React, TypeScript, and
Rust. Create a thoughtful resume for each opportunity, optionally connect your
preferred AI provider to refine wording without invented facts, and export a
clean PDF or Word document without a watermark.

## Start the desktop app

Prerequisites: Node.js 22.22.2+ (24.15+ LTS recommended), npm, Rust stable, and the
[Tauri platform prerequisites](https://v2.tauri.app/start/prerequisites/).
macOS needs Xcode Command Line Tools; Windows needs the MSVC build tools and
WebView2; Linux needs WebKitGTK 4.1 and the other listed system packages.

```sh
npm install
npm run tauri dev
```

`npm run dev` starts a **browser preview** at `http://localhost:1420`. It has
separate browser-local storage, supports editing, local PDF/DOCX import and
downloads, PDF page proofing, and variant comparison, and cannot connect to
desktop AI providers. It does not read your desktop workspace.

## What's included

- Multiple resume documents with rename, duplicate, confirmed deletion, a local
  **Master Career Library** for spinning up role-tailored variants, and an
  in-studio **Compare** view showing word-level diffs against your Career
  Library or any other resume variant.
- Local **PDF and Word (`.docx`) resume import** into a reviewable draft before
  adding to your workspace—no cloud upload or automatic AI call (with optional
  consented PII-redacted AI section cleanup on desktop).
- Personal details including clickable portfolio/LinkedIn and GitHub URLs;
  summary; reorderable experience, **projects** (with clickable URLs),
  education (with optional **degree type** selector and **location**),
  **certifications** (with clickable credential URLs),
  a master **skills list** with **AI auto-grouping** into ATS/recruiter-friendly
  **categorized skill groups** (with formatting suggestions and relevance review,
  rendered instead of the flat list when present),
  **custom sections** (such as Volunteering or Awards), and configurable **section order**.
- A **Live sheet** preview with estimated page-break markers, an on-demand
  **PDF proof** mode rendering exact PDF pagination and page counts in-studio,
  **90% / 100% / 125% zoom**, click-to-jump section navigation, a collapsible
  navigation rail (`Ctrl/Cmd+\`), a resizable split-pane divider, persisted
  **light and dark studio themes** (while keeping the resume paper white),
  Editorial and Modern layouts, three accent colors, **A4 and US Letter** page
  sizes, and **Compact / Standard / Spacious** density controls, and
  **Small / Medium / Large** text (8–11 pt in the PDF).
- Collapsible editor cards, interactive removable skill chips, bounded
  multi-step **Undo / Redo** (`Ctrl/Cmd+Z` and `Ctrl/Cmd+Shift+Z`, including
  one-click recovery on deleted entries and AI rewrites), and local autosaving
  with visible failures, retries, and recovery backup export.
- Single-column, selectable-text **PDF** (with embedded fonts, live
  hyperlinks, uppercase section headers with dividers, uninterrupted contact
  block with US/Canada phone numbers written as `(650) 555-0123`, comma-separated
  skills, no page-number footers, and intact role pagination) and
  **Word (`.docx`)** (with live OpenXML hyperlinks) exports, plus one-click
  **LinkedIn plain-text highlight copy**.
- Optional **bold key results** in highlights (**Design → Key results**), such as
  `32%` or `1,400+`. Goals and small counts stay plain, and the exported text is
  the same either way.
- Workspace v2 JSON backups with automatic v1 migration on load and validated,
  non-destructive imports.
- Dynamic job-description keyword extraction with **Add skill / Coach a
  highlight / Skip / Restore** triage, plus deterministic local **Resume Quality Checks**
  across Completeness, Impact & Verbs, Formatting & Length, and Role Alignment
  (including degree credentials, concise headline, summary filler, skills that
  no role or project mentions, older-role depth, and unexpanded domain acronyms).
- A focused **Tailor & Coach** panel with three views. **Coach** takes one
  highlight at a time through a review, a few questions, and a rewrite that is
  marked up on the live resume before you accept it. **Tailor** rewords the whole
  resume, the summary, or one role or project, or suggests what to cut for
  length. **AI settings** supports isolated **GitHub Copilot CLI**, **OpenAI**,
  **Anthropic**, **Google Gemini** (with OS keychain API key storage), and local
  **Ollama / OpenAI-compatible** endpoints, plus optional **2-model factual
  grounding verification**. Every request needs its own press of a button that
  names who receives it, can be cancelled at once, and changes nothing until you
  accept the result.
- A local-first **Job matches** view that searches across all companies via
  **Adzuna**, **JSearch** (Google Jobs / LinkedIn / Indeed / Glassdoor, keys in
  OS Keychain), no-key feeds (**Himalayas**, **Remotive**, **Arbeitnow**), and
  optional direct company ATS/career portals (**Greenhouse**, **Lever**,
  **Ashby**, **Workday**, **Apple**, **Amazon**, **Netflix**, and **Atlassian**)
  on desktop—or scores pasted job descriptions in both desktop and browser preview—ranking roles locally against any resume with
  transparent keyword/title/level-fit breakdowns, local Levels.fyi-style
  company ladder equivalents, optional per-request consented **AI level & query
  deduction** and **AI deep-fit analysis**, downloadable **Markdown (`.md`)
  match reports**, a persistent shortlist of up to 100 saved and pasted jobs,
  and one-click handoff into **Tailor & Coach** as either a new tailored copy or
  an undoable update to the selected resume.
- Repository instructions for GitHub Copilot in `.github/copilot-instructions.md`.

Start with your own details, **upload an existing PDF or DOCX resume**, or click
**try a fictional example**. The example candidate, organizations, and work
history are demonstration content, not claims about a real person. The app opens
to a blank resume and never uploads an example or your content automatically.

## AI providers and GitHub Copilot

Open **Tailor & Coach → AI settings** in the desktop app to choose your AI
provider:

- **GitHub Copilot CLI** (`npm install -g @github/copilot`, then **Sign in with
  GitHub** inside ResumeSmith),
- **OpenAI**, **Anthropic**, or **Google Gemini** (API keys stored in your OS
  credential manager or read from standard environment variables—never written
  to `workspace.json`), or
- **Local Ollama / OpenAI-compatible** endpoints (such as `http://127.0.0.1:11434/v1`).

You can also enable **2-model factual verification** to have a second model
audit proposed bullets and summaries against your current resume, never the job
description (`Supported`, `Inferred`, or `Unsupported`). When that model comes
from a second provider, the button and the line above it name that provider too,
because it receives your resume facts and the suggestions. You can cancel any
in-flight AI request immediately without losing unsaved edits.

ResumeSmith uses a separate, app-specific Copilot configuration directory, so sign
in through ResumeSmith even if you already use Copilot for development. It does not
store an API key in the frontend or bundle the CLI. The app invokes the CLI from
Rust without a shell, sends the prompt through stdin, disables model tools,
custom instructions, hooks, built-in MCP servers, and remote session sharing,
and uses a neutral working directory instead of your projects. The subprocess
retains your real OS home only so the CLI can use the system credential store;
Copilot, GitHub CLI, cache, temporary, and working files remain redirected to
ResumeSmith-owned directories. Requests use the
model selected in **AI settings** (`claude-sonnet-5.5` by default) with
task-calibrated reasoning effort (`medium` for reviewing a highlight and `low`
for rewriting one and for whole-resume rewrites). If that model is
unavailable to the signed-in account or installed CLI, the request fails visibly
instead of silently switching models. Responses use the CLI's JSON event stream so quoted
feedback remains valid structured data. ResumeSmith also accepts the CLI's
commented JSON configuration format while preserving existing settings and
enforcing its isolation controls.

Under **Tailor**, choose what should change, optionally paste a job description,
and press the button, such as **Tailor with GitHub Copilot**. That press is your
consent for one request: the button names every recipient, and the line above it
lists what is sent. The AI proposes a summary and experience/project highlights
with inline word-level diffs and an **Include** toggle for each; it does not
modify employer names, project names, URLs, dates, education, certifications, or
skills. AI skill grouping, import cleanup, and job-match analysis ask for consent
with a checkbox instead.
**Review every claim before applying.** AI can still make mistakes or invent
details. Suggestions are never silently applied. CLI errors, expired login,
malformed output, and the three-minute timeout leave your resume unchanged.

**Coach** (and **Coach this highlight** in the editor) reviews one nonempty
experience or project highlight at a time using the Yale Office of Career
Strategy's Action + Project + Result (APR) method. Action identifies your
specific contribution, Project gives the meaningful work or problem context, and
Result describes supported impact (quantified only when your facts support it).
Each part is marked clear, partial, or missing, with feedback, an optional
fact-preserving rewrite, and up to five questions that can help you add missing
factual detail. When a highlight names no tools, the provider is asked to include
a question about which you used, and to use only tools you name. Check the
rewrite before applying it.

Pressing **Review with** your provider sends that highlight, its role, and a
target job keyword if you chose one. Resume and entry IDs and the highlight's
position stay on your device. If the highlight, its role, or the open resume
changes, the review is shown as out of date and cannot be used until you review
again.

Answer what you can, set the tone if you like, then press **Rewrite with** your
provider. That sends the highlight, its role, your nonblank answers with their
questions, any tone feedback, and the AI's current wording when there is one.
Feedback alone is enough. It does not send blank answers, IDs, the review's
ratings or feedback, your target keyword, contact fields, or other resume
content.

The rewrite appears beside your original and, struck out and underlined, on the
live resume. **Use this rewrite** changes only that highlight and can be undone.
The AI's first wording stays available under the latest rewrite and is applied
separately. Changing an answer marks the rewrite out of date until you restore
the answer or ask again. **Shorten (≤220)** makes one request for a shorter
version, separate from any review.

After you accept a rewrite, ResumeSmith offers the next highlight that has no
measured result. Moving between highlights never sends anything. Reviews,
answers, and rewrites are kept for each highlight until you use one or close the
app, and are not saved in the workspace. A cancelled or failed request keeps them all and
leaves the resume unchanged. AI coaching is unavailable in the browser preview.

## Privacy and storage

- No app analytics, remote fonts, cloud database, or background resume uploads.
- Desktop resumes live in `workspace.json` within Tauri's app data directory for
  `app.resumesmith.desktop`. On macOS this is typically
  `~/Library/Application Support/app.resumesmith.desktop/`.
- Resume files and JSON/PDF/DOCX exports are **not encrypted**. Use device
  encryption, protect backups, and avoid shared OS accounts.
- Browser previews use the `resumesmith.workspace.v1` localStorage key. Clearing
  browser data deletes that browser's workspace; export a backup first.
- **Job matches** sends only read-only HTTPS requests to allowlisted
  job-search endpoints (`api.adzuna.com`, `jsearch.p.rapidapi.com`,
  `himalayas.app`, `remotive.com`, `www.arbeitnow.com`, `jobs.apple.com`,
  `www.amazon.jobs`, `explore.jobs.netflix.net`, `www.atlassian.com`,
  `*.myworkdayjobs.com`, `boards-api.greenhouse.io`, `api.lever.co`,
  `api.ashbyhq.com`)—zero resume data
  leaves your device during search or deterministic scoring. Optional Adzuna and
  JSearch API keys are stored only in your OS credential manager (`keyring`),
  never in `workspace.json` or browser storage. You can also sync Adzuna,
  JSearch, and optional AI provider keys from a `ResumeSmith` 1Password vault
  into your OS keychain via `scripts/set-resumesmith-local-config.sh`
  (macOS/Linux) or `scripts/Set-ResumeSmithLocalConfig.ps1` (Windows). Non-sensitive
  watchlist slugs and search filters are saved locally in
  `resumesmith.job-finder.v1`. Saved and pasted jobs are stored unencrypted in
  `job-shortlist.json` beside `workspace.json` (or the
  `resumesmith.job-shortlist.v1` localStorage key in the browser preview) and
  are not included in workspace backups. Other search results are kept only
  until the app closes. Optional AI deep-fit analysis requires fresh
  per-request consent and sends only redacted resume facts (omitting contact
  fields and URLs) plus up to 5 selected job descriptions to your configured AI
  provider.
- Whole-resume AI requests send the summary, work history, projects (excluding
  project URLs), education, certifications (excluding credential URLs), skills,
  skill groups, professional headline, job description, any tone feedback you typed, and internal
  entry IDs to your configured AI provider.
  Cut suggestions send those same fields, with short temporary labels in place
  of internal IDs, plus any tone feedback you typed. The AI only ranks
  highlights and gives a reason for each; page counts are estimated on your
  device. The original resume never changes. A shorter copy keeps its Career
  Library links, so saving one of its roles or projects to the library replaces
  the longer list stored there.
  AI skill-grouping requests send only your skills list, professional headline,
  and job description to propose categorized groups, ATS formatting
  improvements, and relevance feedback (without inventing unstated skills). A
  highlight review sends only the selected highlight, its role, and a target
  keyword if you chose one. A rewrite sends the highlight and role, the nonblank
  displayed question/answer pairs, any tone feedback, and the AI's current
  wording when there is one. Dedicated name, email, phone, personal location,
  website, GitHub, project/certification URLs, review ratings, other resume
  fields, and local correlation IDs are excluded from both. **Anything you type into free
  text can still contain identifying information**; review and redact it yourself.
- Copilot authentication and session state use the app's `copilot` directory.
  The CLI may retain prompts and responses there, and GitHub processes the
  request according to your account's policies. Local-first does not mean
  offline AI or zero retention.
- Missing files create an empty workspace; corrupt files and unsupported
  versions block loading rather than being overwritten.

Use **Document actions → Back up workspace** or **My resumes → Back up all**.
Imports accept ResumeSmith version-1 and version-2 JSON backups up to 2 MB (upgrading
v1 backups automatically) and add new document copies rather than replacing
existing work. PDF and DOCX resume imports accept files up to 5 MB and parse
selectable text locally into a reviewable draft. Up to 50 resumes are supported.

## Development

Repository guides:

- [`AGENTS.md`](AGENTS.md) defines repository-wide constraints, required checks,
  and the documentation maintenance contract.
- [`PRODUCT.md`](PRODUCT.md) defines product vision, personas, positioning, core
  journeys, shipped capabilities, and explicit non-goals.
- [`ARCHITECTURE.md`](ARCHITECTURE.md) explains runtime boundaries, data flows,
  trust boundaries, and invariants.
- [`CODE_MAP.md`](CODE_MAP.md) maps files and common changes to their owning
  modules.

Shared IntelliJ IDEA/RustRover run configurations are committed under `.run/`,
prefixed with `ResumeSmith` so they stay identifiable in multi-project
workspaces. Use **ResumeSmith Browser Preview** for the isolated browser build,
**ResumeSmith Desktop App** for `tauri dev`, and the frontend, E2E, Rust test,
build, and **ResumeSmith Native Clippy** configurations for the matching checks
below. The IDE must have Node.js support and Rust installed.

```sh
npm run check:fast # quick typecheck + quiet unit & Rust tests while iterating
npm test
npm run build
npx playwright install chromium webkit
npm run test:e2e
npm run test:rust
npm run format:all # fix formatting and auto-fixable lint findings
npm run check:code # formatting, linting, and types for every language
```

`check:code` also checks the scripts in `scripts/` when
[ShellCheck](https://www.shellcheck.net/) and PowerShell 7 with the
`PSScriptAnalyzer` module are installed; otherwise it says which one it skipped.
A commit hook formats and lints staged files, and CI runs every check.

Set `PLAYWRIGHT_PORT` to run browser tests on another port when `1420` is
already in use, for example `PLAYWRIGHT_PORT=1422 npm run test:e2e`.

The browser suite covers real editing, persistence, corrupt storage, imports,
document management, exported PDF/DOCX content, and automated WCAG 2.2 AA
accessibility checks (`@axe-core/playwright`) in Chromium and WebKit. It also
checks ATS-relevant PDF compatibility: standard section headings, complete
selectable text, letters stored separately instead of joined (`ff`, `fi`), and
single-column extraction order. These checks do not claim
compatibility with every ATS or provide a hiring score. Frontend unit tests cover schemas, keyword boundaries, save failures, and AI
consent/review/undo, including answer binding and refinement staleness. Native
tests use fake CLI processes, including APR/refinement response and isolation
coverage; ordinary tests never authenticate or spend Copilot usage.

```sh
npm run tauri build
```

Platform bundles are written under `src-tauri/target/release/bundle/`.
Distribution signing and notarization are not configured. Build on each target
OS; the GitHub Actions workflow checks frontend and native code across macOS,
Windows, and Linux without creating a release.

For a faster local macOS bundle, use `npm run tauri build -- --debug --bundles app`.
The result is `src-tauri/target/debug/bundle/macos/ResumeSmith.app`. The PDF renderer
is intentionally lazy-loaded; Vite may warn about the size of that export-only
chunk.

Key code:

| Location                  | Responsibility                                                       |
| ------------------------- | -------------------------------------------------------------------- |
| `src/model/` (`model.ts`) | Validated Workspace v2, migration, Career Library, and AI contracts  |
| `src/audit.ts`            | Deterministic local resume quality checks                            |
| `src/keywords.ts`         | Dynamic job-description keyword extraction and phrase matching       |
| `src/skillEvidence.ts`    | Finds listed skills that no role or project mentions                 |
| `src/measuredResults.ts`  | Finds measured results in highlights, for checks and bold text       |
| `src/jobMatcher.ts`       | Local job-to-resume match scoring, manual JDs, & Markdown reports    |
| `src/diff.ts`             | Word-level diffing for selective AI proposal review                  |
| `src/resumeImport.ts`     | Lazy-loaded local PDF and DOCX resume text extraction and parsing    |
| `src/docxExport.ts`       | Lazy-loaded local single-column OpenXML (`.docx`) generation         |
| `src/useWorkspace.ts`     | Serialized autosaving and close protection                           |
| `src/hooks/`              | Studio AI workflows and document import/export orchestration         |
| `src/platform.ts`         | Desktop IPC and explicit browser-preview adapters                    |
| `src/components/`         | Editor, Career Library, preview, AI review, studio shell, and layout |
| `src/styles/` (`App.css`) | Studio layout, editor, preview, theme tokens, and accessibility CSS  |
| `src/ResumeDocument.tsx`  | Lazy-loaded, local PDF generation                                    |
| `src-tauri/src/`          | Modular native persistence, exports, and AI/Copilot boundaries       |

Documentation is part of implementation. Code changes must update the README for
affected setup or user behavior, the product guide for changed capabilities,
journeys, or non-goals, the architecture guide for changed boundaries or flows,
the code map for changed ownership or files, and `AGENTS.md` for changed
contributor rules. The full decision table is in
[`AGENTS.md`](AGENTS.md#documentation-maintenance-contract).

### Prompt quality check

One command is different: it sends fictional resume text through the real prompts
and scores the answers. Run it by hand before and after changing a prompt.

```sh
RESUMESMITH_PROMPT_EVAL=1 npm run eval:prompts
```

- It sends up to 30 requests, one at a time, using the desktop app's Copilot
  sign-in, models, and allowance. Without the variable it sends nothing.
- It never reads your resumes or saved jobs, and it never runs in CI.
- It needs GitHub Copilot as both the primary and verifier provider, and stops if
  `GH_TOKEN`, `GITHUB_TOKEN`, `GITHUB_ENTERPRISE_TOKEN`, or `GH_HOST` is set,
  because those could select another account.
- Avoid AI requests in the app while it runs.
- It checks for invented numbers, skills taken only from the job description,
  goals treated as results, weak first questions, changed highlight counts, wrong
  fact-checks, long summaries, and invalid responses. It exits with an error when
  a target is missed.
- Reports with every answer are saved in `src-tauri/target/prompt-eval/`, with the
  change since the last completed run that used the same models and cases.
  `cargo clean` deletes them.

Answers vary between runs, so repeat the check before trusting a small change.

## Boundaries of this version

This is a local-first studio and is not affiliated with GitHub. There is no
cover-letter generator, cloud sync, or application tracker yet. PDF and DOCX
imports extract selectable text locally without OCR; scanned image PDFs and
multi-column layouts may require manual cleanup after import. Keyword targeting
and quality checks are transparent local rules, **not a proprietary ATS score or
a hiring guarantee**. Dashed preview lines show estimated page breaks; the
exported PDF is the definitive paginated version.

Noto Sans and Noto Serif are bundled locally under the
[SIL Open Font License](src/assets/fonts/OFL.txt), from
[the Noto fonts project](https://github.com/notofonts/noto-fonts). These fonts cover
Latin, Greek, and Cyrillic; full CJK, emoji, and right-to-left layout support are
not provided by this MVP. The name ResumeSmith is a working project name; trademark
and domain availability have not been checked.

## License

ResumeSmith is licensed under the
[PolyForm Noncommercial License 1.0.0](LICENSE.md). Commercial use is not
permitted without a separate license from the licensor.
