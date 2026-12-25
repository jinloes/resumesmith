import { useLayoutEffect, useRef } from "react";
import { ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import type { Resume } from "../../model";
import {
  barMessage,
  reviewRequest,
  rewriteMatchesInputs,
  rewriteRequest,
  shortenRequest,
} from "../../hooks/useCoachSessions";
import type { StudioAi } from "../../hooks/useStudioAiWorkflows";
import { useSendFocus, useStageFocus } from "../../hooks/useStageFocus";
import { ActionBar, BarLink, CancelLink, type BarContent } from "./ActionBar";
import {
  AnswerStage,
  DecideStage,
  DoneStage,
  HighlightQuote,
  ReadyStage,
  ShortenStage,
  StageHeading,
  StaleStage,
  WorkingStage,
} from "./CoachStages";
import {
  busyElsewhereText,
  describeRequest,
  listHighlights,
  nextNeedingResult,
  recipientsLabel,
  sendLabel,
  setupText,
  usableFirstWording,
  type Highlight,
  type ProviderSetup,
} from "./coachModel";
import type { KeywordEntry } from "./KeywordTriageCard";
import { GuardedButton, GuardedLink } from "./SendButton";

function excerpt(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > 96 ? `${flat.slice(0, 93)}…` : flat;
}

function highlightKey(highlight: Highlight): string {
  return `${highlight.entryId}::${highlight.bulletIndex}`;
}

function HighlightPicker({
  highlights,
  current,
  menuRef,
  onOpen,
}: {
  highlights: Highlight[];
  current: Highlight | null;
  menuRef: React.RefObject<HTMLSelectElement | null>;
  onOpen: (highlight: Highlight) => void;
}) {
  const position = current
    ? highlights.findIndex(
        (item) => highlightKey(item) === highlightKey(current),
      )
    : -1;
  const previous = position > 0 ? highlights[position - 1] : null;
  const next =
    position >= 0 && position < highlights.length - 1
      ? highlights[position + 1]
      : null;
  const groups = new Map<string, Highlight[]>();
  for (const item of highlights) {
    groups.set(item.entryId, [...(groups.get(item.entryId) ?? []), item]);
  }
  const place = current
    ? `Highlight ${current.position} of ${current.total}`
    : "Choose a highlight";
  return (
    <div className="coach-where">
      <div className="coach-where-text">
        <strong>{current?.entryLabel ?? "Another resume"}</strong>
        <span className="coach-jump">
          <span aria-hidden="true">
            {place} <ChevronDown size={12} />
          </span>
          <select
            ref={menuRef}
            aria-label="Highlight to coach"
            value={current ? highlightKey(current) : ""}
            onChange={(event) => {
              const chosen = highlights.find(
                (item) => highlightKey(item) === event.target.value,
              );
              if (chosen) onOpen(chosen);
            }}
          >
            {!current && (
              <option value="" disabled>
                Choose a highlight
              </option>
            )}
            {[...groups.values()].map((items) => (
              <optgroup key={items[0].entryId} label={items[0].entryLabel}>
                {items.map((item) => (
                  <option key={highlightKey(item)} value={highlightKey(item)}>
                    {item.position}. {excerpt(item.text)}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </span>
        <span className="visually-hidden" aria-live="polite">
          {current ? `${current.entryLabel}, ${place}` : ""}
        </span>
      </div>
      <button
        type="button"
        className="coach-arrow"
        aria-label="Previous highlight"
        aria-disabled={!previous}
        onClick={() => previous && onOpen(previous)}
      >
        <ChevronLeft size={16} />
      </button>
      <button
        type="button"
        className="coach-arrow"
        aria-label="Next highlight"
        aria-disabled={!next}
        onClick={() => next && onOpen(next)}
      >
        <ChevronRight size={16} />
      </button>
    </div>
  );
}

function KeywordLine({
  keyword,
  choosing,
  usedInNextReview,
  onRemove,
  onReviewAgain,
}: {
  keyword: string;
  choosing: boolean;
  usedInNextReview: boolean;
  onRemove: () => void;
  onReviewAgain: () => void;
}) {
  return (
    <p className="coach-keyword">
      <span>
        Target keyword: <strong>{keyword}</strong>
      </span>
      <button
        type="button"
        className="coach-link"
        aria-label={`Remove target keyword ${keyword}`}
        onClick={onRemove}
      >
        Remove
      </button>
      {choosing && (
        <span className="coach-keyword-hint">
          Choose a highlight where you used {keyword}.
        </span>
      )}
      {usedInNextReview && (
        <span className="coach-keyword-hint">
          Used in your next review.{" "}
          <button type="button" className="coach-link" onClick={onReviewAgain}>
            Review again
          </button>
        </span>
      )}
    </p>
  );
}

export function CoachPanel({
  resume,
  ai,
  setup,
  panelRef,
  missingKeywords,
  latestHistoryId,
  onUndoApplied,
  onEditHighlight,
  onOpenContent,
}: {
  resume: Resume;
  ai: StudioAi;
  setup: ProviderSetup;
  panelRef: React.RefObject<HTMLElement | null>;
  missingKeywords: KeywordEntry[];
  latestHistoryId: string | null;
  onUndoApplied: () => void;
  onEditHighlight: (highlight: Highlight) => void;
  onOpenContent: () => void;
}) {
  const { coach, activeOwner, busy, recipients } = ai;
  const { view, keyword } = coach;
  const headingRef = useRef<HTMLHeadingElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLSelectElement>(null);

  const session = view.status === "empty" ? null : view.session;
  const message = barMessage(session?.message);
  const highlight =
    view.status === "current" || view.status === "changed"
      ? view.highlight
      : null;
  const kind =
    view.status === "current" || view.status === "changed"
      ? view.kind
      : (session?.kind ?? "review");
  const working =
    activeOwner?.type === "coach" && activeOwner.sessionId === session?.id;
  const step = session?.step ?? "ready";
  const signingIn = busy === "login";
  const stageName =
    view.status === "empty" || view.status === "otherResume"
      ? view.status
      : working
        ? "working"
        : view.status === "changed"
          ? "changed"
          : step === "decide" &&
              session?.rewrite &&
              !rewriteMatchesInputs(session)
            ? "answersChanged"
            : step;

  useStageFocus({
    panelRef,
    bodyRef,
    headingRef,
    subject: `${resume.id}:${kind}:${highlight ? highlightKey(highlight) : (session?.id ?? "")}`,
    stage: stageName,
    interruption: signingIn ? "login" : "",
  });

  const { assistantFocus, clearAssistantFocus } = ai;
  useLayoutEffect(() => {
    if (!assistantFocus) return;
    if (assistantFocus === "highlightMenu" && menuRef.current) {
      menuRef.current.focus();
    } else {
      headingRef.current?.focus({ preventScroll: true });
    }
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
    clearAssistantFocus();
  }, [assistantFocus, clearAssistantFocus]);

  const focusSend = useSendFocus({
    barRef,
    headingRef,
    hasMessage: Boolean(message),
  });

  const highlights = listHighlights(resume);
  const following = nextNeedingResult(resume, highlight, coach.applied);

  const goTo = (target: "ready" | "answer" | "decide") => {
    if (session) coach.goToStep(session.id, target);
  };
  const openFirst = () => {
    coach.openDefault();
    ai.openAssistant("coach", "heading");
  };
  const reviewInstead = () => {
    if (!highlight) return;
    coach.openHighlight(highlight, "review");
    ai.openAssistant("coach", "heading");
  };

  const cancel = (
    <CancelLink
      onCancel={() => {
        // Cancel goes away, and cancelling another request leaves this stage as is.
        headingRef.current?.focus({ preventScroll: true });
        void ai.cancelActiveRequest();
      }}
    />
  );
  const sending = Boolean(busy);

  const reviewLine = describeRequest(reviewRequest(keyword), recipients);
  const shortenValues = shortenRequest(view);
  const shortenLine = describeRequest(shortenValues, recipients);

  let content: BarContent;
  let others: React.ReactNode = null;
  let nextButton: React.ReactNode = null;
  if (stageName === "done" && highlight) {
    nextButton = following.next ? (
      <button
        type="button"
        className="button primary"
        onClick={(event) => {
          if (event.detail > 1 || !following.next) return;
          coach.openHighlight(following.next);
          ai.openAssistant("coach", "heading");
        }}
      >
        Go to next highlight
      </button>
    ) : (
      <button
        type="button"
        className="button primary"
        onClick={(event) => {
          if (event.detail <= 1) onEditHighlight(highlight);
        }}
      >
        Back to Content
      </button>
    );
  }
  const useButton = (
    <GuardedButton
      label="Use this rewrite"
      disabled={sending}
      onPress={() => coach.applyWording("latest")}
    />
  );
  const usable =
    stageName === "decide" && session?.draft === null ? useButton : null;
  const failure = message?.type === "failed" ? message.failure : null;

  if (signingIn) {
    content = { type: "message", text: "Waiting for GitHub sign-in…" };
    others = cancel;
  } else if (working) {
    content = {
      type: "message",
      text: `Sent to ${recipientsLabel(recipients)}. Nothing changes until you decide.`,
    };
    others = cancel;
  } else if (ai.isRequestRunning) {
    content = {
      type: "message",
      text: busyElsewhereText(
        activeOwner,
        activeOwner?.type === "coach"
          ? coach.describeSession(activeOwner.sessionId)
          : null,
        resume.id,
        busy === "importCleanup",
      ),
      main: nextButton ?? usable,
    };
    others = cancel;
  } else if (view.status === "empty") {
    content = {
      type: "message",
      text: "",
      main: (
        <button
          type="button"
          className="button primary"
          onClick={onOpenContent}
        >
          Back to Content
        </button>
      ),
    };
  } else if (session && failure) {
    content = {
      type: "failed",
      failure,
      provider: recipients.primary,
      answersKept: session.answers.some((answer) => answer.trim()),
      onRetry: () => {
        focusSend();
        coach.setMessage(session.id, null);
      },
      onSignIn: () => void ai.login(),
      onOpenSettings: () => ai.openAssistant("settings", "heading"),
    };
  } else if (view.status === "otherResume") {
    content = {
      type: "message",
      text: message?.type === "cancelled" ? "Cancelled." : "",
      main: (
        <button type="button" className="button primary" onClick={openFirst}>
          Coach the open resume
        </button>
      ),
    };
  } else if (nextButton && session?.applied) {
    content = {
      type: "message",
      text: following.next
        ? `${following.count} ${following.count === 1 ? "highlight still needs" : "highlights still need"} a result.`
        : "No other highlights need a result.",
      main: nextButton,
    };
    if (
      session.applied.undoable &&
      session.applied.historyId === latestHistoryId
    ) {
      others = <GuardedLink label="Undo" onPress={onUndoApplied} />;
    }
  } else if (usable && session) {
    content = {
      type: "message",
      text: "You can undo this at any time.",
      main: usable,
    };
    if (session.review)
      others = (
        <BarLink label="Change answers" onClick={() => goTo("answer")} />
      );
  } else {
    const cancelled = message?.type === "cancelled";
    const rewriting =
      session?.review &&
      (stageName === "answer" ||
        stageName === "answersChanged" ||
        stageName === "decide");
    const rewriteValues = rewriting ? rewriteRequest(session) : null;
    const nothingToSend =
      rewriteValues && !rewriteValues.answers.length && !rewriteValues.feedback;
    const again = stageName === "changed";

    if (stageName === "answer" && session?.review) {
      if (session.rewrite) {
        others = (
          <BarLink label="Back to the rewrite" onClick={() => goTo("decide")} />
        );
      } else if (usableFirstWording(session.review)) {
        others = (
          <BarLink label="Skip questions" onClick={() => goTo("decide")} />
        );
      }
    } else if (stageName === "answersChanged") {
      others = (
        <BarLink label="Change answers" onClick={() => goTo("answer")} />
      );
    } else if (stageName === "decide" && session) {
      others = (
        <GuardedLink
          label="Keep this rewrite"
          onPress={() => {
            coach.changeDraft(session.id, null);
            headingRef.current?.focus({ preventScroll: true });
          }}
        />
      );
    } else if (stageName === "ready" && kind === "review" && session?.review) {
      others = (
        <BarLink
          label="Back to your questions"
          onClick={() => goTo("answer")}
        />
      );
    } else if (
      stageName === "ready" &&
      kind === "shorten" &&
      session?.rewrite
    ) {
      others = (
        <BarLink label="Back to the rewrite" onClick={() => goTo("decide")} />
      );
    }

    const unavailable = setupText(setup, recipients.primary, "Coaching");
    if (unavailable) {
      content = {
        type: "message",
        text: unavailable,
        main:
          setup === "notReady" ? (
            <button
              type="button"
              className="button primary"
              onClick={() => ai.openAssistant("settings", "heading")}
            >
              Open AI settings
            </button>
          ) : null,
      };
    } else if (rewriteValues && nothingToSend) {
      content = {
        type: "message",
        text:
          stageName === "decide"
            ? "Say what should be different first."
            : "Answer a question or set the tone first.",
        main: (
          <button type="button" className="button primary" disabled>
            {sendLabel("Rewrite", describeRequest(rewriteValues, recipients))}
          </button>
        ),
      };
    } else {
      content = {
        type: "send",
        status: cancelled ? "Cancelled." : undefined,
        send: rewriteValues
          ? {
              action: "Rewrite",
              line: describeRequest(rewriteValues, recipients),
              disabled: sending,
              onSend: () => void coach.sendRewrite(),
            }
          : kind === "shorten"
            ? {
                action: again || session?.rewrite ? "Shorten again" : "Shorten",
                line: shortenLine,
                disabled: sending,
                onSend: () => void coach.sendShorten(),
              }
            : {
                action: again ? "Review again" : "Review",
                line: reviewLine,
                disabled: sending,
                onSend: () => void coach.sendReview(),
              },
      };
    }
  }

  const reviewKeyword = session?.review?.target.focusKeyword ?? "";
  const showQuote =
    highlight &&
    (stageName === "ready" ||
      stageName === "working" ||
      stageName === "answer");
  const choosingForKeyword = coach.choosingFor === keyword;
  // The route from Tailor has to say what to do on whatever stage is open.
  const showKeyword =
    keyword &&
    view.status !== "empty" &&
    (choosingForKeyword || (showQuote && kind === "review"));

  return (
    <>
      {view.status !== "empty" && (
        <HighlightPicker
          highlights={highlights}
          current={highlight}
          menuRef={menuRef}
          onOpen={(item) => coach.openHighlight(item)}
        />
      )}
      <div className="coach-body" ref={bodyRef}>
        {showQuote && <HighlightQuote text={highlight.text} />}
        {showKeyword && (
          <KeywordLine
            keyword={keyword}
            choosing={choosingForKeyword}
            usedInNextReview={
              stageName === "answer" && keyword !== reviewKeyword
            }
            onRemove={() => {
              coach.setKeyword("");
              headingRef.current?.focus({ preventScroll: true });
            }}
            onReviewAgain={() => goTo("ready")}
          />
        )}
        {view.status === "empty" && (
          <StageHeading headingRef={headingRef}>
            Add a highlight in Content first.
          </StageHeading>
        )}
        {view.status === "otherResume" && (
          <StaleStage
            headingRef={headingRef}
            heading={`This ${view.session.kind === "shorten" ? "short version" : "review"} is for “${view.session.resumeTitle}”`}
            session={view.session}
            highlight={null}
          />
        )}
        {stageName === "working" && (
          <WorkingStage
            headingRef={headingRef}
            heading={
              ai.activeKind === "analyze"
                ? "Reading your highlight"
                : kind === "shorten"
                  ? "Shortening your highlight"
                  : session?.answers.some((answer) => answer.trim())
                    ? "Writing with your answers"
                    : "Writing with your feedback"
            }
          />
        )}
        {stageName === "changed" && session && (
          <StaleStage
            headingRef={headingRef}
            heading={
              kind === "shorten"
                ? "This highlight changed after it was shortened"
                : "This highlight changed after the review"
            }
            session={session}
            highlight={highlight}
          />
        )}
        {stageName === "ready" && highlight && kind === "shorten" && (
          <ShortenStage
            headingRef={headingRef}
            text={highlight.text}
            currentVersion={shortenValues.currentRewrite}
            onReviewInstead={reviewInstead}
          />
        )}
        {stageName === "ready" && kind === "review" && (
          <ReadyStage
            headingRef={headingRef}
            hasReview={Boolean(session?.review)}
          >
            {missingKeywords.length > 0 && (
              <details className="coach-more">
                <summary>Add a target keyword</summary>
                <div className="field">
                  <label htmlFor="coach-keyword-select">
                    Keyword from the job description
                  </label>
                  <select
                    id="coach-keyword-select"
                    value={
                      missingKeywords.some(({ term }) => term === keyword)
                        ? keyword
                        : ""
                    }
                    onChange={(event) => coach.setKeyword(event.target.value)}
                  >
                    <option value="">None</option>
                    {missingKeywords.map(({ term }) => (
                      <option key={term} value={term}>
                        {term}
                      </option>
                    ))}
                  </select>
                </div>
              </details>
            )}
          </ReadyStage>
        )}
        {stageName === "answer" && session?.review && (
          <AnswerStage
            key={session.id}
            headingRef={headingRef}
            review={session.review}
            session={session}
            onAnswer={(index, value) =>
              coach.changeAnswer(session.id, index, value)
            }
            onFeedback={(value) => coach.changeFeedback(session.id, value)}
          />
        )}
        {(stageName === "decide" || stageName === "answersChanged") &&
          session && (
            <DecideStage
              key={session.id}
              headingRef={headingRef}
              session={session}
              busy={sending}
              onUseFirst={() => coach.applyWording("first")}
              onDraft={(draft) => coach.changeDraft(session.id, draft)}
              onShortenAgain={() => goTo("ready")}
              onEditInContent={() => highlight && onEditHighlight(highlight)}
              onReviewInstead={reviewInstead}
            />
          )}
        {stageName === "done" && session?.applied && (
          <DoneStage
            headingRef={headingRef}
            text={session.applied.text}
            next={following.next}
          />
        )}
      </div>
      <div ref={barRef}>
        <ActionBar
          content={content}
          others={others}
          longestSends={[
            {
              action: "Review again",
              line: describeRequest(
                { kind: "review", focusKeyword: "keyword" },
                recipients,
              ),
            },
            {
              action: "Rewrite",
              line: describeRequest(
                {
                  kind: "rewrite",
                  answers: ["answer"],
                  feedback: "feedback",
                  currentRewrite: "wording",
                },
                recipients,
              ),
            },
            {
              action: "Shorten again",
              line: describeRequest(
                { kind: "shorten", currentRewrite: "wording" },
                recipients,
              ),
            },
          ]}
        />
      </div>
    </>
  );
}
