# ResumeSmith Agent Guide

This file is the repository-level operating guide for coding agents and
contributors. It applies to the entire repository. More specific `AGENTS.md`
files may be added later for subdirectories; the closest file wins.

## Start here

Navigate selectively so context stays focused on the task at hand:

1. Read [`CODE_MAP.md`](CODE_MAP.md) first to jump straight to the narrowest
   owning module and its paired tests.
2. Read [`ARCHITECTURE.md`](ARCHITECTURE.md) when changing boundaries, IPC or
   persistence contracts, trust boundaries, AI isolation, or data flows.
3. Read [`PRODUCT.md`](PRODUCT.md) when changing user-facing capabilities,
   personas, journeys, UX principles, or checking explicit non-goals.
4. Read [`README.md`](README.md) when changing setup, commands, privacy/storage
   disclosures, or supported platforms.

Do not read all top-level documents upfront for routine, localized code changes,
but always verify affected documents under the
[Documentation maintenance contract](#documentation-maintenance-contract) before
finishing.

## Context-window efficiency

Use these pragmatic guidelines to work efficiently within a ~264k token context
window while keeping clean design principles, cohesion, and domain boundaries
first:

- **Aim for ~20 KB (~500 lines) production modules, guided by cohesion—not as a
  hard cap.** File `view` tools truncate around 20 KB (`20,480` bytes), so
  keeping non-test `.ts`, `.tsx`, `.rs`, and `.css` modules near or under ~20 KB
  lets a single `view` read the whole file. Treat ~20 KB as a prompt to look for
  natural domain, hook, or subcomponent seams rather than re-accumulating
  monoliths—never split cohesive logic arbitrarily, scatter coupled invariants,
  or sacrifice sound architecture just to hit a byte limit.
- **Use `grep -n` + `view_range` on larger files.** Integration/E2E suites
  (`src/App*.test.tsx`, `src/model.test.ts`, `e2e/studio.spec.ts`) or any
  cohesive module that legitimately grows past 20 KB can be navigated cleanly by
  locating relevant symbols/blocks with `grep` and reading bounded line ranges.
- **Always scope `glob` and `grep` queries.** Some `glob` tools ignore
  `.gitignore`/`.ignore` (an unscoped `**/*` enumerates `node_modules` and
  `src-tauri/target`), whereas ripgrep (`grep`) honors `.ignore`. Scope file
  searches to `src/**`, `src-tauri/src/**`, or `e2e/**`, and pass narrow path or
  glob filters to `grep`.
- **Use quiet, targeted checks while iterating.** During edit-verify loops, run
  focused selectors (`npx vitest run src/model.test.ts --reporter=dot`,
  `cargo test -q --manifest-path src-tauri/Cargo.toml <test_name>`) or
  `npm run check:fast` (`tsc --noEmit` + dot-reporter Vitest + `cargo test -q`)
  instead of verbose full builds after every edit. Run the full required checks
  for the touched surface once implementation is ready.
- **Batch independent tool calls.** Combine independent `view`, `grep`, and
  `edit` calls into a single parallel turn rather than sequential turns.
- **Keep `.github/copilot-instructions.md` concise and non-redundant.** Both
  `.github/copilot-instructions.md` and `AGENTS.md` may be injected into agent
  context automatically. Keep `.github/copilot-instructions.md` as a compact
  invariant summary aligned with this file rather than duplicating detailed
  workflows across both files.

## Non-negotiable product constraints

- Keep resume data local. Do not add analytics, remote fonts, cloud persistence,
  or background uploads.
- Treat the browser build as an explicitly labeled preview with independent
  browser-local storage and no desktop AI provider connection.
- Require explicit consent for every AI request the app makes, naming every
  provider that receives the content. Exclude dedicated contact fields, treat all user and job-description text as untrusted, store cloud API
  keys only in the OS credential manager (`keyring`), and require review before
  applying a proposal.
- Never let AI invent work history, employers, dates, qualifications,
  responsibilities, achievements, or metrics.
- Keep the Copilot child process isolated. Do not give it tools, shell access,
  ambient project context, hooks, custom instructions, built-in MCP servers, or
  the developer's normal Copilot home.
- Keep the TypeScript schemas in `src/model/` (re-exported via `src/model.ts`)
  and the Rust types and validators in `src-tauri/src/contract.rs` and
  `src-tauri/src/validation.rs` aligned. They are the persistence and IPC
  contract.
- Reject malformed, oversized, unsupported, or mismatched data with a visible
  error. Never replace a corrupt workspace with an empty one.
- Generate PDFs and DOCX files locally as selectable, single-column text. Bundle
  fonts and licenses; do not reference remote font URLs.
- Keep every change ATS-friendly. Anything that can reach an exported resume must
  follow the [ATS-friendly output contract](#ats-friendly-output-contract).
- Preserve labeled controls, keyboard navigation, visible focus, reduced-motion
  support, and meaningful live status or alert messages.
- Do not broaden `src-tauri/capabilities/default.json` or the CSP without a
  documented, narrowly justified requirement.
- Do not commit resumes, exports, tokens, app data, generated bundles, test
  artifacts, or other personal data.

## ATS-friendly output contract

Applicant tracking systems (ATS) read the text of an exported file, not its
appearance. For every change, ask whether it can alter that text: fields,
formatting, templates, section order, import, AI-written wording, or the PDF and
DOCX builders. If it can:

- **Keep one reading order.** Extracted text must follow the visual order in a
  single column. Do not add tables, text boxes, side-by-side columns, or page
  headers and footers.
- **Keep content as text.** Never convey resume content only through an image,
  icon, color, or chart.
- **Keep PDF letters separate.** Leave font ligatures off (`liga: false` in
  `src/ResumeDocument.tsx`). A joined "ff" or "fi" looks correct and extracts
  correctly in pdf.js, but some parsers keep only its first letter.
- **Keep contact details plain.** They stay in the document body directly under
  the name, separated by `|`, with nothing between them but other contact
  details.
- **Use standard section headings** such as Summary, Experience, Education, and
  Skills for built-in sections.
- **Use the shared formatters** in the live preview, PDF, and DOCX alike:
  `formatPhoneNumber` for phone numbers (`(650) 555-0123`) and `formatYearMonth`
  for dates (`Jan 2024`). Add a shared helper for a new format instead of
  formatting in one surface.
- **Never guess.** Leave a value as typed when its format is ambiguous, such as a
  phone number from outside the US and Canada.
- **Keep highlights plain.** Text the app or its AI prompts write is single-line,
  with no Markdown, emoji, arrows, or decorative symbols. Emphasis such as bold
  key results is added only while drawing, through `splitKeyResults`, and must not
  change the extracted text.
- **Test the extracted text, not just the preview.** Cover PDF in the
  reading-order test in `e2e/studio.spec.ts` and DOCX with `extractDocxLines` in
  `src/model.test.ts`.

Do not claim that an export passes every ATS, and do not add an ATS score.

## Code formatting and analysis

Before finishing **any** code change, run both commands. Do not rely on the
commit hook or CI to find problems, because agents often stop before a commit:

```sh
npm run format:all # fix formatting and auto-fixable lint findings
npm run check:code # check every language; must pass
```

| Language               | Formatter        | Analysis                   | On commit         | In CI |
| ---------------------- | ---------------- | -------------------------- | ----------------- | ----- |
| TypeScript, JavaScript | Prettier         | ESLint, strict `tsc`       | Prettier, ESLint  | All   |
| CSS                    | Prettier         | Stylelint                  | Both              | All   |
| Rust                   | rustfmt          | Clippy, warnings as errors | rustfmt           | All   |
| Shell                  | Prettier         | ShellCheck                 | Both              | All   |
| PowerShell             | PSScriptAnalyzer | PSScriptAnalyzer           | Both (check only) | All   |
| TOML, YAML, JSON       | Prettier         | None                       | Prettier          | All   |
| Markdown, HTML         | Prettier         | None                       | Prettier          | All   |

- `tsc` and Clippy do not run on commit, so a commit that succeeds is not proof
  that `check:code` passes.
- `check:code` skips ShellCheck or PSScriptAnalyzer with a notice when it is not
  installed; CI always runs both. If you changed a script and saw that notice,
  say so in your report instead of calling the script checked.
- Fix findings instead of silencing them. Disabling a rule needs a comment that
  says why. Never commit with `--no-verify`.
- When adding a language, add its formatter and analysis to `check:code`, the
  `lint-staged` settings, CI, and this table in the same change.

## Change workflow

1. Use [`CODE_MAP.md`](CODE_MAP.md) to identify the narrowest owning module and
   read it directly.
2. Preserve the frontend/native contract when changing persisted or IPC data.
3. Add or update the smallest relevant test for behavior changes, iterating with
   targeted tests or `npm run check:fast`.
4. Check the change against the
   [ATS-friendly output contract](#ats-friendly-output-contract).
5. Before finishing, run the
   [formatting and analysis commands](#code-formatting-and-analysis) and the
   required checks for the changed surface:

| Change                                                                 | Required checks                                   |
| ---------------------------------------------------------------------- | ------------------------------------------------- |
| Any code or configuration                                              | `npm run format:all`, then `npm run check:code`   |
| Documentation only                                                     | `npm run format:check`                            |
| TypeScript, React, schemas, or browser behavior                        | `npm test` and `npm run build`                    |
| Browser user flows or PDF/DOCX import and export behavior              | `npm run test:e2e`                                |
| Rust, Tauri commands, persistence, export, or Copilot process behavior | `cargo test --manifest-path src-tauri/Cargo.toml` |

Automated tests must not authenticate with Copilot or make live Copilot
requests. Native Copilot tests use fake executables.

Keep the suites fast. Vitest runs files in parallel but the tests in one file in
order, so add app tests to the matching `src/App*.test.tsx` file and split one
that takes much longer than the others. In browser tests, scan with
`findViolations` from `e2e/axe.ts`, and use the native stub's `held` option with
`releaseHeld` instead of a long delay.

The single exception is the hand-run prompt check,
`RESUMESMITH_PROMPT_EVAL=1 npm run eval:prompts`. It sends up to 30 requests of
fictional text and uses the owner's Copilot allowance, so run it only when the
owner asks for that run. One opt-in covers one run; it never runs in CI or in
ordinary test commands, and it does not change the app's per-request consent.
Increase `SUITE_VERSION` in `src-tauri/src/tests_prompt_eval.rs` whenever its
cases or scoring change.

## Documentation maintenance contract

Documentation is a mandatory part of every code change—never a follow-up task,
and never skipped before committing or reporting work complete. Before finishing
or committing **any** change, audit all six documents below against your `git diff`
and update every document whose statements are affected:

| Document                          | Update when                                                                                                                              |
| --------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `README.md`                       | Setup, commands, user-visible features/checks, export format, privacy, storage, limitations, dependencies, or supported platforms change |
| `PRODUCT.md`                      | Product vision, target personas, competitive positioning, core user journeys, shipped capabilities, UX principles, or non-goals change   |
| `ARCHITECTURE.md`                 | A boundary, data flow, trust boundary, persistence/storage fallback, IPC command, schema/export invariant, or deployment shape changes   |
| `CODE_MAP.md`                     | Files, directories, entry points, commands, tests, generated artifacts, or module responsibilities change                                |
| `AGENTS.md`                       | Contributor workflow, required checks, repository-wide constraints, or documentation rules change                                        |
| `.github/copilot-instructions.md` | Always kept concise and aligned with `AGENTS.md` invariants and workflow rules                                                           |

Checklist before finishing or committing:

1. Check every added/renamed/removed file, Tauri IPC command, schema field,
   Quality Check, AI workflow, export rule, or storage key against the table above.
2. Update every affected document in the same commit as the code change.
3. Unchanged documentation is acceptable **only** after explicitly verifying
   each document has no stale claims. Code changes are incomplete while any
   affected documentation is stale.
