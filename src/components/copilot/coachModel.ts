import { hasMeasuredResult, statesOnlyGoal } from "../../measuredResults";
import {
  projectRoleLabel,
  type AiSettings,
  type AprAnalysis,
  type AprTarget,
  type ProposalSelection,
  type ProviderKind,
  type Resume,
} from "../../model";

export type CoachKind = "review" | "shorten";
export type CoachStep = "ready" | "answer" | "decide" | "done";
export type TailorTask = "resume" | "summary" | "role" | "length";

export type Highlight = {
  section: "experience" | "projects";
  entryId: string;
  entryLabel: string;
  /** Role as it is sent and validated, which can be blank. */
  role: string;
  bulletIndex: number;
  text: string;
  /** Position among this entry's nonblank highlights. */
  position: number;
  total: number;
};

/** Every nonblank highlight, experience first, in resume order. */
export function listHighlights(resume: Resume): Highlight[] {
  const collect = (
    section: Highlight["section"],
    entryId: string,
    entryLabel: string,
    role: string,
    bullets: string[],
  ): Highlight[] => {
    const written = bullets
      .map((text, bulletIndex) => ({ text, bulletIndex }))
      .filter(({ text }) => text.trim());
    return written.map(({ text, bulletIndex }, index) => ({
      section,
      entryId,
      entryLabel,
      role,
      bulletIndex,
      text,
      position: index + 1,
      total: written.length,
    }));
  };
  return [
    ...resume.experience.flatMap((entry) =>
      collect(
        "experience",
        entry.id,
        entry.role.trim() || "Untitled role",
        entry.role,
        entry.bullets,
      ),
    ),
    ...resume.projects.flatMap((project) =>
      collect(
        "projects",
        project.id,
        project.name.trim() || "Untitled project",
        projectRoleLabel(project),
        project.bullets,
      ),
    ),
  ];
}

export function highlightTarget(
  resume: Resume,
  highlight: Highlight,
): AprTarget {
  return {
    resumeId: resume.id,
    experienceId: highlight.entryId,
    bulletIndex: highlight.bulletIndex,
    role: highlight.role,
    bullet: highlight.text,
  };
}

/** A coached highlight and where it is now, updated on every resume change. */
export type TrackedHighlight = {
  /** The highlight as it was reviewed. Only its position is kept up to date. */
  target: AprTarget;
  /** The entry's bullets when the highlight was last found, blanks included. */
  bullets: string[];
  /** Its wording now, or null once it was removed. */
  currentText: string | null;
  /** Where it was when it last had text, once it has been cleared or removed. */
  written?: { bullets: string[]; bulletIndex: number };
};

function findEntry(
  target: AprTarget,
  resume: Resume,
): { role: string; bullets: string[] } | null {
  const experience = resume.experience.find(
    ({ id }) => id === target.experienceId,
  );
  if (experience) return experience;
  const project = resume.projects.find(({ id }) => id === target.experienceId);
  return project
    ? { role: projectRoleLabel(project), bullets: project.bullets }
    : null;
}

/** The role a request about this highlight would send. */
export const roleOf = (target: AprTarget, resume: Resume) =>
  findEntry(target, resume)?.role;

const isBlank = (text: string) => !text.trim();
const isSameList = (one: string[], other: string[]) =>
  one.length === other.length &&
  one.every((text, index) => text === other[index]);

/**
 * Where a row went in one edit, or null when it was removed or cannot be told
 * apart from one that was. Rows match by position around the edit, because two
 * empty rows have the same text.
 */
function followRow(
  before: string[],
  after: string[],
  row: number,
): number | null {
  const shorter = Math.min(before.length, after.length);
  let start = 0;
  while (start < shorter && before[start] === after[start]) start += 1;
  let kept = 0;
  while (
    kept < shorter - start &&
    before[before.length - 1 - kept] === after[after.length - 1 - kept]
  ) {
    kept += 1;
  }
  const end = before.length - kept;
  const shift = after.length - before.length;
  if (shift === 0 && end - start <= 1) return row;
  if (
    shift < 0 &&
    before
      .slice(Math.min(row, start), Math.max(row + 1, end))
      .every((text) => isBlank(text))
  ) {
    return null;
  }
  if (row < start) return row;
  if (row >= end) return row + shift;
  // Rows outside the edit are other highlights, even with the same text.
  const moved = after
    .flatMap((text, index) =>
      text === before[row] && index >= start && index < after.length - kept
        ? [index]
        : [],
    )
    .sort((one, other) => Math.abs(one - row) - Math.abs(other - row));
  return moved[0] ?? (shift === 0 ? row : null);
}

/** Follows a highlight by its row, or back to where it last had text. */
function followWritten(item: TrackedHighlight, after: string[]) {
  const { bullets, currentText } = item;
  const { bulletIndex } = item.target;
  const written = currentText?.trim() ? { bullets, bulletIndex } : item.written;
  let followed: number | null = null;
  if (currentText !== null) followed = followRow(bullets, after, bulletIndex);
  else if (written && isSameList(after, written.bullets)) {
    followed = written.bulletIndex;
  }
  return { followed, written };
}

/**
 * The row that holds a highlight's reviewed text, or null when only copies of it
 * do. Copies are other highlights that already had the same words.
 */
function findReviewed(
  { target, bullets: before }: TrackedHighlight,
  after: string[],
  followed: number | null,
): number | null {
  const rowsWithText = (bullets: string[]) =>
    bullets.flatMap((text, row) => (text === target.bullet ? [row] : []));
  const rows = rowsWithText(after);
  const copies = rowsWithText(before).filter(
    (row) => row !== target.bulletIndex,
  );
  if (rows.length <= copies.length) return null;
  if (followed !== null && rows.includes(followed)) return followed;
  const taken = copies.map((row) => followRow(before, after, row));
  return rows.find((row) => !taken.includes(row)) ?? rows[0];
}

/**
 * Follows a highlight through one resume change. Its reviewed text wins, so Undo
 * brings it back. Otherwise its row is followed, and only a change that kept the
 * number of highlights counts as an edit in place. Once removed without that
 * text, it comes back only when Undo restores the whole list as it was when the
 * highlight last had text, so a neighbor never inherits its review.
 */
export function followHighlight<T extends TrackedHighlight>(
  item: T,
  resume: Resume,
): T {
  if (resume.id !== item.target.resumeId) return item;
  const { target, currentText } = item;
  const bullets = findEntry(target, resume)?.bullets ?? [];
  const { followed, written } = followWritten(item, bullets);
  const row = findReviewed(item, bullets, followed) ?? followed;
  if (row === null || bullets[row] === undefined) {
    return currentText === null
      ? item
      : { ...item, currentText: null, written };
  }
  if (
    row === target.bulletIndex &&
    bullets[row] === currentText &&
    isSameList(bullets, item.bullets)
  ) {
    return item;
  }
  return {
    ...item,
    written,
    currentText: bullets[row],
    bullets,
    target: { ...target, bulletIndex: row },
  };
}

export type HighlightLocation =
  | { state: "current" | "changed"; bulletIndex: number }
  | { state: "otherResume" | "gone" };

export function locateHighlight(
  item: TrackedHighlight,
  resume: Resume,
): HighlightLocation {
  if (resume.id !== item.target.resumeId) return { state: "otherResume" };
  const { target, currentText } = followHighlight(item, resume);
  if (!currentText?.trim()) return { state: "gone" };
  const isCurrent =
    currentText === target.bullet &&
    findEntry(target, resume)?.role === target.role;
  return {
    state: isCurrent ? "current" : "changed",
    bulletIndex: target.bulletIndex,
  };
}

/** Starts tracking a highlight as it is now. */
export function trackHighlight(
  resume: Resume,
  highlight: Highlight,
): TrackedHighlight {
  const target = highlightTarget(resume, highlight);
  return {
    target,
    bullets: findEntry(target, resume)?.bullets ?? [],
    currentText: highlight.text,
  };
}

/** Wording the coach put in the resume, followed so a later edit still counts. */
export type AppliedHighlight = TrackedHighlight & {
  before: string;
  /** False once undone, until Redo puts the same wording back. */
  active: boolean;
};

/**
 * Follows applied wording by its row alone, because other highlights can have
 * the same words. Once removed, it comes back only when Undo restores the whole
 * list as it was when the highlight last had text.
 */
export function followApplied(
  item: AppliedHighlight,
  resume: Resume,
): AppliedHighlight {
  if (resume.id !== item.target.resumeId) return item;
  const { target } = item;
  const bullets = findEntry(target, resume)?.bullets ?? [];
  const { followed: row, written } = followWritten(item, bullets);
  if (row === null) return { ...item, currentText: null, written };
  const currentText = bullets[row] ?? null;
  let { active } = item;
  if (currentText === item.before) active = false;
  else if (currentText === target.bullet) active = true;
  return {
    ...item,
    bullets,
    currentText,
    active,
    written,
    target: { ...target, bulletIndex: row },
  };
}

function wasApplied(
  highlight: Highlight,
  resumeId: string,
  applied: AppliedHighlight[],
): boolean {
  return applied.some(
    ({ target, currentText, active }) =>
      active &&
      currentText !== null &&
      target.resumeId === resumeId &&
      target.experienceId === highlight.entryId &&
      target.bulletIndex === highlight.bulletIndex,
  );
}

/** The next highlight without a measured result, wrapping once, and how many are left. */
export function nextNeedingResult(
  resume: Resume,
  current: { entryId: string; bulletIndex: number } | null,
  applied: AppliedHighlight[],
): { next: Highlight | null; count: number } {
  const highlights = listHighlights(resume);
  const start = current
    ? highlights.findIndex(
        (item) =>
          item.entryId === current.entryId &&
          item.bulletIndex === current.bulletIndex,
      )
    : -1;
  const ordered =
    start < 0
      ? highlights
      : [...highlights.slice(start + 1), ...highlights.slice(0, start)];
  const needing = ordered.filter(
    (item) =>
      !hasMeasuredResult(item.text) && !wasApplied(item, resume.id, applied),
  );
  return { next: needing[0] ?? null, count: needing.length };
}

export type AprPart = "action" | "project" | "result";

export type ReviewGap = { part: AprPart | null; heading: string };

const MISSING_HEADINGS: Record<AprPart, string> = {
  result: "This has no result yet",
  action: "This doesn't say what you did",
  project: "This doesn't say what the work was",
};

/** The one thing to fix first: anything missing, then anything partial. */
export function reviewGap(analysis: AprAnalysis): ReviewGap {
  const order: AprPart[] = ["result", "action", "project"];
  const missing = order.find((part) => analysis[part].status === "missing");
  if (missing) return { part: missing, heading: MISSING_HEADINGS[missing] };
  const partial = order.find((part) => analysis[part].status === "partial");
  if (partial === "result") {
    return {
      part: partial,
      heading: statesOnlyGoal(analysis.target.bullet)
        ? "Your result is still a goal"
        : "Your result needs more detail",
    };
  }
  if (partial === "action") {
    return { part: partial, heading: "Your part needs more detail" };
  }
  if (partial === "project") {
    return { part: partial, heading: "The work needs more detail" };
  }
  return { part: null, heading: "This highlight is clear" };
}

/** The first wording, when it is one the person could actually use. */
export function usableFirstWording(analysis: AprAnalysis): string | null {
  const rewrite = analysis.rewrite ?? "";
  return rewrite.trim() && rewrite !== analysis.target.bullet ? rewrite : null;
}

export function stepAfterReview(analysis: AprAnalysis): CoachStep {
  if (analysis.questions.length > 0) return "answer";
  return usableFirstWording(analysis) ? "decide" : "answer";
}

export type ChangeSpan = {
  kind: "equal" | "added" | "removed";
  text: string;
};

/**
 * Marks up a rewrite in whole phrases, for reading rather than for exact
 * review: words are compared without their spaces, and neighboring changes
 * stay together as one deletion followed by one insertion.
 */
export function markUpChange(before: string, after: string): ChangeSpan[] {
  const left = before.split(/\s+/).filter(Boolean);
  const right = after.split(/\s+/).filter(Boolean);
  const common = Array.from({ length: left.length + 1 }, () =>
    new Array<number>(right.length + 1).fill(0),
  );
  for (let i = left.length - 1; i >= 0; i -= 1) {
    for (let j = right.length - 1; j >= 0; j -= 1) {
      common[i][j] =
        left[i] === right[j]
          ? common[i + 1][j + 1] + 1
          : Math.max(common[i + 1][j], common[i][j + 1]);
    }
  }
  const spans: ChangeSpan[] = [];
  let removed: string[] = [];
  let added: string[] = [];
  let equal: string[] = [];
  const flushChange = () => {
    if (removed.length)
      spans.push({ kind: "removed", text: removed.join(" ") });
    if (added.length) spans.push({ kind: "added", text: added.join(" ") });
    removed = [];
    added = [];
  };
  const flushEqual = () => {
    if (equal.length) spans.push({ kind: "equal", text: equal.join(" ") });
    equal = [];
  };
  let i = 0;
  let j = 0;
  while (i < left.length || j < right.length) {
    if (i < left.length && j < right.length && left[i] === right[j]) {
      flushChange();
      equal.push(left[i]);
      i += 1;
      j += 1;
    } else {
      flushEqual();
      if (
        j >= right.length ||
        (i < left.length && common[i + 1][j] >= common[i][j + 1])
      ) {
        removed.push(left[i]);
        i += 1;
      } else {
        added.push(right[j]);
        j += 1;
      }
    }
  }
  flushChange();
  flushEqual();
  return spans;
}

const RECIPIENT_NAMES: Record<ProviderKind, string> = {
  copilot: "GitHub Copilot",
  openai: "OpenAI",
  anthropic: "Anthropic",
  gemini: "Google Gemini",
  ollama: "your Ollama endpoint",
};

export type Recipients = {
  primary: string;
  /** Set only when fact-checking brings in a different provider. */
  second: string | null;
};

export function recipientsFor(settings: AiSettings): Recipients {
  return {
    primary: RECIPIENT_NAMES[settings.primaryProvider],
    second:
      settings.verifierEnabled &&
      settings.verifierProvider !== settings.primaryProvider
        ? RECIPIENT_NAMES[settings.verifierProvider]
        : null,
  };
}

export function recipientsLabel({ primary, second }: Recipients): string {
  return second ? `${primary} and ${second}` : primary;
}

export function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function joinParts(parts: (string | false)[]): string {
  const items = parts.filter((part): part is string => Boolean(part));
  const last = items[items.length - 1] ?? "";
  if (items.length < 2) return last;
  const separator = last.includes(" and ") ? ", " : " and ";
  return `${items.slice(0, -1).join(", ")}${separator}${last}`;
}

/** What one press sends, and to whom. Built from the values in the request. */
export type SendRequest =
  | { kind: "review"; focusKeyword?: string }
  | {
      kind: "rewrite";
      answers: unknown[];
      feedback?: string;
      currentRewrite?: string;
    }
  | { kind: "shorten"; currentRewrite?: string }
  | {
      kind: "tailor";
      task: "resume" | "summary";
      jobDescription?: string;
      feedback?: string;
    }
  | {
      kind: "tailor";
      task: "role";
      entry: "role" | "project";
      jobDescription?: string;
      feedback?: string;
    }
  | {
      kind: "tailor";
      task: "length";
      jobDescription?: string;
      feedback?: string;
    };

export type SendingLine = {
  text: string;
  /** Categories deliberately left out, shown under "What stays private". */
  stayPrivate: string;
  recipients: Recipients;
};

const HIGHLIGHT_PRIVATE =
  "Your contact details, the rest of your resume, resume IDs and this highlight's position";
const RESUME_PRIVATE =
  "Your name, contact details, links, job and school locations, custom sections and the resume title";

export function describeRequest(
  request: SendRequest,
  configured: Recipients,
): SendingLine {
  // Cuts are never fact-checked, so a second provider gets nothing.
  const recipients: Recipients =
    request.kind === "tailor" && request.task === "length"
      ? { primary: configured.primary, second: null }
      : configured;
  const second = recipients.second ? capitalize(recipients.second) : null;
  const withSecond = (text: string, forSecond: string) =>
    second ? `${text} ${second} gets ${forSecond}` : text;

  switch (request.kind) {
    case "review":
      return {
        text: withSecond(
          `Sends this highlight and its role${request.focusKeyword ? ", and your target keyword" : ""}.`,
          "the highlight, role and new wording to check facts.",
        ),
        stayPrivate: `${HIGHLIGHT_PRIVATE}.`,
        recipients,
      };
    case "rewrite": {
      const hasAnswers = request.answers.length > 0;
      return {
        text: withSecond(
          `Sends ${joinParts([
            "this highlight",
            "its role",
            hasAnswers && "your answers and their questions",
            Boolean(request.feedback) && "your feedback",
            Boolean(request.currentRewrite) && "the AI's current wording",
          ])}.`,
          `the highlight, role${hasAnswers ? ", answers and their questions" : ""} and new wording to check facts.`,
        ),
        stayPrivate: `${HIGHLIGHT_PRIVATE}, questions you left blank, the review's ratings and your target keyword.`,
        recipients,
      };
    }
    case "shorten":
      return {
        text: withSecond(
          `Sends this highlight, its role and a request to shorten it${request.currentRewrite ? ", plus the current short version" : ""}.`,
          "the highlight, role and new wording to check facts.",
        ),
        stayPrivate: `${HIGHLIGHT_PRIVATE}.`,
        recipients,
      };
    case "tailor": {
      const extras = [
        Boolean(request.jobDescription) && "the job description",
        Boolean(request.feedback) && "your feedback",
      ];
      if (request.task === "role") {
        return {
          text: withSecond(
            `Sends this ${request.entry} and its highlights, your headline and skills, with ${joinParts(["an internal entry ID", ...extras])}.`,
            `this ${request.entry}, its ID, headline and skills, without the job description or feedback, and the suggestions to check facts.`,
          ),
          stayPrivate: `${RESUME_PRIVATE}, your summary, other roles and projects, education and certifications.`,
          recipients,
        };
      }
      const facts = [
        "your headline",
        "summary",
        "work history",
        "projects",
        "education",
        "certifications",
      ];
      if (request.task === "length") {
        return {
          text: `Sends ${joinParts([...facts, "skills", ...extras])}. Internal entry IDs are replaced by temporary labels.`,
          stayPrivate: `${RESUME_PRIVATE}.`,
          recipients,
        };
      }
      return {
        text: withSecond(
          `Sends ${joinParts([...facts, "skills"])}, with ${joinParts(["internal entry IDs", ...extras])}.`,
          "those resume facts and IDs, without the job description or feedback, and the suggestions to check facts.",
        ),
        stayPrivate: `${RESUME_PRIVATE}.`,
        recipients,
      };
    }
  }
}

export function sendLabel(action: string, line: SendingLine): string {
  return `${action} with ${recipientsLabel(line.recipients)}`;
}

export const PRESS_GUARD_MS = 500;

/** Replaceable in tests, so they do not have to wait for the press guard. */
export const pressClock = { now: () => performance.now() };

export type AiFailure = {
  cause: "signIn" | "timeout" | "other";
  detail: string;
};

export function classifyFailure(
  detail: string,
  provider: ProviderKind,
): AiFailure {
  if (
    provider === "copilot" &&
    /\b(?:not (?:logged|signed) in|(?:log|sign)[ -]?in\b|\/login\b|authenticat|unauthori[sz]ed|no authentication)/i.test(
      detail,
    )
  ) {
    return { cause: "signIn", detail };
  }
  if (/\btimed? ?out\b/i.test(detail)) return { cause: "timeout", detail };
  return { cause: "other", detail };
}

export function failureText(
  failure: AiFailure,
  provider: string,
  answersKept: boolean,
): string {
  const name = capitalize(provider);
  const problem =
    failure.cause === "signIn"
      ? `${name} isn't signed in.`
      : failure.cause === "timeout"
        ? `${name} took too long.`
        : `${name} couldn't finish this.`;
  return `${problem} Nothing was changed.${answersKept ? " Your answers are kept." : ""}`;
}

export type RequestOwner =
  | { type: "coach"; sessionId: string }
  | { type: "tailor"; task: TailorTask; resumeId: string };

export function pagesText(count: number): string {
  return `about ${count} page${count === 1 ? "" : "s"}`;
}

export function countSelected(selection: ProposalSelection): {
  selected: number;
  total: number;
} {
  const flags = [
    selection.summary,
    ...Object.values(selection.experienceBullets).flat(),
    ...Object.values(selection.projectBullets).flat(),
  ];
  return { selected: flags.filter(Boolean).length, total: flags.length };
}

const TASK_NAMES: Record<TailorTask, string> = {
  resume: "your whole resume",
  summary: "your summary",
  role: "one role or project",
  length: "your resume's length",
};

/** Says what a running request is about, on a bar that cannot send meanwhile. */
export function busyElsewhereText(
  owner: RequestOwner | null,
  highlightName: string | null,
  resumeId: string,
  isImport = false,
): string {
  if (!owner) {
    return isImport
      ? "Still cleaning up your imported resume."
      : "Still grouping your skills.";
  }
  const name =
    owner.type === "tailor"
      ? owner.resumeId === resumeId
        ? TASK_NAMES[owner.task]
        : null
      : (highlightName ?? "another highlight");
  if (!name) return "Still finishing an earlier request.";
  return `Still working on ${name.length > 56 ? `${name.slice(0, 55)}…` : name}.`;
}

export type ProviderSetup =
  "ready" | "checking" | "saving" | "notReady" | "preview";

/** Why nothing can be sent yet, or null when it can. */
export function setupText(
  setup: ProviderSetup,
  provider: string,
  activity: "Coaching" | "Tailoring",
): string | null {
  if (setup === "preview") return `${activity} needs the desktop app.`;
  if (setup === "checking") return `Checking ${provider}…`;
  if (setup === "notReady") {
    return `${capitalize(provider)} isn't set up yet.`;
  }
  return null;
}

export type AssistantView = "coach" | "tailor" | "settings";

/** What the person can see, for deciding whether a page-wide notice is needed. */
export type AssistantScreen = {
  panelOpen: boolean;
  view: AssistantView;
  sessionId: string | null;
  task: TailorTask;
  resumeId: string;
};

export function isSameOwner(one: RequestOwner, other: RequestOwner): boolean {
  if (one.type === "coach") {
    return other.type === "coach" && one.sessionId === other.sessionId;
  }
  return (
    other.type === "tailor" &&
    one.task === other.task &&
    one.resumeId === other.resumeId
  );
}

/** Whether the action bar for this exact request is on screen. */
export function isOwnerOnScreen(
  owner: RequestOwner,
  screen: AssistantScreen,
): boolean {
  if (!screen.panelOpen || screen.view !== owner.type) return false;
  return owner.type === "coach"
    ? screen.sessionId === owner.sessionId
    : screen.task === owner.task && screen.resumeId === owner.resumeId;
}
