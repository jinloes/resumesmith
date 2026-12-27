# ResumeSmith Architecture

ResumeSmith is a local-first resume studio with one React application running in
two environments:

- a Tauri 2 desktop webview backed by Rust commands; and
- an explicitly labeled browser preview backed by browser-local storage.

The environments share the UI and domain model but intentionally do not share
storage. Only the desktop application can connect to AI providers (isolated
GitHub Copilot CLI, OpenAI, Anthropic, Google Gemini, or local
OpenAI-compatible / Ollama endpoints).

## System context

```text
                         explicit reviewed request
                                    |
+-------------------+       +-------v--------+       +-------------------------------+
| React application | IPC   | Tauri/Rust     | ----> | Isolated Copilot CLI OR       |
| editor + preview  +------>+ command layer  |       | OS-keyring HTTP AI / Ollama   |
+---------+---------+       +---+---------+--+       +-------------------------------+
          |                     |         |
          | browser preview     |         | save dialog
          v                     v         v
   localStorage only       workspace.json PDF/DOCX/JSON export
```

The React application never receives filesystem paths, OS keyring API keys,
Copilot credentials, or direct process/network access. Rust exposes a small
command surface and validates data again at the native boundary.

## Layers and ownership

### Domain and contract

`src/model/` (re-exported through `src/model.ts` across `schemas.ts`, `ai.ts`,
`library.ts`, `analysis.ts`, and `jobs.ts`) is the frontend source of truth for
workspace, resume, Career Library, job-match, and AI proposal shapes. Strict Zod
schemas reject unknown fields and enforce size, count, ID, section-order, slug,
and selection invariants. Supporting pure domain modules handle dynamic keyword
extraction (`src/keywords.ts`), deterministic job scoring & Markdown reports
(`src/jobMatcher.ts`), deterministic quality checks (`src/audit.ts`), skill
evidence matching (`src/skillEvidence.ts`), and word-level diffs
(`src/diff.ts`).

Matching Serde types in `src-tauri/src/contract.rs` and validators in
`src-tauri/src/validation.rs` protect the native boundary. Persisted or IPC
shape changes must be made in both languages. The current workspace format is
version `2`; both frontend (`upgradeWorkspace`) and native
(`parse_workspace_bytes` in `src-tauri/src/storage.rs`) loaders strictly
validate and automatically upgrade legacy version-`1` workspaces and JSON
backups to version `2` without accepting unknown fields or unsupported versions.

Experience and project dates created by the editor use `YYYY-MM`; ongoing items
use `Present`. Preview, PDF, and DOCX render picker values—and automatically
normalize legacy named-month dates (such as `January 2011` → `Jan 2011`)—as
3-letter abbreviated month plus year for consistent ATS date formatting.

Phone numbers are stored as text. `formatPhoneNumber` in `src/model/analysis.ts`
turns US and Canada numbers into `(650) 555-0123`, with `+1` when a country code
was typed. Preview, PDF, and DOCX apply it when rendering, so resumes saved
earlier export correctly without a migration; the Phone field applies it on blur
and resume import applies it to the number it finds. Numbers from other countries
stay as typed.

### Application orchestration

`src/App.tsx` composes top-level UI state with focused hooks
(`src/hooks/useStudioAiWorkflows.ts` and `src/hooks/useResumeDocumentIo.ts`),
local UI preferences (`src/uiPreferences.ts`), and studio shell subcomponents
(`src/components/studio/*`): document management, Master Career Library sync
and tailored variant creation, JSON backup import/export, local PDF/DOCX resume
import review, PDF and DOCX generation, local quality audit display, bounded
per-resume undo/redo history, persisted studio theme/split-pane/zoom/sidebar
ergonomics (`Cmd/Ctrl+\` collapsible rail and full-height studio chrome), AI
provider setup, cancellable AI generation, selective proposal review, transient
APR answers/refinement, and stale-result checks. Production `.ts`, `.tsx`,
`.rs`, and `.css` modules are organized around cohesive domain boundaries—aiming
for ~20 KB as a pragmatic guideline rather than a rigid cap—so single file reads
typically capture complete module context.

Focused components remain controlled by `App`:

- `Editor` (and `src/components/editor/*`) emits updated resume values, inline
  APR coaching selections, and Career Library item sync actions.
- `CareerLibraryView` (and `CareerLibrarySectionCards`) manages canonical career
  items and builds tailored variants.
- `JobMatchesView` (with `JobMatchRow`, `JobMatchDetailPane`,
  `JobMatchesDrawers`, `JobLevelProfilePanel`, and `JobAggregatorKeysCard`)
  renders a full-height `100dvh` master-detail job triage workbench: compact
  search bar, progressive-disclosure setup drawers, paginated master list
  (25/page with keyboard nav and Save/Dismiss triage), editorial reader pane,
  Markdown report export, optional consented AI level deduction & deep fit, and
  handoff to `Tailor & Coach` as a new copy or an undoable in-place update.
  `useJobMatchesSession` is owned by `App`, so its state outlives the view.
- `StylePanel` emits template, accent, page-size (`a4` / `letter`), `textSize`, `boldResults`, density
  (`compact` / `standard` / `spacious`), and `sectionOrder` changes.
- `CopilotPanel` (`Tailor & Coach`, with `src/components/copilot/*`) switches
  between the `Coach`, `Tailor`, and `AI settings` views without calling native
  APIs itself. `CoachPanel` and `TailorPanel` each show one stage above a fixed
  `ActionBar`, which holds progress, errors, what is sent, and the next action.
  `useStudioAiWorkflows` owns the open view and a one-time focus request, so
  every route from Content, Quality checks, or Job matches can choose both.
- `StudioPreviewPane` switches between the live `ResumePreview` sheet (with
  advisory page-break markers and clickable external links), on-demand `PDF
proof` (exact `@react-pdf/renderer` pagination and page count), and `Compare`
  (`VariantCompareView`, word-level diffs against the Master Career Library or
  another resume variant).
- `ResumeDocument` is dynamically imported only for PDF export and on-demand PDF
  page proofing.
- `docxExport` (`src/docx/*`) and `resumeImport` (`src/import/*`) are
  dynamically imported only for DOCX export and PDF/DOCX import.

### Persistence

`useWorkspace` owns the persistence lifecycle:

1. Load through the platform adapter.
2. If no saved workspace exists, create a new in-memory workspace.
3. If saved data is corrupt, surface the error and do not initialize an empty
   replacement.
4. Debounce edits for 450 ms.
5. Serialize writes through a promise queue so an older slow write cannot
   replace a newer snapshot.
6. Surface save failures while retaining retry and backup actions.
7. Block browser/native close while unsaved changes remain.

The desktop backend stores `workspace.json` in Tauri's app data directory
(`app.resumesmith.desktop`, with a transparent read fallback to the legacy
`app.hireloom.desktop` directory when upgrading). It validates and writes
through a same-directory temporary file, syncs it, and atomically replaces the
destination. On Unix, app data directories and files are restricted to the
current user.

The browser preview uses `resumesmith.workspace.v1` in `localStorage` for resume
data (falling back to `hireloom.workspace.v1` on first read); non-sensitive
studio layout preferences (`theme`, `editorWidthPct`, `previewZoom`,
`sidebarCollapsed`, `aiPromoDismissed`) use `resumesmith.ui-prefs.v1` (falling
back to `hireloom.ui-prefs.v1`); non-sensitive job-search watchlist and filter
preferences use `resumesmith.job-finder.v1`.

`useJobMatchesSession` persists pasted jobs and saved search results separately
from the workspace: `job-shortlist.json` in the app data directory on desktop, or
`resumesmith.job-shortlist.v1` in the browser preview. Writes are serialized and
never start before a successful load, so an unreadable shortlist is reported
rather than overwritten. Unsaved search results and AI insights stay in memory;
insights are hidden once the resume content they were based on changes.

`useWorkspace` caches baseline serialized snapshots by object identity so UI
renders never re-serialize the workspace on every keystroke.

### Platform adapter and IPC

`src/platform.ts` is the only frontend module that chooses between Tauri and
browser behavior. Its desktop methods invoke:

| Command                            | Direction     | Result                                                                                                                                        |
| ---------------------------------- | ------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| `load_workspace`                   | Rust to React | Validated workspace or no saved file                                                                                                          |
| `save_workspace`                   | React to Rust | Atomically persisted workspace                                                                                                                |
| `load_job_shortlist`               | Rust to React | Validated saved/pasted jobs or no saved file                                                                                                  |
| `save_job_shortlist`               | React to Rust | Atomically persisted saved/pasted jobs (`job-shortlist.json`)                                                                                 |
| `export_document`                  | React to Rust | User-selected PDF/DOCX/JSON/Markdown save result                                                                                              |
| `copilot_status`                   | React to Rust | Local CLI availability and version detail                                                                                                     |
| `ai_provider_status`               | React to Rust | Active AI settings, CLI status, and keyring readiness                                                                                         |
| `save_ai_settings`                 | React to Rust | Validated provider/model/verifier settings (`ai-settings.json`)                                                                               |
| `set_provider_api_key`             | React to Rust | API key stored in OS credential manager (`keyring`)                                                                                           |
| `clear_provider_api_key`           | React to Rust | API key removed from OS credential manager                                                                                                    |
| `list_provider_models`             | React to Rust | Validated available model IDs for the configured AI provider                                                                                  |
| `copilot_login`                    | React to Rust | App-specific Copilot web login completion                                                                                                     |
| `cancel_ai_request`                | React to Rust | Immediate cancellation of in-flight CLI or HTTP AI work                                                                                       |
| `generate_resume`                  | React to Rust | Validated whole-resume proposal (+ optional grounding)                                                                                        |
| `generate_summary_options`         | React to Rust | Validated 3-angle summary proposal (+ optional grounding)                                                                                     |
| `generate_skill_groups`            | React to Rust | Validated ATS/recruiter skill groups, formatting suggestions, and relevance review                                                            |
| `tailor_experience_role`           | React to Rust | Validated single-role/project bullet proposal                                                                                                 |
| `suggest_bullet_cuts`              | React to Rust | Validated ranking of highlights to cut, with a reason for each                                                                                |
| `analyze_accomplishment`           | React to Rust | Validated, transient APR review for one bullet                                                                                                |
| `refine_accomplishment`            | React to Rust | Validated, transient answer- and feedback-bound rewrite                                                                                       |
| `structure_imported_resume`        | React to Rust | Consented, PII-redacted import section structure assist                                                                                       |
| `open_external_url`                | React to Rust | Opens a strictly validated `http(s)://` URL in the OS default browser                                                                         |
| `job_aggregator_status`            | React to Rust | OS Keychain / env readiness status for Adzuna and JSearch job-aggregator APIs                                                                 |
| `set_job_aggregator_credentials`   | React to Rust | Stores Adzuna App ID/Key or JSearch RapidAPI Key in the OS credential manager (`keyring`)                                                     |
| `clear_job_aggregator_credentials` | React to Rust | Removes Adzuna or JSearch credentials from the OS credential manager                                                                          |
| `search_public_jobs`               | React to Rust | Read-only allowlisted Adzuna, JSearch, Himalayas, Remotive, Arbeitnow, Apple/Amazon/Netflix/Atlassian, Workday & Greenhouse/Lever/Ashby fetch |
| `analyze_job_matches`              | React to Rust | Consented, PII-redacted AI deep-fit analysis for up to 5 selected job postings                                                                |
| `infer_job_search_profile`         | React to Rust | Consented, PII-redacted AI level deduction, company ladder equivalents, & queries                                                             |

Browser implementations provide local storage and browser downloads. AI methods
reject browser calls.

### PDF and DOCX generation, and local resume import

`ResumeDocument.tsx` uses `@react-pdf/renderer` and bundled Noto fonts. The PDF
path is local, produces selectable text with normalized external `http(s)`
hyperlinks (`basics.website`, `basics.github`, `project.url`,
`certification.url`), uses an ATS-clean single-column A4 or US Letter layout
with uppercase section headers and horizontal rules, an uninterrupted contact
block directly under the candidate name, comma-separated skills, no joined
letters (ligatures are off so every letter has its own text mapping), no page-number
footers, Compact/Standard/Spacious density presets, and intact pagination for
roles with up to 5 bullets (and 2-bullet lead-in protection for longer roles).
`ResumePreview.tsx` measures rendered page height to display advisory
page-break lines, while `StudioPreviewPane.tsx` offers an on-demand `PDF proof`
mode that renders the exact PDF blob in-studio and counts real `/Type /Page`
objects (`countPdfPages`).

`src/docxExport.ts` locally builds a single-column OpenXML `.docx` ZIP archive
honoring section order, categorized skills, external `w:hyperlink` relationships
(`word/_rels/document.xml.rels`), template font pairings, A4/US Letter
dimensions, and density margins without external network requests.

`boldResults` changes only how highlights are drawn. `splitKeyResults` in
`src/measuredResults.ts` splits a highlight into plain and bold parts that join
back into the exact stored text, and the preview, PDF, and DOCX all use it. The
stored highlight never contains formatting marks.

`src/resumeImport.ts` locally extracts selectable text from user-chosen `.pdf`
(using `pdfjs-dist` with a bundled `'self'` worker) and `.docx` (bounded ZIP
inflation + XML parsing) files up to 5 MB, mapping detected sections into a
validated `Resume` draft presented in a review dialog (with optional,
explicitly consented PII-redacted AI section cleanup on desktop) before adding
to the workspace. Import and that redaction share `phonePattern` in
`src/import/extractText.ts`, so a phone number import recognizes is also hidden
from the AI provider. It covers undivided US and Canada numbers and international
numbers that start with `+`.

### AI and provider boundary

AI is an opt-in editing aid, not an autonomous actor:

1. The UI requires consent for each request. In Coach and Tailor, one press of a
   send button is that consent: `SendButton` cannot be built without the sending
   line, which `describeRequest` derives from the same values as the request, and
   both name every recipient, including a second provider that checks facts. The
   button ignores held keys and any press within 500 ms of appearing or
   changing. Skill grouping, import cleanup, and job-match analysis keep a
   checkbox that clears after each request and when the recipients change. Active
   requests can be cancelled immediately via `cancel_ai_request`
   (`AiCancelFlag`) without blocking document navigation or tab switching. Only
   one request runs at a time. Opening another resume discards a pending rewrite,
   summary, role, skill-group, or cut answer; Coach results are saved with the
   highlight that asked for them.
2. Rust validates the resume or import lines before constructing a prompt.
3. Dedicated name, email, phone, location, website, GitHub, project/certification
   URLs, and resume title fields are omitted from prompt data.
4. The prompt labels all resume/job text as untrusted and forbids following
   embedded instructions or inventing facts.
5. Desktop users can select GitHub Copilot CLI, OpenAI, Anthropic, Google
   Gemini, or a local OpenAI-compatible/Ollama endpoint (`ai-settings.json`).
   Cloud API keys are stored only in the OS credential store (`keyring`) or read
   from standard environment variables—never persisted in `workspace.json` or
   exposed to the webview. Optional 2-model factual verification runs a second
   configured model over proposed bullets/summaries to label items `Supported`,
   `Inferred`, or `Unsupported`.
6. For GitHub Copilot CLI, Rust starts the CLI directly without a shell in a
   neutral app-owned working directory. It preserves the real OS home so the CLI
   can reach the system credential store, while `COPILOT_HOME`, `GH_CONFIG_DIR`,
   XDG paths, cache, and temporary storage remain app-owned.
7. Copilot CLI requests use the selected model (defaulting to `claude-sonnet-5.5`)
   with task-calibrated `--reasoning-effort` (`medium` for APR rubric analysis
   and cut suggestions; `low` for answer-guided refinement and proposals); unavailable model access
   is surfaced as a request failure with no silent fallback.
8. The app reads the CLI-owned JSON-with-comments configuration, preserves its
   existing settings, and atomically writes strict JSON with ResumeSmith's
   isolation controls enforced.
9. Hooks, memory, IDE auto-connect, tools, built-in MCPs, custom instructions,
   remote features, and auto-update are disabled for the CLI; HTTP provider
   calls use a shared bounded client with validated HTTPS (or loopback HTTP for
   Ollama) endpoints, response-byte caps, and cancellation polling.
10. CLI output uses JSON events, and Rust extracts only the final assistant text
    before applying the feature-specific response schema. This avoids the
    plain-text renderer changing JSON escape sequences.
11. Whole-resume and single-role prompts instruct 1-to-1 positional bullet
    preservation, general-polish fallback when `jobDescription` is empty, and
    bullet style rules aligned with the local quality checks (strong varied
    action verbs, implied first-person voice without pronouns, plain text with
    no leading bullet symbols, and concise 1–2 line targets without padding).
    The response must match a strict proposal schema and contain exactly the
    original experience and project IDs.
12. React validates the proposal again, displays word-level diffs with per-item
    `Include` toggles, rejects stale proposals, and applies only
    selected summary, experience bullets, and project bullets.

Cut suggestions split the work between AI and local code. Rust replaces entry IDs
and highlights with short keys (`e1.3`, `p2.1`), asks only for a ranking with a
reason per highlight, and maps the validated keys back to section, entry, and
position. Responses with unknown or repeated keys, blank or overlong reasons, or
more than 60 items are rejected. React keeps the resume as it was sent, picks how
many cuts to pre-tick with the local page estimate in `src/model/pdfLayout.ts`,
and drops an answer that arrives after another resume was opened. Applying never
edits the source: it adds a new resume without the ticked highlights.

Reviewing a highlight (APR analysis) uses the same isolation and generation lock
but a narrower contract. React keeps resume ID, entry ID (experience or project), and bullet
index as local correlation state. Rust receives and validates that target, sends
only the role/project context, the selected bullet, and an optional target
keyword as delimited untrusted prompt data, strictly validates the Action/Project/Result response, normalizes `null`,
blank, or unchanged optional rewrites to `None` before grounding verification,
and attaches the unchanged local target to the result. The result is transient.
React revalidates the echoed target and permits an explicit apply only while the
active resume, entry, role label, bullet index, and bullet text still match.
Changes to unsent fields do not stale it, and the single-bullet helper cannot
change adjacent bullets or other resume fields.

Rewriting a highlight (APR refinement) extends that transient contract without
changing persistence. React stores answer text by displayed question index, trims
and omits blanks, and requires at least one nonblank answer or tone feedback.
IPC carries the exact local target, the complete current question list for
correlation, an ordered subset of exact question/answer pairs, optional feedback,
and the AI's current wording when there is one. TypeScript and Rust reject
duplicate source or answered questions, unknown or reordered questions, unknown
fields, oversized values, mismatched target/pair echoes, and empty, unchanged, or
oversized rewrites. **Shorten** is the same command with no questions, a fixed
instruction as feedback, and the current short version when there is one.

Only the role, bullet, answered question/answer pairs, feedback, and current
wording enter the delimited untrusted prompt. IDs, question indexes, APR
status/feedback, the target keyword, contact fields, and other resume content
remain outside prompt data. The refinement prompt frames the single-bullet rewrite around APR (Action +
Project + Result) and instructs the model to omit unmeasured or negated Q&A
details cleanly while tightening confirmed Action and Project wording. The
command reuses the same generation lock, selected model, empty tool list, isolated
Copilot profile, JSON event transport, and process limits. Rust attaches the
unchanged target and submitted normalized answers after parsing; the platform
adapter revalidates both echoes.

`useCoachSessions` keeps one in-memory session per highlight for its review and
one for Shorten: target, step, answers, feedback, latest rewrite, and any
message. A request remembers its session ID, so a result, error, or cancellation
is saved there whichever highlight is open. A session is found again by resume,
entry, and exact text, so a moved highlight keeps its work and a neighbor never
inherits it. A highlight edited in place, or whose role changed, shows its review
as out of date. A repeat review replaces the old one only on success. Applied
wording is followed the same way, so editing it later does not make Coach offer
that highlight as the next one without a result.

The review's first wording and one latest rewrite stay separately reviewable and
are applied separately, one shown at a time. Answer or feedback changes stale
only the latest rewrite, and restoring the exact normalized values makes it fresh
again. Applying records a history entry whose ID the session keeps, so Coach
offers Undo only while that entry is the newest, and returns to the decision if
it is undone. Switching resumes keeps an open review visible but out of date;
deleting a resume removes its sessions and drops an answer still on its way.
None of this state is autosaved.

A result opens in place and moves focus to its stage heading, unless the person
is typing or working elsewhere. If the action bar for that request is not on
screen, `App` shows a notice with **Review** instead.

Copilot authentication and request data may be retained inside the app-specific
Copilot directory and processed under GitHub account policies. "Local-first"
does not describe the optional AI request itself.

## Important data flows

### Edit and autosave

```text
field change
  -> controlled component
  -> App.changeResume (updates updatedAt)
  -> useWorkspace.update
  -> 450 ms debounce
  -> platform.saveWorkspace
  -> Tauri save_workspace OR browser localStorage
  -> visible saved/error state
```

### Backup import

```text
user-selected JSON
  -> browser File API and 2 MB pre-check
  -> strict workspace parsing
  -> new IDs and timestamps for imported copies
  -> 50-resume limit
  -> append without replacing existing resumes
  -> normal autosave path
```

### PDF and DOCX export

```text
user action
  -> lazy import ResumeDocument OR docxExport
  -> local PDF or OpenXML DOCX blob
  -> platform.exportDocument (validated %PDF- or PK\x03\x04 header on desktop)
  -> native validated save dialog OR browser download
```

### PDF and DOCX resume import

```text
user-selected .pdf or .docx
  -> 5 MB pre-check + magic-byte verification
  -> lazy import resumeImport (bundled pdfjs worker OR bounded ZIP/XML inflate)
  -> heuristic section & field mapping + strict resumeSchema validation
  -> ImportReviewDialog (inspect stats/warnings, edit title)
  -> append as new resume without replacing existing work
```

### AI proposal

```text
press the named send button (consent for one request)
  -> platform.generateResume
  -> Rust validation and redacted prompt
  -> isolated Copilot CLI process
  -> capped strict JSON response validation
  -> frontend schema and ID validation
  -> visible proposal
  -> user review and explicit apply
  -> stale-source guard
  -> summary/bullets only + undo snapshot
```

### Highlight review (APR analysis)

```text
open one nonempty bullet
  -> show exact bullet + the line of what is sent
  -> press the named send button (consent for one request)
  -> platform.analyzeAccomplishment
  -> Rust target validation + isolated shared Copilot runner
  -> role, bullet, and optional target keyword in delimited untrusted prompt data
  -> strict APR response validation + local target echo
  -> saved to that highlight's session
  -> the first gap + ratings and factual questions
  -> stale-target guard
  -> optional explicit single-bullet rewrite + existing undo snapshot
```

### Highlight rewrite (APR refinement)

```text
answer displayed questions and/or set the tone
  -> trim answers and omit blanks in display order
  -> press the named send button (consent for one request)
  -> platform.refineAccomplishment
  -> Rust target + full-question-list + ordered-pair validation
  -> shared isolated runner with role, bullet, answered pairs, feedback, and current wording
  -> strict changed-rewrite parsing + local target/pair echo
  -> frontend echo validation + saved to that highlight's session
  -> rewrite beside the original and marked up on the live sheet (display only)
  -> exact target and submitted-answer freshness guards
  -> explicit single-bullet apply + undo snapshot
  -> next highlight without a measured result (sends nothing)
```

### Public ATS job search and match report

```text
search query + validated ATS slugs (no resume data sent)
  -> platform.searchPublicJobs
  -> Rust allowlisted HTTPS requests (Adzuna, JSearch, Himalayas, Remotive, Arbeitnow, Apple, Amazon, Netflix, Atlassian, Workday, Greenhouse, Lever, Ashby)
  -> bounded response read, HTML stripping, URL sanitization, dedup & filtering
  -> local deterministic scoring in src/jobMatcher.ts against chosen resume
  -> ranked UI report + Markdown (.md) export via export_document
  -> optional consented platform.analyzeJobMatches (redacted resume + top <=5 JDs)
  -> saved and pasted jobs persisted via platform.saveJobShortlist
  -> optional handoff into Studio Tailor & Coach (tailored copy or undoable in-place update)
```

## Trust boundaries and invariants

- **Imported files are untrusted.** Enforce byte limits before parsing and
  strict schemas afterward.
- **Renderer IPC is untrusted.** Native commands validate workspaces, resumes,
  export names/content, consent, and AI output.
- **Job descriptions, resume text, APR questions, and user answers are untrusted
  prompt data.** They cannot alter system instructions.
- **AI output is untrusted.** It cannot introduce fields or change factual
  records; exact entry identity and highlight counts are required for rewrite
  proposals, and only the separate verifier step can supply grounding results,
  while APR output is rebound to and revalidated against the exact local bullet
  target and refinement answer snapshot.
- **Filesystem choices belong to the user.** Exports use the native save dialog;
  the renderer does not choose arbitrary paths.
- **A missing workspace differs from a corrupt workspace.** Missing creates a
  new in-memory workspace; corrupt blocks loading.
- **Browser and desktop data are separate.** No implicit synchronization or
  migration occurs.
- **Public job-board responses are untrusted.** Rust queries only strict
  allowlisted HTTPS ATS/feed endpoints with validated company slugs (`1–80`
  alphanumeric/`-`/`_`/`.` characters), enforces a 32 MB response cap (with a
  Greenhouse metadata-only fallback) and 25 s timeout per source, strips
  HTML/scripts to plain text, restricts listing URLs to `http(s)://`, and never
  sends resume data during search.
- **Capabilities stay minimal.** The main window currently needs core defaults,
  event listening, and explicit window destruction only.

## Verification strategy

- Vitest covers domain invariants and React workflows with mocked platform APIs,
  including one request per press, the sending line matching the call, strict
  answer binding, sessions per highlight, staleness, failure preservation, and
  exact single-bullet application.
- Rust unit tests cover native validation, atomic writes, prompt redaction,
  process isolation flags, bounded execution, and malformed responses.
- Playwright exercises the browser adapter in Chromium and WebKit, including
  the no-AI coaching negative control, persistence, recovery,
  JSON/PDF/DOCX imports and exports, document management, automated WCAG 2.2 AA
  accessibility checks (`@axe-core/playwright` across light and dark studio
  themes), and ATS-relevant PDF heading, text-preservation, separate-letter, and
  single-column extraction-order checks. `e2e/coaching.spec.ts` stubs the native bridge to
  check that results arrive in view, that nothing moves while a request runs, and
  that every stage passes the accessibility checks.
- GitHub Actions runs frontend checks and native checks across macOS, Windows,
  and Linux. Automated tests never make live Copilot requests.
- `npm run eval:prompts` is a separate, opt-in check run by hand. It reuses the
  app's prompt builders, isolated Copilot runner, response parsers, and follow-up
  checks on fictional cases, then scores the answers with fixed rules. It works
  outside Tauri because the Copilot runner accepts its home and app-data
  directories directly. Only proposed resume text is scored for invented facts,
  and the job description never counts as evidence. Reports stay in the ignored
  `src-tauri/target/prompt-eval/` folder.
  Each run sends up to 30 live requests and uses the owner's Copilot allowance.
  It is the only exception to the rule above. The app's AI lock does not cover
  this separate process, so avoid AI requests in the app while it runs.

## Deliberate current limitations

- Native backend responsibilities are split across small single-crate modules
  under `src-tauri/src/` rather than separate workspace crates.
- There is no cloud account, synchronization, telemetry, cover-letter generator,
  or application tracker.
- PDF/DOCX import relies on selectable text and layout heuristics; scanned image
  PDFs are not OCR-processed.
- Keyword targeting and quality checks are deterministic local evaluations, not
  proprietary ATS scores.
- Distribution signing and notarization are not configured.
- Bundled fonts do not provide full CJK, emoji, or right-to-left layout support.

## Architecture change checklist

When changing a boundary or flow:

1. Update TypeScript and Rust contracts together.
2. Re-evaluate validation at every crossed trust boundary.
3. Keep desktop and browser behavior intentionally distinct.
4. Confirm Tauri permissions and CSP remain minimal.
5. Add tests at the lowest layer that proves the invariant.
6. Update this document, [`PRODUCT.md`](PRODUCT.md), [`CODE_MAP.md`](CODE_MAP.md),
   the relevant README sections, and repository instructions as required by
   [`AGENTS.md`](AGENTS.md).
