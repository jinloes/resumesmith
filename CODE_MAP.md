# ResumeSmith Code Map

This map answers "where does this behavior live?" Production `.ts`, `.tsx`,
`.rs`, and `.css` modules aim to stay near or under ~20 KB along natural domain
boundaries (as a pragmatic guideline, not a hard cap) so single `view` reads
rarely truncate. For architectural reasoning and trust boundaries, see
[`ARCHITECTURE.md`](ARCHITECTURE.md). Keep this file current when files or
responsibilities change.

## Runtime entry points

| Location                | Responsibility                                                                                                 |
| ----------------------- | -------------------------------------------------------------------------------------------------------------- |
| `index.html`            | Browser/Tauri webview HTML shell and application metadata                                                      |
| `src/main.tsx`          | React root and Strict Mode entry point                                                                         |
| `src/App.tsx`           | Top-level studio shell orchestration, document/history state, Career Library wiring, and hook/pane composition |
| `src-tauri/src/main.rs` | Native binary entry point; delegates to `resumesmith_lib::run`                                                 |
| `src-tauri/src/lib.rs`  | Tauri application builder, managed state, IPC command handlers, and module wiring                              |

## Frontend domain, hooks, and document I/O

| Location                            | Responsibility                                                                                                                                             |
| ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/model.ts`                      | Public domain barrel re-exporting all schemas, types, helpers, and builders from `src/model/*`                                                             |
| `src/model/schemas.ts`              | Zod Workspace v2 persistence schemas, v1→v2 upgrade, limits, resume/entry factories, and sample resume                                                     |
| `src/model/ai.ts`                   | AI provider settings/status, whole-resume & single-role proposals, APR review/refinement schemas, and target validators                                    |
| `src/model/library.ts`              | Master Career Library schemas, resume-to-library item synchronization, and tailored variant builder                                                        |
| `src/model/analysis.ts`             | Keyword triage helpers, phone formatting, URL normalization, exact PDF page counting, and filenames                                                        |
| `src/model/pdfLayout.ts`            | PDF type/spacing metrics shared by `ResumeDocument` and the render-free page-count estimate                                                                |
| `src/model/cuts.ts`                 | Cut-suggestion schema and validation, page-target pre-selection, highlight removal, and the shorter copy's title                                           |
| `src/model/jobs.ts`                 | Public ATS/job-feed Zod contracts, slug validation, starter ATS presets, saved-job shortlist schema, and `resumesmith.job-finder.v1` watchlist persistence |
| `src/jobMatcher.ts`                 | Deterministic local job-to-resume scorer (0–100 + tier + level fit), manual JD builder, Markdown match report, & JD handoff/tailored-copy title helpers    |
| `src/jobLevels.ts`                  | Local Levels.fyi-style company level ladder table, resume level estimator, posting level detector, and level-fit evaluator                                 |
| `src/keywords.ts`                   | Curated + dynamic job-description keyword extraction and phrase-boundary matching across all resume sections                                               |
| `src/audit.ts`                      | Deterministic local resume quality checks across Completeness, Impact & Verbs, Formatting & Length, and Role Alignment                                     |
| `src/skillEvidence.ts`              | Finds listed skills that no role, project, or custom section mentions, for the skills quality check                                                        |
| `src/measuredResults.ts`            | Finds measured results and goals in highlights, and splits out key results for bold text in the preview, PDF, and DOCX                                     |
| `src/diff.ts`                       | Bounded LCS word-level diffing for inline review of AI rewrites and variant comparison                                                                     |
| `src/uiPreferences.ts`              | Validated `localStorage` persistence (`resumesmith.ui-prefs.v1`) for theme, split width, zoom, and sidebar preferences                                     |
| `src/useWorkspace.ts`               | Initial load (with v1 upgrade), identity-cached dirty checks, serialized debounced autosave, and close protection                                          |
| `src/hooks/useStudioAiWorkflows.ts` | Studio AI provider status/settings/keys, the one-request-at-a-time lock and cancel, tailoring tasks and results, and which Tailor & Coach view is open     |
| `src/hooks/useCoachSessions.ts`     | In-memory coaching session per highlight: review, answers, rewrite, Shorten, apply/undo, staleness, and the live-sheet mark                                |
| `src/hooks/useStageFocus.ts`        | Starts each Coach/Tailor stage at its top and moves focus to its heading unless the person is typing or elsewhere                                          |
| `src/hooks/useResumeDocumentIo.ts`  | Lazy-loaded PDF/DOCX/JSON backup export and JSON/PDF/DOCX import (+ cancellable AI cleanup) workflow hook                                                  |
| `src/hooks/useJobMatchesSession.ts` | Job Matches state that outlives the view: persisted saved/pasted jobs, session results, filters, and AI insights                                           |
| `src/platform.ts`                   | Runtime adapter: validated Tauri IPC (including `cancel_ai_request`) on desktop and isolated `localStorage` in browser                                     |
| `src/ResumeDocument.tsx`            | Lazy-loaded React PDF document, embedded fonts, external `http(s)` links, A4/US Letter & density pagination (metrics from `src/model/pdfLayout.ts`)        |
| `src/docxExport.ts`                 | Lazy-loaded local single-column OpenXML (`.docx`) document, hyperlink relationship, & style builder                                                        |
| `src/linkedinExport.ts`             | Pure LinkedIn-friendly plain-text highlight formatter with 2,000-char Experience/Project limit checks (`linkedinExport.test.ts`)                           |
| `src/docx/zipArchive.ts`            | OpenXML run/hyperlink/paragraph XML serializers, `_rels/document.xml.rels`, XML sanitization, and local ZIP writer                                         |
| `src/resumeImport.ts`               | Lazy-loaded PDF/DOCX resume import orchestrator and optional AI-assisted section mapping redactor/merger                                                   |
| `src/import/extractText.ts`         | Local `.pdf` (`pdfjs-dist` `'self'` worker) and `.docx` (bounded ZIP/XML) line extraction, plus the phone pattern shared by import and AI redaction        |
| `src/import/parseSections.ts`       | Deterministic resume section heading detection, contact/URL extraction, and heuristic draft parser                                                         |
| `src/vite-env.d.ts`                 | Vite client type declarations                                                                                                                              |

## Frontend components and styles

| Location                                              | Responsibility                                                                                                                                                         |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/components/studio/StudioShellChrome.tsx`         | Collapsible studio navigation rail, dismissible AI promo, non-studio topbar, notices, and loading/fatal states                                                         |
| `src/components/studio/StudioDocumentToolbar.tsx`     | Document title, autosave/privacy badges, theme toggle, undo/redo, PDF/DOCX export, and overflow menu                                                                   |
| `src/components/studio/StudioEditPane.tsx`            | Studio tablist (`Content`, `Tailor & Coach`, `Design`) and the footer, which swaps to AI progress and Cancel outside Coach and Tailor                                  |
| `src/components/studio/StudioPreviewPane.tsx`         | Preview mode switcher (`Live sheet`, `PDF proof`, `Compare`), zoom controls, and Quality Checks bar                                                                    |
| `src/components/studio/VariantCompareView.tsx`        | Word-level diff sheet comparing the active resume against the Master Career Library or another variant                                                                 |
| `src/components/studio/ResumeLibraryView.tsx`         | "My resumes" document management grid (create, open, duplicate, delete, import, backup)                                                                                |
| `src/components/studio/StudioDialogs.tsx`             | Accessible modal dialogs for confirmed resume deletion, PDF/DOCX import review, and font license display                                                               |
| `src/components/CareerLibraryView.tsx`                | Master Career Library view and interactive tailored-resume variant builder                                                                                             |
| `src/components/JobMatchesView.tsx`                   | Full-height `100dvh` master-detail Job Matches workbench with sticky search bar, paginated triage list, drawers, and Markdown report export                            |
| `src/components/studio/JobMatchRow.tsx`               | Compact hairline-separated master-list job row with tabular match score, company/location metadata, level/track pills, and bookmark indicator                          |
| `src/components/studio/JobMatchDetailPane.tsx`        | Editorial right-hand job match reader with sticky actions (Tailor, Open listing, Save, Dismiss), skill split, AI deep fit, and formatted JD                            |
| `src/components/studio/JobMatchesDrawers.tsx`         | Progressive-disclosure drawers for Sources & API keys (feeds + company portals + scan status) and manual pasted job descriptions                                       |
| `src/components/studio/JobLevelProfilePanel.tsx`      | Target level selector, local Levels.fyi-style company ladder chips, and consented AI level/query deduction review panel                                                |
| `src/components/studio/JobAggregatorKeysCard.tsx`     | Collapsible OS Keychain credential panel for Adzuna and JSearch (RapidAPI) all-company job-aggregator APIs                                                             |
| `src/components/studio/CareerLibrarySectionCards.tsx` | Career Library canonical item cards for Experience, Projects, Education, Certifications, and Skill Groups                                                              |
| `src/components/Editor.tsx`                           | Top-level resume content editor (personal details, summary, section focus jumps, section composition)                                                                  |
| `src/components/editor/FieldPrimitives.tsx`           | Shared accessible `Field`, `MonthYearPicker`, `BulletListEditor`, and `MoveButtons` controls                                                                           |
| `src/components/editor/ExperienceSection.tsx`         | Collapsible Experience cards with inline Coach and Shorten buttons and Career Library sync                                                                             |
| `src/components/editor/ProjectsSection.tsx`           | Collapsible Projects cards with inline Coach and Shorten buttons and Career Library sync                                                                               |
| `src/components/editor/CredentialsSections.tsx`       | Collapsible Education (school, degree type, field, location, graduation) and Certifications editor sections                                                            |
| `src/components/editor/SkillsAndCustomSections.tsx`   | Master skills list chips/bulk editor, consented AI skill-group generation/review, editable Skill Groups, and Custom Sections                                           |
| `src/components/CopilotPanel.tsx`                     | Tailor & Coach shell: Coach, Tailor, and AI settings navigation, provider readiness, and keyword groups                                                                |
| `src/components/copilot/CoachPanel.tsx`               | Highlight picker, target keyword, stage selection, and action-bar content for Coach                                                                                    |
| `src/components/copilot/CoachStages.tsx`              | Coach stages (ready, shorten, working, answer, decide, done, out of date), tone fields, and the external AI tool copy/paste handoff                                    |
| `src/components/copilot/TailorPanel.tsx`              | Tailor tasks, inputs, results, and action-bar content                                                                                                                  |
| `src/components/copilot/ActionBar.tsx`                | Fixed bar for progress, errors, the sending line, and the next action, at a constant height                                                                            |
| `src/components/copilot/SendButton.tsx`               | Send button that requires its sending line, and the accidental-press guard                                                                                             |
| `src/components/copilot/coachModel.ts`                | Pure rules: highlight list and lookup, next highlight, review gap, recipients and sending lines, failures, notice rule, and mark-up (`coachModel.test.ts`)             |
| `src/components/copilot/ProposalPrimitives.tsx`       | Shared `WordDiffText` and `GroundingBadge` review primitives                                                                                                           |
| `src/components/copilot/ProviderConnectionCard.tsx`   | Collapsible AI provider/model/verifier settings, live provider model refresh, OS credential key controls, and Copilot CLI sign-in                                      |
| `src/components/copilot/KeywordTriageCard.tsx`        | Interactive job-description keyword chips (`Add skill`, `Coach a highlight`, `Skip`, `Restore`)                                                                        |
| `src/components/copilot/RewriteProposalsSection.tsx`  | Whole-resume, summary, and single-role results with `Include` toggles, summary choices, and `Select all` / `Keep all original`                                         |
| `src/components/copilot/CutSuggestionsSection.tsx`    | Page target and the reviewed tick list behind a shorter copy                                                                                                           |
| `src/components/copilot/aprAgentHandoff.ts`           | Pure builder/parser for privacy-safe APR external-agent prompts (`Q1`/`A1`) and multi-format pasted reply parsing (`aprAgentHandoff.test.ts`)                          |
| `src/components/ResumePreview.tsx`                    | Live on-screen resume preview honoring section order, page size, density, and measured page-break markers, with an optional display-only mark on the coached highlight |
| `src/components/StylePanel.tsx`                       | Template, accent, page-size (`A4` / `US Letter`), spacing density, text size, key results, and section-order controls                                                  |
| `src/App.css`                                         | CSS entry sheet importing the focused stylesheets under `src/styles/`                                                                                                  |
| `src/styles/base-and-editor.css`                      | Core tokens, studio shell baseline, buttons, form controls, and editor card styles                                                                                     |
| `src/styles/preview-and-copilot.css`                  | Resume paper preview, templates, shared AI result styles, and style-picker styles                                                                                      |
| `src/styles/library-and-v2.css`                       | Resume library, quality checks, word diffs, skill groups, Career Library, and import dialog styles                                                                     |
| `src/styles/theme-and-ai.css`                         | 100dvh studio viewport, WCAG 2.2 AA light/dark theme tokens, split-pane resizer, and AI provider UI                                                                    |
| `src/styles/studio-modes.css`                         | PDF page proof stage and variant diff comparison styles                                                                                                                |
| `src/styles/coach.css`                                | Coach and Tailor header, stages, action bar, and live-sheet mark                                                                                                       |
| `src/styles/job-matches.css`                          | Job Matches search controls, company ATS watchlist chips, ranked match cards, and AI deep-fit panel styles                                                             |

## Native backend

`src-tauri/src/` is organized into focused domain modules wired by `lib.rs`:

| Location                             | Responsibility                                                                                                                                                                                |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src-tauri/src/lib.rs`               | Tauri builder, `CopilotOperationLock`, `AiCancelFlag` (`cancel_ai_request`), IPC commands, and close/exit routing                                                                             |
| `src-tauri/src/contract.rs`          | Serde workspace/resume/Career Library/AI/APR/import DTOs, `AI_CANCELLED_MESSAGE`, v1→v2 upgrade types, and size/count constants                                                               |
| `src-tauri/src/validation.rs`        | Strict workspace, resume, Career Library, job shortlist, AI proposal, APR target/question/answer, and export byte validators                                                                  |
| `src-tauri/src/storage.rs`           | App-data `workspace.json`, `ai-settings.json`, & `job-shortlist.json` paths (with legacy `app.hireloom.desktop` read fallback), v1→v2 load parsing, atomic writes, and owner-only permissions |
| `src-tauri/src/copilot.rs`           | Isolated Copilot CLI paths, JSONC config enforcement, allowlisted env/args, ACP model discovery, cancellable process runner, and JSON event parser                                            |
| `src-tauri/src/job_sources.rs`       | Allowlisted Adzuna, JSearch, Himalayas, Remotive, Arbeitnow, Apple/Amazon/Netflix/Atlassian, Workday & Greenhouse/Lever/Ashby parallel HTTP fetcher & parsers                                 |
| `src-tauri/src/job_credentials.rs`   | OS Keychain (`keyring`) and environment-variable credential store for Adzuna and JSearch all-company job-aggregator APIs                                                                      |
| `src-tauri/src/providers.rs`         | `ProviderKind`, `AiSettings`, OS keyring `CredentialStore`, API-key resolution, and model/endpoint URL validation                                                                             |
| `src-tauri/src/provider_http.rs`     | Shared cancellable HTTP completion and `/models` discovery client for OpenAI, Anthropic, Google Gemini, and Ollama endpoints                                                                  |
| `src-tauri/src/prompts.rs`           | Redacted, delimited untrusted prompt builders for whole-resume, summary options, skill grouping, single-role, bullet cuts, APR, grounding verifier, and import mapping                        |
| `src-tauri/src/responses.rs`         | Strict JSON parsers/normalizers for whole-resume, summary options, skill grouping, single-role, bullet cuts, grounding verification, and resume import responses                              |
| `src-tauri/src/apr_responses.rs`     | Strict JSON parsers, unchanged-rewrite normalizers, and target/answer echo binders for APR analysis and refinement                                                                            |
| `src-tauri/src/workflows.rs`         | Provider dispatch (`dispatch_ai_prompt`) and end-to-end native AI + optional grounding-verifier orchestration                                                                                 |
| `src-tauri/src/tests_workspace.rs`   | Native unit tests for v2 validation, v1 migration, Career Library invariants, atomic saves, and PDF/DOCX export headers                                                                       |
| `src-tauri/src/tests_ai.rs`          | Native unit tests for Copilot CLI isolation, prompt PII/URL redaction, APR/refinement binding, timeouts, and error handling                                                                   |
| `src-tauri/src/tests_providers.rs`   | Native unit tests for multi-provider HTTP adapters, keyring storage, endpoint validation, grounding verifier, and import assist                                                               |
| `src-tauri/src/tests_jobs.rs`        | Native offline unit & mock-HTTP tests for ATS slug validation, 5 public job parsers, HTML stripping, URL sanitization, AI prompt PII redaction, & `.md` export checks                         |
| `src-tauri/src/tests_prompt_eval.rs` | Hand-run live prompt quality check (`npm run eval:prompts`): fictional cases, scoring rules, targets, and reports, plus offline tests of the check itself                                     |

Related native configuration:

| Location                              | Responsibility                                                          |
| ------------------------------------- | ----------------------------------------------------------------------- |
| `src-tauri/tauri.conf.json`           | Product metadata, window defaults, build hooks, CSP, and bundle targets |
| `src-tauri/capabilities/default.json` | Minimal main-window permissions                                         |
| `src-tauri/Cargo.toml`                | Rust crate metadata and dependencies                                    |
| `src-tauri/build.rs`                  | Tauri build integration                                                 |
| `src-tauri/icons/`                    | Desktop bundle icons                                                    |
| `src-tauri/Cargo.lock`                | Locked Rust dependency graph                                            |

## Assets

| Location                           | Responsibility                         |
| ---------------------------------- | -------------------------------------- |
| `src/assets/fonts/NotoSans-*.ttf`  | Bundled sans-serif PDF fonts           |
| `src/assets/fonts/NotoSerif-*.ttf` | Bundled serif PDF fonts                |
| `src/assets/fonts/OFL.txt`         | SIL Open Font License displayed in-app |
| `public/resumesmith.svg`           | Application logo and browser icon      |

## Tests

| Location                                                | Coverage                                                                                                                                                                                                                                                 |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/model.test.ts`                                     | Workspace v2 validation, v1→v2 migration, Career Library sync/variants, selective AI proposals, APR analysis/refinement contract, dynamic keywords, quality audit, word diffs, phone formatting, DOCX round-trip, and filenames                          |
| `src/jobMatcher.test.ts`                                | Deterministic local job scoring/ranking, ATS slug validation, manual JD sanitization, Markdown match report generation, UTF-8 byte-bounded handoff, AI report validation, and watchlist preference persistence                                           |
| `src/skillEvidence.test.ts`                             | Skill wording variants, lookalike words, and the skills-backed-by-experience check                                                                                                                                                                       |
| `src/measuredResults.test.ts`                           | Key result selection, unchanged text, and bold runs in DOCX                                                                                                                                                                                              |
| `src/App.test.tsx`                                      | Load/save failures, serialized saves, undo/redo, providers, keyword triage, quality checks, skill grouping, Career Library variants, and Job Matches                                                                                                     |
| `src/App.coaching.test.tsx`                             | Coaching sessions per highlight, stages, rewrites, Shorten, fact checks, staleness, and routes into Coach                                                                                                                                                |
| `src/App.coachingFailures.test.tsx`                     | Coaching errors, notices, sign-in, Cancel, import cleanup, and accidental presses                                                                                                                                                                        |
| `src/App.{tailoring,cuts,aiRequests}.test.tsx`          | Tailoring tasks, cut suggestions and shorter copies, and AI consent, cancellation, and late answers                                                                                                                                                      |
| `src/test/{appHarness,coachingHarness,mockPlatform}.ts` | Shared app, native mocks, per-test reset, and helpers for the `src/App.*` tests                                                                                                                                                                          |
| `src/test/setup.ts`                                     | Vitest DOM setup and cleanup                                                                                                                                                                                                                             |
| `src-tauri/src/tests_{workspace,ai,providers}.rs`       | Native validation, migration, atomic writes, isolated Copilot CLI, HTTP provider adapters, grounding verification, prompt redaction, and process bounds                                                                                                  |
| `e2e/studio.spec.ts`                                    | Browser editing, persistence, Projects/Categorized Skills/US Letter/Compact density, DOCX & PDF export, local PDF/DOCX resume import, `@axe-core/playwright` WCAG 2.2 AA scans, ATS PDF reading order and separate letters, corrupt data, and pagination |
| `e2e/coaching.spec.ts`                                  | Coach and Tailor with a stubbed native bridge (`e2e/nativeStub.ts`): results in view, stable layout, focus, accidental presses, overflow, and axe on every stage                                                                                         |
| `e2e/axe.ts`                                            | WCAG 2.2 AA page scan shared by the browser tests                                                                                                                                                                                                        |
| `e2e/quality-checks.spec.ts`                            | Skills check list, accessibility, and its route into Coach                                                                                                                                                                                               |
| `e2e/key-results.spec.ts`                               | Key results option, saved choice, and identical PDF text with bold on or off                                                                                                                                                                             |

## Tooling and automation

| Location                                                            | Responsibility                                                                                                                                                                  |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `package.json` / `package-lock.json`                                | JavaScript dependencies, full verification commands, the all-language `check:code` / `format:all`, low-noise `check:fast` / `*:quiet` runs, and the opt-in `eval:prompts` check |
| `vite.config.ts`                                                    | React/Vite build and fixed Tauri development server                                                                                                                             |
| `vitest.config.ts`                                                  | Frontend unit/component test configuration                                                                                                                                      |
| `playwright.config.ts`                                              | Chromium/WebKit browser tests and local Vite server                                                                                                                             |
| `tsconfig.json` / `tsconfig.node.json` / `e2e/tsconfig.json`        | Strict application, tooling, and browser-test TypeScript configuration                                                                                                          |
| `eslint.config.js` / `stylelint.config.js` / `.prettierrc.json`     | TypeScript/JavaScript lint, CSS lint, and shared formatter configuration                                                                                                        |
| `scripts/lint-scripts.js` / `scripts/PSScriptAnalyzerSettings.psd1` | ShellCheck and PSScriptAnalyzer runner (`npm run lint:scripts`) and PowerShell rules                                                                                            |
| `.husky/pre-commit`                                                 | Runs `lint-staged` (settings in `package.json`) on staged files                                                                                                                 |
| `.github/workflows/checks.yml`                                      | Frontend and cross-platform native CI                                                                                                                                           |
| `scripts/set-resumesmith-local-config.sh`                           | macOS/Linux 1Password (`ResumeSmith` vault) → OS Keychain/Secret Service credential sync & save                                                                                 |
| `scripts/Set-ResumeSmithLocalConfig.ps1`                            | Windows 1Password (`ResumeSmith` vault) → Windows Credential Manager (`keyring` v3) sync script                                                                                 |
| `PRODUCT.md`                                                        | Product vision, personas, positioning, core journeys, capabilities, and non-goals                                                                                               |
| `.github/copilot-instructions.md`                                   | Concise repository invariant summary aligned with `AGENTS.md`                                                                                                                   |
| `.run/*.run.xml`                                                    | Shared IntelliJ IDEA/RustRover development and check configurations                                                                                                             |
| `.ignore`                                                           | Ripgrep/code-search exclusions for lockfiles, build outputs, binary fonts, and icons                                                                                            |
| `.prettierignore`                                                   | Formatter exclusions                                                                                                                                                            |
| `.gitignore` / `src-tauri/.gitignore`                               | Generated and private-data exclusions                                                                                                                                           |
| `.vscode/extensions.json`                                           | Recommended editor extensions                                                                                                                                                   |

## Common change paths

| Goal                               | Start here                                                | Usually also inspect                                                               |
| ---------------------------------- | --------------------------------------------------------- | ---------------------------------------------------------------------------------- |
| Change resume fields or limits     | `src/model/schemas.ts`                                    | `src-tauri/src/{contract,validation}.rs`, editor section, preview, PDF/DOCX, tests |
| Change Career Library or variants  | `src/model/library.ts`, `CareerLibraryView.tsx`           | `CareerLibrarySectionCards.tsx`, `src-tauri/src/validation.rs`, tests              |
| Change autosave or recovery        | `src/useWorkspace.ts`                                     | `src/platform.ts`, `src/App.tsx`, frontend and E2E tests                           |
| Change desktop storage or exports  | `src-tauri/src/storage.rs`, `src-tauri/src/lib.rs`        | `src/platform.ts`, `src/hooks/useResumeDocumentIo.ts`, Tauri capabilities, tests   |
| Change PDF/DOCX import or export   | `src/import/*`, `src/docxExport.ts`, `ResumeDocument.tsx` | `src/docx/zipArchive.ts`, `src/hooks/useResumeDocumentIo.ts`, E2E tests            |
| Change browser preview behavior    | `src/platform.ts`                                         | `src/App.tsx`, Playwright tests, README privacy/storage text                       |
| Change AI prompt or proposal shape | `src-tauri/src/{prompts,responses,apr_responses}.rs`      | `src/model/ai.ts`, `useStudioAiWorkflows.ts`, `src/components/copilot/*`, tests    |
| Change AI providers or credentials | `src-tauri/src/{providers,provider_http,workflows}.rs`    | `ProviderConnectionCard.tsx`, `src/platform.ts`, `tests_providers.rs`              |
| Change editing UI                  | `src/components/Editor.tsx`, `src/components/editor/*`    | `StudioEditPane.tsx`, preview/PDF, accessibility and browser tests                 |
| Change visual templates or theme   | `StylePanel.tsx`, `ResumePreview.tsx`, `src/styles/*`     | `ResumeDocument.tsx`, `docxExport.ts`, PDF and axe E2E coverage                    |
| Add a Tauri command                | `src-tauri/src/lib.rs`                                    | `src/platform.ts`, capabilities, contract tests, architecture docs                 |
| Add a dependency or command        | Relevant manifest                                         | lockfile, CI workflow, README development steps                                    |
