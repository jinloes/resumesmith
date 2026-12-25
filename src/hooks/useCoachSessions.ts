import { useRef, useState } from "react";
import { SHORTEN_BULLET_FEEDBACK } from "../audit";
import {
  applyAprRewrite,
  errorMessage,
  normalizeAprAnswers,
  type AprAnalysis,
  type AprQuestionAnswer,
  type AprRefinement,
  type AprTarget,
  type ProviderKind,
  type Resume,
} from "../model";
import {
  analyzeAccomplishment,
  isAiCancelledError,
  refineAccomplishment,
} from "../platform";
import {
  classifyFailure,
  followApplied,
  followHighlight,
  highlightTarget,
  listHighlights,
  locateHighlight,
  nextNeedingResult,
  stepAfterReview,
  trackHighlight,
  usableFirstWording,
  type AiFailure,
  type AppliedHighlight,
  type CoachKind,
  type CoachStep,
  type Highlight,
  type RequestOwner,
  roleOf,
  type TrackedHighlight,
} from "../components/copilot/coachModel";

export type RequestMessage = (
  { type: "cancelled" } | { type: "failed"; failure: AiFailure }
) & {
  /** Set once what was sent has changed. A notice still shows it, a bar doesn't. */
  outdated?: boolean;
};

export const outdated = (message: RequestMessage | null) =>
  message && { ...message, outdated: true };

/** The message for a request's own bar, where an outdated one says nothing. */
export const barMessage = (message: RequestMessage | null | undefined) =>
  message && !message.outdated ? message : null;

export type CoachSession = TrackedHighlight & {
  id: string;
  kind: CoachKind;
  /** The highlight a running request is about, which can move meanwhile. */
  sent: TrackedHighlight | null;
  resumeTitle: string;
  step: CoachStep;
  review: AprAnalysis | null;
  answers: string[];
  feedback: string;
  rewrite: {
    value: AprRefinement;
    answers: AprQuestionAnswer[];
    feedback: string;
  } | null;
  /** Unsent wording request typed in "Ask for a different version". */
  draft: string | null;
  message: RequestMessage | null;
  applied: { historyId: string; text: string; undoable: boolean } | null;
};

type OpenHighlight = TrackedHighlight & {
  kind: CoachKind;
  sessionId: string | null;
};

export type CoachView =
  | { status: "empty" }
  | { status: "otherResume"; session: CoachSession }
  | {
      status: "current" | "changed";
      kind: CoachKind;
      highlight: Highlight;
      session: CoachSession | null;
    };

/** One in-flight AI request, shared by every workflow so only one can run. */
export type RunningRequest = {
  isLatest: () => boolean;
  finish: () => void;
};

function hasResults(session: CoachSession): boolean {
  return Boolean(session.review || session.rewrite);
}

function highlightAt(
  resume: Resume,
  entryId: string,
  bulletIndex: number,
): Highlight | null {
  return (
    listHighlights(resume).find(
      (item) => item.entryId === entryId && item.bulletIndex === bulletIndex,
    ) ?? null
  );
}

function findSession(
  sessions: CoachSession[],
  resume: Resume,
  highlight: Highlight,
  kind: CoachKind,
): CoachSession | null {
  let changed: CoachSession | null = null;
  let empty: CoachSession | null = null;
  for (const session of sessions) {
    if (
      session.kind !== kind ||
      session.applied ||
      session.target.experienceId !== highlight.entryId
    ) {
      continue;
    }
    const location = locateHighlight(session, resume);
    if (
      !("bulletIndex" in location) ||
      location.bulletIndex !== highlight.bulletIndex
    ) {
      continue;
    }
    if (!hasResults(session)) {
      if (location.state === "current") empty = session;
    } else if (location.state === "current") return session;
    else changed = session;
  }
  // A failed first try must not hide work done on an edited version since.
  return changed ?? empty;
}

export function defaultHighlight(
  resume: Resume,
  applied: AppliedHighlight[],
): Highlight | null {
  return (
    nextNeedingResult(resume, null, applied).next ??
    listHighlights(resume)[0] ??
    null
  );
}

/** An applied session follows the wording it put in the resume. */
function appliedHighlight(session: CoachSession): TrackedHighlight {
  return session.applied
    ? {
        ...session,
        target: { ...session.target, bullet: session.applied.text },
      }
    : session;
}

/** Works out what the coach shows, so it can never present stale work as current. */
export function resolveCoachView(
  open: OpenHighlight | null,
  sessions: CoachSession[],
  resume: Resume,
  applied: AppliedHighlight[],
  activeSessionId: string | null,
): CoachView {
  const fresh = (highlight: Highlight, kind: CoachKind): CoachView => {
    const session = findSession(sessions, resume, highlight, kind);
    const current =
      !session || locateHighlight(session, resume).state === "current";
    return {
      status: current ? "current" : "changed",
      kind,
      highlight,
      session,
    };
  };
  const fallback = (): CoachView => {
    const highlight = defaultHighlight(resume, applied);
    return highlight ? fresh(highlight, "review") : { status: "empty" };
  };
  if (!open) return fallback();

  const session = open.sessionId
    ? sessions.find((item) => item.id === open.sessionId)
    : undefined;
  if (session?.applied && session.target.resumeId === resume.id) {
    const location = locateHighlight(appliedHighlight(session), resume);
    const highlight =
      "bulletIndex" in location
        ? highlightAt(resume, session.target.experienceId, location.bulletIndex)
        : null;
    return highlight
      ? { status: "current", kind: session.kind, highlight, session }
      : fallback();
  }

  const location = locateHighlight(session ?? open, resume);
  if (location.state === "otherResume") {
    return session ? { status: "otherResume", session } : fallback();
  }
  if (!("bulletIndex" in location)) return fallback();
  const highlight = highlightAt(
    resume,
    (session?.target ?? open.target).experienceId,
    location.bulletIndex,
  );
  if (!highlight) return fallback();
  if (!session) return fresh(highlight, open.kind);
  if (
    location.state === "changed" &&
    !hasResults(session) &&
    session.id !== activeSessionId
  ) {
    return fresh(highlight, session.kind);
  }
  return {
    status: location.state,
    kind: session.kind,
    highlight,
    session,
  };
}

/** Whether the latest rewrite still matches the answers and feedback behind it. */
export function rewriteMatchesInputs(session: CoachSession): boolean {
  if (!session.rewrite) return false;
  if (!session.review) return true;
  return (
    JSON.stringify(
      normalizeAprAnswers(session.review.questions, session.answers),
    ) === JSON.stringify(session.rewrite.answers) &&
    session.feedback.trim() === session.rewrite.feedback
  );
}

/** The exact values a rewrite sends, so the sending line cannot drift from it. */
export function rewriteRequest(session: CoachSession) {
  const questions = session.review?.questions ?? [];
  return {
    kind: "rewrite" as const,
    questions,
    answers: normalizeAprAnswers(questions, session.answers),
    feedback: (session.draft ?? session.feedback).trim() || undefined,
    currentRewrite:
      (session.rewrite?.value.rewrite ?? session.review?.rewrite)?.trim() ||
      undefined,
  };
}

export function reviewRequest(keyword: string) {
  return { kind: "review" as const, focusKeyword: keyword.trim() || undefined };
}

export function shortenRequest(view: CoachView) {
  return {
    kind: "shorten" as const,
    currentRewrite:
      view.status === "current" && view.session?.kind === "shorten"
        ? view.session.rewrite?.value.rewrite.trim() || undefined
        : undefined,
  };
}

/** The wording Decide shows: the newest rewrite, or the review's first wording. */
export function wordingToReview(session: CoachSession): string | null {
  if (session.rewrite) return session.rewrite.value.rewrite;
  return session.review && usableFirstWording(session.review);
}

/** The highlight marked on the live sheet, with its change while deciding. */
export type PreviewMark = {
  entryId: string;
  bulletIndex: number;
  rewrite: string | null;
  /** Changes when the marked line should be scrolled into view. */
  scrollKey: string;
};

export function previewMark(
  view: CoachView,
  activeOwner: RequestOwner | null,
): PreviewMark | null {
  if (view.status === "empty" || view.status === "otherResume") return null;
  const { highlight, session } = view;
  const working =
    activeOwner?.type === "coach" && activeOwner.sessionId === session?.id;
  const deciding =
    view.status === "current" &&
    session?.step === "decide" &&
    !working &&
    (!session.rewrite || rewriteMatchesInputs(session));
  const step = working ? "working" : (session?.step ?? "ready");
  return {
    entryId: highlight.entryId,
    bulletIndex: highlight.bulletIndex,
    rewrite: deciding ? wordingToReview(session) : null,
    scrollKey: `${highlight.entryId}:${highlight.bulletIndex}:${step}`,
  };
}

function trackedPart({
  target,
  bullets,
  currentText,
  written,
}: TrackedHighlight): TrackedHighlight {
  return { target, bullets, currentText, written };
}

function openingOf(session: CoachSession): OpenHighlight {
  return {
    ...trackedPart(session),
    kind: session.kind,
    sessionId: session.id,
  };
}

/** Keeps a session on its highlight while the resume is edited around it. */
function followResume(
  session: CoachSession,
  resume: Resume,
  previous: Resume | undefined,
): CoachSession {
  if (session.target.resumeId !== resume.id) return session;
  const from = appliedHighlight(session);
  const { target, bullets, currentText, written } = followHighlight(
    from,
    resume,
  );
  const isSameInput =
    currentText === session.currentText &&
    (previous?.id !== resume.id ||
      roleOf(target, previous) === roleOf(target, resume));
  return {
    ...session,
    bullets,
    currentText,
    written,
    message: isSameInput ? session.message : outdated(session.message),
    target: { ...session.target, bulletIndex: target.bulletIndex },
    sent: session.sent && followHighlight(session.sent, resume),
    resumeTitle: resume.title,
  };
}

export function useCoachSessions({
  resume,
  provider,
  activeSessionId,
  startRequest,
  announce,
  applyResumeDirect,
  recordAiHistory,
  report,
}: {
  resume: Resume | undefined;
  provider: ProviderKind;
  activeSessionId: string | null;
  /** Returns null when another request is already running. */
  startRequest: (
    kind: "analyze" | "refine",
    owner: RequestOwner,
  ) => RunningRequest | null;
  announce: (
    owner: RequestOwner,
    outcome: "ready" | "cancelled" | AiFailure,
  ) => void;
  applyResumeDirect: (next: Resume) => void;
  recordAiHistory: (previous: Resume) => string;
  report: (error: unknown) => void;
}) {
  const [sessions, setSessions] = useState<CoachSession[]>([]);
  const [open, setOpen] = useState<OpenHighlight | null>(null);
  const [applied, setApplied] = useState<AppliedHighlight[]>([]);
  const [keyword, setKeywordState] = useState("");
  /** Set by "Coach a highlight" until the person picks one for the keyword. */
  const [choosingFor, setChoosingFor] = useState<string | null>(null);
  const forgottenIds = useRef(new Set<string>());

  const [seenResume, setSeenResume] = useState(resume);
  if (resume !== seenResume) {
    setSeenResume(resume);
    if (resume) {
      setSessions((current) =>
        current.map((session) => followResume(session, resume, seenResume)),
      );
      setApplied((current) =>
        current.map((item) => followApplied(item, resume)),
      );
      setOpen((current) => {
        if (!current || current.sessionId) return current;
        const location = locateHighlight(current, resume);
        const highlight =
          location.state === "changed"
            ? highlightAt(
                resume,
                current.target.experienceId,
                location.bulletIndex,
              )
            : null;
        return highlight
          ? { ...current, ...trackHighlight(resume, highlight) }
          : followHighlight(current, resume);
      });
    }
  }

  const view: CoachView = resume
    ? resolveCoachView(open, sessions, resume, applied, activeSessionId)
    : { status: "empty" };
  const openSessionId = view.status === "empty" ? null : view.session?.id;

  function patch(
    id: string,
    change: (session: CoachSession) => CoachSession,
  ): void {
    setSessions((current) =>
      current.map((session) => (session.id === id ? change(session) : session)),
    );
  }

  function changeInput(id: string, change: Partial<CoachSession>) {
    patch(id, (session) => ({ ...session, ...change, message: null }));
  }

  /** Every message ends or follows a request, so nothing is in flight. */
  function setMessage(id: string, message: RequestMessage | null) {
    patch(id, (session) => ({ ...session, message, sent: null }));
  }

  function openHighlight(highlight: Highlight, kind: CoachKind = "review") {
    if (!resume) return;
    setChoosingFor(null);
    // From the latest state, so a result that has just arrived is not lost.
    setSessions((current) => current.filter((session) => !session.applied));
    setOpen({
      ...trackHighlight(resume, highlight),
      kind,
      sessionId: findSession(sessions, resume, highlight, kind)?.id ?? null,
    });
  }

  function openTarget(target: AprTarget, kind: CoachKind) {
    if (!resume) return;
    const highlight = highlightAt(
      resume,
      target.experienceId,
      target.bulletIndex,
    );
    if (highlight) openHighlight(highlight, kind);
  }

  function openSession(id: string) {
    const session = sessions.find((item) => item.id === id);
    if (!session) return;
    setSessions((current) =>
      current.filter((item) => !item.applied || item.id === id),
    );
    setOpen(openingOf(session));
  }

  /**
   * Whether opening this session would show it, once nothing is running. Its
   * highlight may be gone, or edited before there was any result to keep.
   */
  function canShowSession(id: string): boolean {
    const session = sessions.find((item) => item.id === id);
    if (!session || !resume) return false;
    const shown = resolveCoachView(
      openingOf(session),
      sessions,
      resume,
      applied,
      null,
    );
    return shown.status !== "empty" && shown.session?.id === id;
  }

  function openDefault() {
    setSessions((current) => current.filter((session) => !session.applied));
    setOpen(null);
  }

  function setKeyword(value: string, choosing = false) {
    setKeywordState(value);
    setChoosingFor(choosing ? value : null);
    setSessions((current) =>
      current.map((session) =>
        session.kind === "review" && session.id !== activeSessionId
          ? { ...session, message: outdated(session.message) }
          : session,
      ),
    );
  }

  async function send<T>(
    session: CoachSession,
    sent: TrackedHighlight,
    kind: "analyze" | "refine",
    call: () => Promise<T>,
    succeed: (current: CoachSession, value: T) => CoachSession,
  ) {
    const owner: RequestOwner = { type: "coach", sessionId: session.id };
    const request = startRequest(kind, owner);
    if (!request) return;
    setSessions((current) =>
      current.some((item) => item.id === session.id)
        ? current.map((item) =>
            item.id === session.id ? { ...item, message: null, sent } : item,
          )
        : [...current, { ...session, sent }],
    );
    setOpen(openingOf(session));
    // Deleting the resume removes its sessions, and with them this answer.
    const isWanted = () =>
      request.isLatest() && !forgottenIds.current.has(session.id);
    try {
      const value = await call();
      if (!isWanted()) return;
      patch(session.id, (current) => ({
        ...succeed({ ...current, ...(current.sent ?? sent) }, value),
        sent: null,
        message: null,
      }));
      announce(owner, "ready");
    } catch (error) {
      if (!isWanted()) return;
      if (isAiCancelledError(error)) {
        setMessage(session.id, { type: "cancelled" });
        announce(owner, "cancelled");
        return;
      }
      const failure = classifyFailure(errorMessage(error), provider);
      setMessage(session.id, { type: "failed", failure });
      announce(owner, failure);
    } finally {
      request.finish();
    }
  }

  function sessionForSending(
    highlight: Highlight,
    kind: CoachKind,
    session: CoachSession | null,
  ): CoachSession {
    return (
      session ?? {
        id: crypto.randomUUID(),
        kind,
        ...trackHighlight(resume!, highlight),
        sent: null,
        resumeTitle: resume!.title,
        step: "ready",
        review: null,
        answers: [],
        feedback: "",
        rewrite: null,
        draft: null,
        message: null,
        applied: null,
      }
    );
  }

  /** Called only from a named send button, whose press is the consent. */
  async function sendReview() {
    if (!resume || view.status === "empty" || view.status === "otherResume") {
      return;
    }
    const { highlight } = view;
    const { focusKeyword } = reviewRequest(keyword);
    const tracked = trackHighlight(resume, highlight);
    const target: AprTarget = {
      ...tracked.target,
      ...(focusKeyword ? { focusKeyword } : {}),
    };
    setChoosingFor(null);
    await send(
      sessionForSending(highlight, "review", view.session),
      { ...tracked, target },
      "analyze",
      () => analyzeAccomplishment(target, true),
      (current, review) => ({
        ...current,
        review,
        answers: review.questions.map(() => ""),
        rewrite: null,
        draft: null,
        step: stepAfterReview(review),
      }),
    );
  }

  async function sendRewrite() {
    if (view.status !== "current" || !view.session?.review) return;
    const { session } = view;
    const { questions, answers, feedback, currentRewrite } =
      rewriteRequest(session);
    if (!answers.length && !feedback) return;
    await send(
      session,
      trackedPart(session),
      "refine",
      () =>
        refineAccomplishment(
          session.target,
          questions,
          answers,
          true,
          feedback,
          currentRewrite,
        ),
      (current, value) => ({
        ...current,
        rewrite: { value, answers, feedback: feedback ?? "" },
        feedback: session.draft === null ? current.feedback : (feedback ?? ""),
        draft: null,
        step: "decide",
      }),
    );
  }

  async function sendShorten() {
    if (!resume || view.status === "empty" || view.status === "otherResume") {
      return;
    }
    const { highlight } = view;
    const tracked = trackHighlight(resume, highlight);
    const { currentRewrite } = shortenRequest(view);
    await send(
      sessionForSending(highlight, "shorten", view.session),
      tracked,
      "refine",
      () =>
        refineAccomplishment(
          tracked.target,
          [],
          [],
          true,
          SHORTEN_BULLET_FEEDBACK,
          currentRewrite,
        ),
      (current, value) => ({
        ...current,
        rewrite: { value, answers: [], feedback: "" },
        step: "decide",
      }),
    );
  }

  function applyWording(which: "latest" | "first") {
    if (!resume || view.status !== "current" || !view.session) return;
    const { session, highlight } = view;
    if (session.id === activeSessionId) return;
    const useFirst = which === "first" || !session.rewrite;
    if (!useFirst && !rewriteMatchesInputs(session)) return;
    const text = useFirst
      ? session.review && usableFirstWording(session.review)
      : session.rewrite?.value.rewrite;
    if (!text) return;
    try {
      const updated = applyAprRewrite(
        resume,
        highlightTarget(resume, highlight),
        text,
      );
      const historyId = recordAiHistory(resume);
      applyResumeDirect(updated);
      setApplied((current) => [
        ...current,
        {
          ...trackHighlight(updated, { ...highlight, text }),
          before: highlight.text,
          active: true,
        },
      ]);
      patch(session.id, (current) => ({
        ...current,
        step: "done",
        message: null,
        currentText: text,
        applied: { historyId, text, undoable: true },
      }));
      setOpen(openingOf(session));
    } catch (error) {
      report(error);
    }
  }

  /** Any undo ends the one offered in Done. Undoing that apply returns to Decide. */
  function handleUndone(historyId: string) {
    setSessions((current) =>
      current.map((session) => {
        if (!session.applied) return session;
        return session.applied.historyId === historyId
          ? { ...session, step: "decide", applied: null }
          : {
              ...session,
              applied: { ...session.applied, undoable: false },
            };
      }),
    );
  }

  /** Keeps an open review visible across a switch, marked as another resume's. */
  function handleResumeSwitch(clearView: boolean) {
    if (keyword) setKeyword("");
    setChoosingFor(null);
    setSessions((current) => current.filter((session) => !session.applied));
    setOpen(() => {
      if (clearView || !openSessionId) return null;
      const session = sessions.find((item) => item.id === openSessionId);
      if (
        !session ||
        session.applied ||
        (!hasResults(session) && session.id !== activeSessionId)
      ) {
        return null;
      }
      return openingOf(session);
    });
  }

  function forgetResume(resumeId: string) {
    for (const session of sessions) {
      if (session.target.resumeId === resumeId) {
        forgottenIds.current.add(session.id);
      }
    }
    setSessions((current) =>
      current.filter((session) => session.target.resumeId !== resumeId),
    );
    setApplied((current) =>
      current.filter((item) => item.target.resumeId !== resumeId),
    );
    setOpen((current) =>
      current?.target.resumeId === resumeId ? null : current,
    );
  }

  function clearFailures(isCleared: (failure: AiFailure) => boolean) {
    setSessions((current) =>
      current.map((session) =>
        session.message?.type === "failed" && isCleared(session.message.failure)
          ? { ...session, message: null }
          : session,
      ),
    );
  }

  return {
    view,
    openSessionId: openSessionId ?? null,
    applied,
    keyword,
    setKeyword,
    choosingFor,
    /** Whether any highlight holds a review or rewrite that has not been used. */
    hasWaitingResult: sessions.some(
      (session) =>
        resume !== undefined &&
        hasResults(session) &&
        !session.applied &&
        "bulletIndex" in locateHighlight(session, resume),
    ),
    openHighlight,
    openTarget,
    openSession,
    canShowSession,
    hasFailed: (id: string) =>
      sessions.some(
        (session) => session.id === id && session.message?.type === "failed",
      ),
    openDefault,
    changeAnswer: (id: string, index: number, value: string) =>
      patch(id, (session) => ({
        ...session,
        message: null,
        answers: session.answers.map((answer, position) =>
          position === index ? value : answer,
        ),
      })),
    changeFeedback: (id: string, feedback: string) =>
      changeInput(id, { feedback }),
    changeDraft: (id: string, draft: string | null) =>
      changeInput(id, { draft }),
    goToStep: (id: string, step: CoachStep) => changeInput(id, { step }),
    setMessage,
    describeSession: (id: string): string | null => {
      const session = sessions.find((item) => item.id === id);
      if (!session) return null;
      const location = resume
        ? locateHighlight(session.sent ?? session, resume)
        : null;
      const highlight =
        resume && location && "bulletIndex" in location
          ? highlightAt(
              resume,
              session.target.experienceId,
              location.bulletIndex,
            )
          : null;
      return highlight
        ? `highlight ${highlight.position} in ${highlight.entryLabel}`
        : `a highlight in “${session.resumeTitle}”`;
    },
    sendReview,
    sendRewrite,
    sendShorten,
    applyWording,
    handleUndone,
    handleResumeSwitch,
    forgetResume,
    clearFailures,
  };
}

export type CoachController = ReturnType<typeof useCoachSessions>;
