import {
  Fragment,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import { Check, ClipboardPaste, Copy } from "lucide-react";
import { MAX_BULLET_RECOMMENDED_CHARS } from "../../audit";
import type { AprAnalysis, AprRefinement } from "../../model";
import {
  rewriteMatchesInputs,
  wordingToReview,
  type CoachSession,
} from "../../hooks/useCoachSessions";
import { Field } from "../editor/FieldPrimitives";
import { buildAprAgentPrompt, parseAprAgentAnswers } from "./aprAgentHandoff";
import {
  markUpChange,
  reviewGap,
  usableFirstWording,
  type AprPart,
  type Highlight,
} from "./coachModel";
import { GuardedButton } from "./SendButton";
import { findGroundingItem } from "./ProposalPrimitives";

type HeadingRef = RefObject<HTMLHeadingElement | null>;

export function StageHeading({
  headingRef,
  children,
}: {
  headingRef: HeadingRef;
  children: React.ReactNode;
}) {
  return (
    <h3 ref={headingRef} tabIndex={-1} className="coach-heading">
      {children}
    </h3>
  );
}

/** The highlight above a stage, kept short so the stage itself stays in view. */
export function HighlightQuote({ text }: { text: string }) {
  const textRef = useRef<HTMLParagraphElement>(null);
  const [expandedText, setExpandedText] = useState<string | null>(null);
  const [clipped, setClipped] = useState(false);
  const expanded = expandedText === text;

  useLayoutEffect(() => {
    const element = textRef.current;
    if (!element || expanded) return;
    const measure = () =>
      setClipped(element.scrollHeight > element.clientHeight + 1);
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, [text, expanded]);

  return (
    <blockquote className="coach-quote">
      <p ref={textRef} className={expanded ? "" : "coach-clamp"}>
        {text}
      </p>
      {(clipped || expanded) && (
        <button
          type="button"
          className="coach-link"
          aria-expanded={expanded}
          onClick={() => setExpandedText(expanded ? null : text)}
        >
          {expanded ? "Show less" : "Show full highlight"}
        </button>
      )}
    </blockquote>
  );
}

const TONE_PRESETS = [
  {
    label: "Less jargon",
    text: "Make it less jargony and more accessible for hiring managers and recruiters.",
  },
  {
    label: "More concise",
    text: "Make the wording tighter and more concise.",
  },
  {
    label: "Business impact",
    text: "Emphasize business and user impact over low-level implementation details.",
  },
];

export function ToneFields({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <div className="coach-tone">
      <Field
        label={label}
        value={value}
        onChange={onChange}
        multiline
        rows={2}
        maxLength={2_000}
        placeholder="For example: say it more simply, or lead with the business result"
        hint="This changes wording only. It never adds facts."
      />
      <div
        className="feedback-preset-row"
        role="group"
        aria-label="Wording suggestions"
      >
        {TONE_PRESETS.map((preset) => (
          <button
            key={preset.label}
            type="button"
            className="feedback-preset-chip"
            onClick={() => {
              const current = value.trim();
              if (current.includes(preset.text)) return;
              onChange(current ? `${current} ${preset.text}` : preset.text);
            }}
          >
            {preset.label}
          </button>
        ))}
      </div>
    </div>
  );
}

function QuestionField({
  question,
  value,
  rows,
  fieldRef,
  onChange,
}: {
  question: string;
  value: string;
  rows: number;
  fieldRef: (element: HTMLTextAreaElement | null) => void;
  onChange: (value: string) => void;
}) {
  const id = useId();
  const ownRef = useRef<HTMLTextAreaElement | null>(null);
  useLayoutEffect(() => {
    const element = ownRef.current;
    if (!element) return;
    // Shrinking the box to measure it can scroll the stage back.
    const stage = element.closest(".coach-body");
    const scrollTop = stage?.scrollTop ?? 0;
    element.style.height = "auto";
    const border = element.offsetHeight - element.clientHeight;
    if (element.scrollHeight > element.clientHeight) {
      element.style.height = `${element.scrollHeight + border}px`;
    }
    if (stage) stage.scrollTop = scrollTop;
  }, [value]);
  return (
    <div className="coach-question">
      <label htmlFor={id}>{question}</label>
      <textarea
        id={id}
        ref={(element) => {
          ownRef.current = element;
          fieldRef(element);
        }}
        rows={rows}
        maxLength={2_000}
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
    </div>
  );
}

function OtherToolDisclosure({
  review,
  onFill,
}: {
  review: AprAnalysis;
  onFill: (answers: { index: number; value: string }[]) => void;
}) {
  const [pasteOpen, setPasteOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [status, setStatus] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const total = review.questions.length;

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2_500);
    return () => window.clearTimeout(timer);
  }, [copied]);

  async function copyPrompt() {
    setError(null);
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error("Clipboard API unavailable");
      }
      await navigator.clipboard.writeText(
        buildAprAgentPrompt({
          role: review.target.role,
          bullet: review.target.bullet,
          focusKeyword: review.target.focusKeyword,
          questions: review.questions,
        }),
      );
      setCopied(true);
      setStatus(
        "Copied. Paste it into your other AI tool, then paste its reply here.",
      );
    } catch {
      setCopied(false);
      setStatus(null);
      setError(
        "ResumeSmith couldn't copy to the clipboard. Check the clipboard permission and try again.",
      );
    }
  }

  function fill() {
    const { answers } = parseAprAgentAnswers(draft, total);
    if (!answers.length) {
      setStatus(null);
      setError(
        "No matching answers found. Paste replies formatted as A1: ..., A2: ..., numbered lines, or JSON.",
      );
      return;
    }
    setError(null);
    setStatus(
      `Filled ${answers.length} of ${total} ${total === 1 ? "answer" : "answers"}. Check them before you send.`,
    );
    setDraft("");
    setPasteOpen(false);
    onFill(answers);
  }

  return (
    <details className="coach-more">
      <summary>Answer with another AI tool</summary>
      <p className="coach-note">
        Working from another machine? Copy these questions for another AI tool,
        then paste its full reply to fill in your answers. ResumeSmith does not
        contact that tool.
      </p>
      <div className="coach-row">
        <button
          type="button"
          className="button secondary small"
          onClick={() => void copyPrompt()}
        >
          {copied ? <Check size={13} /> : <Copy size={13} />}
          {copied ? "Prompt copied" : "Copy agent prompt"}
        </button>
        <button
          type="button"
          className="button secondary small"
          aria-expanded={pasteOpen}
          onClick={() => {
            setPasteOpen((current) => !current);
            setError(null);
          }}
        >
          <ClipboardPaste size={13} />
          {pasteOpen ? "Hide paste box" : "Paste answers"}
        </button>
      </div>
      {status && (
        <p className="coach-note" role="status">
          {status}
        </p>
      )}
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
      {pasteOpen && (
        <>
          <Field
            label="Paste agent reply"
            value={draft}
            onChange={setDraft}
            multiline
            rows={4}
            maxLength={12_000}
            placeholder="A1: ... A2: ..."
          />
          <button
            type="button"
            className="button secondary small"
            disabled={!draft.trim()}
            onClick={fill}
          >
            Fill answers
          </button>
        </>
      )}
    </details>
  );
}

const PART_LABELS: Record<AprPart, string> = {
  action: "Action",
  project: "Project",
  result: "Result",
};
const PARTS: AprPart[] = ["action", "project", "result"];

export function ReadyStage({
  headingRef,
  hasReview,
  children,
}: {
  headingRef: HeadingRef;
  hasReview: boolean;
  children?: React.ReactNode;
}) {
  return (
    <>
      <StageHeading headingRef={headingRef}>
        Find what would make this stronger
      </StageHeading>
      <p className="coach-text">
        {hasReview
          ? "A new review replaces these questions and your answers."
          : "You'll see how clear the action, project and result are, then answer up to five short questions."}
      </p>
      {children}
    </>
  );
}

export function ShortenStage({
  headingRef,
  text,
  currentVersion,
  onReviewInstead,
}: {
  headingRef: HeadingRef;
  text: string;
  currentVersion?: string;
  onReviewInstead: () => void;
}) {
  return (
    <>
      <StageHeading headingRef={headingRef}>
        Shorten to {MAX_BULLET_RECOMMENDED_CHARS} characters or less
      </StageHeading>
      <p className="coach-text">{text.trim().length} characters now.</p>
      {currentVersion && (
        <>
          <p className="coach-label">
            Current short version, {currentVersion.length} characters
          </p>
          <p className="coach-now">{currentVersion}</p>
        </>
      )}
      <button type="button" className="coach-link" onClick={onReviewInstead}>
        Get a full review instead
      </button>
    </>
  );
}

export function WorkingStage({
  headingRef,
  heading,
}: {
  headingRef: HeadingRef;
  heading: string;
}) {
  return (
    <>
      <StageHeading headingRef={headingRef}>{heading}</StageHeading>
      <p className="coach-text">
        This can take a few minutes. You can keep working on other highlights.
      </p>
      <div className="coach-progress" aria-hidden="true" />
    </>
  );
}

export function AnswerStage({
  headingRef,
  review,
  session,
  onAnswer,
  onFeedback,
}: {
  headingRef: HeadingRef;
  review: AprAnalysis;
  session: CoachSession;
  onAnswer: (index: number, value: string) => void;
  onFeedback: (value: string) => void;
}) {
  const fields = useRef<(HTMLTextAreaElement | null)[]>([]);
  const gap = reviewGap(review);
  const hasQuestions = review.questions.length > 0;
  return (
    <>
      <StageHeading headingRef={headingRef}>{gap.heading}</StageHeading>
      {gap.part && <p className="coach-text">{review[gap.part].feedback}</p>}
      <ul className="coach-ratings" aria-label="Review ratings">
        {PARTS.map((part) => (
          <li
            key={part}
            className={`coach-tag ${review[part].status === "clear" ? "" : "warn"}`}
          >
            {PART_LABELS[part]} {review[part].status}
          </li>
        ))}
      </ul>
      {hasQuestions && (
        <>
          <p className="coach-note">
            Answer what you can. Blank answers are not sent. “Not measured” is
            fine.
          </p>
          {review.questions.map((question, index) => (
            <QuestionField
              key={question}
              question={question}
              value={session.answers[index] ?? ""}
              rows={index === 0 ? 3 : 1}
              fieldRef={(element) => {
                fields.current[index] = element;
              }}
              onChange={(value) => onAnswer(index, value)}
            />
          ))}
        </>
      )}
      <details className="coach-more" open={!hasQuestions}>
        <summary>Set the tone</summary>
        <ToneFields
          label="How should the rewrite read?"
          value={session.feedback}
          onChange={onFeedback}
        />
      </details>
      {hasQuestions && (
        <OtherToolDisclosure
          review={review}
          onFill={(answers) => {
            for (const { index, value } of answers) onAnswer(index, value);
            fields.current[
              Math.min(...answers.map(({ index }) => index))
            ]?.focus();
          }}
        />
      )}
      <details className="coach-more">
        <summary>See the full review</summary>
        {PARTS.filter((part) => part !== gap.part).map((part) => (
          <p key={part} className="coach-note">
            <strong>
              {PART_LABELS[part]}, {review[part].status}.
            </strong>{" "}
            {review[part].feedback}
          </p>
        ))}
      </details>
    </>
  );
}

function RewriteText({ before, after }: { before: string; after: string }) {
  return (
    <>
      {markUpChange(before, after)
        .filter((span) => span.kind !== "removed")
        .map((span, index) => (
          <Fragment key={index}>
            {index > 0 && " "}
            {span.kind === "added" ? <ins>{span.text}</ins> : span.text}
          </Fragment>
        ))}
    </>
  );
}

/** The checker's verdict on one wording, never on another shown beside it. */
function FactCheck({ source }: { source: AprAnalysis | AprRefinement | null }) {
  if (source?.verificationWarning) {
    return <p className="inline-error">{source.verificationWarning}</p>;
  }
  const item = findGroundingItem(source?.verification, "rewrite");
  if (!item) {
    return <p className="coach-check">Not fact-checked. Read it closely.</p>;
  }
  const [label, note] =
    item.status === "supported"
      ? ["Facts match", "Every claim is in your highlight or answers."]
      : item.status === "inferred"
        ? ["Check this", item.note]
        : ["Not in your facts", item.note];
  return (
    <p className="coach-check">
      <span
        className={`coach-tag ${item.status === "supported" ? "" : item.status === "inferred" ? "warn" : "bad"}`}
      >
        {label}
      </span>{" "}
      {note}
    </p>
  );
}

export function DecideStage({
  headingRef,
  session,
  busy,
  onUseFirst,
  onDraft,
  onShortenAgain,
  onEditInContent,
  onReviewInstead,
}: {
  headingRef: HeadingRef;
  session: CoachSession;
  busy: boolean;
  onUseFirst: () => void;
  onDraft: (draft: string | null) => void;
  onShortenAgain: () => void;
  onEditInContent: () => void;
  onReviewInstead: () => void;
}) {
  const before = session.target.bullet;
  const after = wordingToReview(session) ?? "";
  const first =
    session.rewrite && session.review && usableFirstWording(session.review);
  const answersChanged = !!session.rewrite && !rewriteMatchesInputs(session);
  const length = after.trim().length;
  const drafting = session.draft !== null;
  const [firstOpen, setFirstOpen] = useState(false);
  return (
    <>
      <StageHeading headingRef={headingRef}>
        {answersChanged
          ? "Your answers changed after this rewrite"
          : "Does this say what you did?"}
      </StageHeading>
      <p className="coach-label">Now</p>
      <p className="coach-now">{before}</p>
      <section aria-label="Suggested rewrite">
        <p className="coach-label">Rewrite</p>
        <p className="coach-rewrite">
          <RewriteText before={before} after={after} />
        </p>
      </section>
      <FactCheck source={session.rewrite?.value ?? session.review} />
      {session.kind === "shorten" && (
        <>
          <p className="coach-check">
            {length} of {MAX_BULLET_RECOMMENDED_CHARS} characters
          </p>
          {length > MAX_BULLET_RECOMMENDED_CHARS && (
            <p className="coach-row">
              <span>Still {length} characters.</span>
              <button
                type="button"
                className="coach-link"
                onClick={onShortenAgain}
              >
                Shorten again
              </button>
              <button
                type="button"
                className="coach-link"
                onClick={onEditInContent}
              >
                Edit in Content
              </button>
            </p>
          )}
          <button
            type="button"
            className="coach-link"
            onClick={onReviewInstead}
          >
            Get a full review instead
          </button>
        </>
      )}
      {session.review && !answersChanged && (
        <details className="coach-more" open={drafting}>
          <summary
            onClick={(event) => {
              event.preventDefault();
              onDraft(drafting ? null : session.feedback);
            }}
          >
            Ask for a different version
          </summary>
          {drafting && (
            <ToneFields
              label="What should be different?"
              value={session.draft ?? ""}
              onChange={onDraft}
            />
          )}
        </details>
      )}
      {first && (
        <details className="coach-more" open={firstOpen}>
          <summary
            onClick={(event) => {
              event.preventDefault();
              setFirstOpen(!firstOpen);
            }}
          >
            See the AI's first wording
          </summary>
          <p className="coach-now">{first}</p>
          <FactCheck source={session.review} />
          {/* Added on opening, so its guard starts when it can be pressed. */}
          {firstOpen && (
            <GuardedButton
              label="Use first wording"
              className="button secondary small"
              disabled={busy}
              onPress={onUseFirst}
            />
          )}
        </details>
      )}
    </>
  );
}

export function DoneStage({
  headingRef,
  text,
  next,
}: {
  headingRef: HeadingRef;
  text: string;
  next: Highlight | null;
}) {
  return (
    <>
      <StageHeading headingRef={headingRef}>
        Your resume is updated
      </StageHeading>
      <p className="coach-rewrite">{text}</p>
      {next && (
        <>
          <p className="coach-label">Next without a result</p>
          <p className="coach-now">
            <strong>{next.entryLabel}</strong>
            <span className="coach-clamp">{next.text}</span>
          </p>
        </>
      )}
    </>
  );
}

/** A review that no longer describes the open resume. Read-only by design. */
export function StaleStage({
  headingRef,
  heading,
  session,
  highlight,
}: {
  headingRef: HeadingRef;
  heading: string;
  session: CoachSession;
  /** The highlight as it is now, when its resume is open. */
  highlight: Highlight | null;
}) {
  const answers = (session.review?.questions ?? []).flatMap(
    (question, index) => {
      const answer = session.answers[index]?.trim();
      return answer ? [{ question, answer }] : [];
    },
  );
  const wording = wordingToReview(session);
  const textChanged = highlight?.text !== session.target.bullet;
  return (
    <>
      <StageHeading headingRef={headingRef}>{heading}</StageHeading>
      {!highlight ? (
        <p className="coach-text">
          Open that resume to continue where you left off.
        </p>
      ) : textChanged ? null : (
        <p className="coach-text">
          Its role is now “{highlight.role || highlight.entryLabel}”. It was “
          {session.target.role || "Untitled role"}”.
        </p>
      )}
      {(!highlight || textChanged) && (
        <>
          <p className="coach-label">{highlight ? "It said" : "Highlight"}</p>
          <p className="coach-now">{session.target.bullet}</p>
        </>
      )}
      {highlight && textChanged && (
        <>
          <p className="coach-label">It says now</p>
          <p className="coach-now">{highlight.text}</p>
        </>
      )}
      {answers.length > 0 && (
        <details className="coach-more">
          <summary>See your answers</summary>
          {highlight && (
            <p className="coach-note">
              These are kept until a new review arrives.
            </p>
          )}
          {answers.map(({ question, answer }) => (
            <p key={question} className="coach-note">
              <strong>{question}</strong> {answer}
            </p>
          ))}
        </details>
      )}
      {wording && (
        <>
          <p className="coach-label">Rewrite</p>
          <p className="coach-now">{wording}</p>
        </>
      )}
    </>
  );
}
