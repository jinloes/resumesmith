import { useLayoutEffect, useRef } from "react";
import { estimatePageCount, resumeWithoutCuts, type Resume } from "../../model";
import {
  hasDraftFacts,
  MISSING_FACTS_MESSAGE,
  type StudioAi,
} from "../../hooks/useStudioAiWorkflows";
import { useSendFocus, useStageFocus } from "../../hooks/useStageFocus";
import { Field } from "../editor/FieldPrimitives";
import { ActionBar, BarLink, CancelLink, type BarContent } from "./ActionBar";
import { StageHeading, ToneFields } from "./CoachStages";
import {
  busyElsewhereText,
  countSelected,
  describeRequest,
  pagesText,
  recipientsLabel,
  sendLabel,
  setupText,
  type ProviderSetup,
  type SendRequest,
  type TailorTask,
} from "./coachModel";
import { CutResult, LengthFields } from "./CutSuggestionsSection";
import { KeywordTriageCard, type KeywordEntry } from "./KeywordTriageCard";
import {
  RoleResult,
  SummaryResult,
  WholeResumeResult,
} from "./RewriteProposalsSection";
import { GuardedButton, GuardedLink } from "./SendButton";

const TASKS: { id: TailorTask; label: string; detail: string }[] = [
  {
    id: "resume",
    label: "Whole resume",
    detail: "Rewords the summary and every highlight",
  },
  {
    id: "summary",
    label: "Summary only",
    detail: "Three versions to choose from",
  },
  {
    id: "role",
    label: "One role or project",
    detail: "Rewords its highlights",
  },
  {
    id: "length",
    label: "Length",
    detail: "Suggests which highlights to leave out",
  },
];

const WORKING_HEADINGS: Record<TailorTask, string> = {
  resume: "Rewording your resume",
  summary: "Writing three summaries",
  role: "Rewording these highlights",
  length: "Ranking your highlights",
};

const RESULT_HEADINGS: Record<TailorTask, string> = {
  resume: "Does this say what you did?",
  summary: "Which summary fits best?",
  role: "Does this say what you did?",
  length: "What can the shorter copy leave out?",
};

export function TailorPanel({
  resume,
  ai,
  setup,
  panelRef,
  keywords,
  latestHistoryId,
  onChangeResume,
  onCreateTrimmedCopy,
  onUndoApplied,
}: {
  resume: Resume;
  ai: StudioAi;
  setup: ProviderSetup;
  panelRef: React.RefObject<HTMLElement | null>;
  keywords: {
    active: KeywordEntry[];
    matched: KeywordEntry[];
    missing: KeywordEntry[];
    skipped: KeywordEntry[];
  };
  latestHistoryId: string | null;
  onChangeResume: (resume: Resume) => void;
  onCreateTrimmedCopy: () => void;
  onUndoApplied: () => void;
}) {
  const { tailor, activeOwner, busy, recipients } = ai;
  const { task } = tailor;
  const headingRef = useRef<HTMLHeadingElement>(null);
  const keywordsRef = useRef<HTMLHeadingElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);

  const working =
    activeOwner?.type === "tailor" &&
    activeOwner.task === task &&
    activeOwner.resumeId === resume.id;
  const signingIn = busy === "login";
  const screen = working ? "working" : tailor.screen;
  useStageFocus({
    panelRef,
    bodyRef,
    headingRef,
    subject: resume.id,
    stage: screen,
    interruption: signingIn ? "login" : "",
  });
  const focusSend = useSendFocus({
    barRef,
    headingRef,
    hasMessage: Boolean(tailor.message),
  });

  const { assistantFocus, clearAssistantFocus } = ai;
  useLayoutEffect(() => {
    if (!assistantFocus) return;
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
    if (assistantFocus === "keywords" && keywordsRef.current) {
      keywordsRef.current.focus();
      keywordsRef.current.scrollIntoView?.({ block: "nearest" });
    } else {
      headingRef.current?.focus({ preventScroll: true });
    }
    clearAssistantFocus();
  }, [assistantFocus, clearAssistantFocus]);

  const entries = [
    ...resume.experience.map((entry) => ({
      id: entry.id,
      label: `${entry.role || "Untitled role"}${entry.company ? ` · ${entry.company}` : ""}`,
      bullets: entry.bullets,
      type: "role" as const,
    })),
    ...resume.projects.map((entry) => ({
      id: entry.id,
      label: `Project: ${entry.name || "Untitled project"}`,
      bullets: entry.bullets,
      type: "project" as const,
    })),
  ];
  const entry = entries.find(({ id }) => id === tailor.roleId) ?? null;
  const entryType = entry?.type ?? "role";
  const currentPages = estimatePageCount(resume).pages;

  const requestFor = (id: TailorTask, atLongest = false): SendRequest => {
    const jobDescription =
      resume.jobDescription.trim() || (atLongest ? "description" : undefined);
    const feedback =
      tailor.instructions.trim() || (atLongest ? "feedback" : undefined);
    return id === "role"
      ? {
          kind: "tailor",
          task: id,
          entry: entryType,
          jobDescription,
          feedback,
        }
      : { kind: "tailor", task: id, jobDescription, feedback };
  };
  const actionFor: Record<TailorTask, string> = {
    resume: resume.jobDescription.trim() ? "Tailor" : "Polish",
    summary: "Write 3 summaries",
    role: `Rewrite this ${entryType}`,
    length: "Suggest cuts",
  };
  const line = describeRequest(requestFor(task), recipients);
  const sending = Boolean(busy);

  const cancel = (
    <CancelLink
      onCancel={() => {
        // Cancel goes away, and cancelling another request leaves this stage as is.
        headingRef.current?.focus({ preventScroll: true });
        void ai.cancelActiveRequest();
      }}
    />
  );
  const back = (
    <BarLink label="Back" onClick={() => tailor.showScreen("inputs")} />
  );
  const discard = <GuardedLink label="Discard" onPress={tailor.discard} />;

  const cuts = tailor.cutSuggestions;
  const selectedCuts = cuts
    ? cuts.value.cuts.filter((_, index) => cuts.selection[index])
    : [];

  /** The count and action for the result on screen. */
  function resultContent(): { text: string; label: string; ready: boolean } {
    if (task === "resume" && tailor.suggestion) {
      const { selected, total } = countSelected(tailor.suggestion.selection);
      return {
        text: `${selected} of ${total} selected`,
        label: "Use selected changes",
        ready: selected > 0,
      };
    }
    if (task === "role" && tailor.roleSuggestion) {
      const { selection } = tailor.roleSuggestion;
      const selected = selection.filter(Boolean).length;
      return {
        text: `${selected} of ${selection.length} selected`,
        label: "Use selected changes",
        ready: selected > 0,
      };
    }
    if (task === "length" && cuts) {
      const pages = estimatePageCount(
        resumeWithoutCuts(cuts.resume, selectedCuts),
      ).pages;
      const over =
        pages > tailor.cutTarget
          ? ` That is still over ${tailor.cutTarget === 1 ? "one page" : "two pages"}, so tick more or shorten other sections.`
          : "";
      return {
        text: `${selectedCuts.length} of ${cuts.value.cuts.length} ticked. The copy would be ${pagesText(pages)}.${over}`,
        label: "Create shorter copy",
        ready: selectedCuts.length > 0,
      };
    }
    return {
      text: "Choose one",
      label: "Use this summary",
      ready: tailor.summaryChoice !== null,
    };
  }

  const disabledSend = (
    <button type="button" className="button primary" disabled>
      {sendLabel(actionFor[task], line)}
    </button>
  );
  let content: BarContent;
  let others: React.ReactNode = null;

  if (signingIn) {
    content = { type: "message", text: "Waiting for GitHub sign-in…" };
    others = cancel;
  } else if (working) {
    content = {
      type: "message",
      text: `Sent to ${recipientsLabel(line.recipients)}. Nothing changes until you decide.`,
    };
    others = cancel;
  } else if (ai.isRequestRunning) {
    content = {
      type: "message",
      text: busyElsewhereText(
        activeOwner,
        activeOwner?.type === "coach"
          ? ai.coach.describeSession(activeOwner.sessionId)
          : null,
        resume.id,
        busy === "importCleanup",
      ),
    };
    others = cancel;
  } else if (tailor.message?.type === "failed") {
    content = {
      type: "failed",
      failure: tailor.message.failure,
      provider: recipients.primary,
      onRetry: () => {
        focusSend();
        tailor.clearMessage();
        tailor.showScreen("inputs");
      },
      onSignIn: () => void ai.login(),
      onOpenSettings: () => ai.openAssistant("settings", "heading"),
    };
  } else if (tailor.screen === "done") {
    content = {
      type: "message",
      text: "",
      main: (
        <button
          type="button"
          className="button primary"
          onClick={(event) => {
            if (event.detail <= 1) tailor.startOver();
          }}
        >
          Tailor something else
        </button>
      ),
    };
    if (
      tailor.applied?.undoable &&
      tailor.applied.historyId === latestHistoryId
    ) {
      content.text = "Undo puts your earlier wording back.";
      others = <GuardedLink label="Undo" onPress={onUndoApplied} />;
    }
  } else if (tailor.screen === "result" && tailor.stale) {
    content = {
      type: "message",
      text: "Your resume changed. Ask again for new suggestions.",
      main: (
        <button
          type="button"
          className="button primary"
          onClick={() => tailor.showScreen("inputs")}
        >
          Back
        </button>
      ),
    };
    others = discard;
  } else if (tailor.screen === "result") {
    const { text, label, ready } = resultContent();
    content = {
      type: "message",
      text,
      main: (
        <GuardedButton
          label={label}
          disabled={!ready || sending}
          onPress={() =>
            task === "length" ? onCreateTrimmedCopy() : tailor.apply(task)
          }
        />
      ),
    };
    others = (
      <>
        {back}
        {discard}
      </>
    );
  } else {
    if (tailor.hasResult) {
      others = (
        <BarLink
          label="See suggestions"
          onClick={() => tailor.showScreen("result")}
        />
      );
    }
    const unavailable = setupText(setup, recipients.primary, "Tailoring");
    const missing =
      task === "role"
        ? entry
          ? null
          : "Add a role or project in Content first."
        : !hasDraftFacts(resume)
          ? MISSING_FACTS_MESSAGE
          : task === "length" && currentPages <= tailor.cutTarget
            ? `This resume already fits: ${pagesText(currentPages)}.`
            : null;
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
    } else if (missing) {
      content = { type: "message", text: missing, main: disabledSend };
    } else {
      content = {
        type: "send",
        status: tailor.message?.type === "cancelled" ? "Cancelled." : undefined,
        send: {
          action: actionFor[task],
          line,
          disabled: sending,
          onSend: () => void tailor.send(),
        },
      };
    }
  }

  const suggestedEntry = entries.find(
    ({ id }) => id === tailor.roleSuggestion?.value.entryId,
  );

  return (
    <>
      <div className="coach-body" ref={bodyRef}>
        {screen === "inputs" && (
          <>
            <StageHeading headingRef={headingRef}>
              What should change?
            </StageHeading>
            <fieldset className="coach-choices">
              <legend className="visually-hidden">What should change?</legend>
              {TASKS.map(({ id, label, detail }) => (
                <div key={id} className="coach-choice">
                  <label>
                    <input
                      type="radio"
                      name="tailor-task"
                      checked={task === id}
                      onChange={() => tailor.selectTask(id)}
                    />
                    <span>
                      <strong>{label}</strong>
                      <span className="coach-choice-text">{detail}</span>
                    </span>
                  </label>
                </div>
              ))}
            </fieldset>
            {task === "role" && entries.length > 0 && (
              <div className="field">
                <label htmlFor="tailor-role">Role or project to reword</label>
                <select
                  id="tailor-role"
                  value={tailor.roleId}
                  onChange={(event) => tailor.selectRole(event.target.value)}
                >
                  {entries.map(({ id, label }) => (
                    <option key={id} value={id}>
                      {label}
                    </option>
                  ))}
                </select>
              </div>
            )}
            {task === "length" && (
              <LengthFields
                currentPages={currentPages}
                target={tailor.cutTarget}
                onChangeTarget={tailor.changeCutTarget}
              />
            )}
            <Field
              label="Job description"
              value={resume.jobDescription}
              onChange={(jobDescription) => {
                tailor.clearAllMessages();
                onChangeResume({ ...resume, jobDescription });
              }}
              multiline
              rows={6}
              maxLength={20_000}
              placeholder="Paste the job description"
              hint="Optional. Leave it empty for a general polish."
            />
            {task === "resume" && resume.jobDescription.trim() && (
              <KeywordTriageCard
                resume={resume}
                activeKeywords={keywords.active}
                matchedKeywords={keywords.matched}
                missingKeywords={keywords.missing}
                skippedKeywords={keywords.skipped}
                headingRef={keywordsRef}
                onChange={(next) => {
                  tailor.clearAllMessages();
                  onChangeResume(next);
                }}
                onCoachKeyword={(term) => {
                  ai.coach.setKeyword(term, true);
                  ai.openAssistant("coach", "highlightMenu");
                }}
              />
            )}
            <details className="coach-more">
              <summary>Set the tone</summary>
              <ToneFields
                label="How should the wording read?"
                value={tailor.instructions}
                onChange={tailor.changeInstructions}
              />
            </details>
          </>
        )}
        {screen === "working" && (
          <>
            <StageHeading headingRef={headingRef}>
              {WORKING_HEADINGS[task]}
            </StageHeading>
            <p className="coach-text">This can take a few minutes.</p>
            <div className="coach-progress" aria-hidden="true" />
          </>
        )}
        {screen === "result" && (
          <>
            <StageHeading headingRef={headingRef}>
              {RESULT_HEADINGS[task]}
            </StageHeading>
            {task === "resume" && tailor.suggestion && (
              <WholeResumeResult
                resume={resume}
                proposal={tailor.suggestion.value}
                selection={tailor.suggestion.selection}
                onChangeSelection={tailor.changeSelection}
              />
            )}
            {task === "summary" && tailor.summarySuggestion && (
              <SummaryResult
                proposal={tailor.summarySuggestion.value}
                choice={tailor.summaryChoice}
                disabled={tailor.stale}
                onChoose={tailor.chooseSummary}
              />
            )}
            {task === "role" && tailor.roleSuggestion && (
              <RoleResult
                name={suggestedEntry?.label ?? ""}
                original={suggestedEntry?.bullets ?? []}
                proposal={tailor.roleSuggestion.value}
                selection={tailor.roleSuggestion.selection}
                onChangeSelection={tailor.changeRoleSelection}
              />
            )}
            {task === "length" && cuts && (
              <CutResult
                review={cuts}
                disabled={tailor.stale}
                onChangeSelection={tailor.changeCutSelection}
              />
            )}
          </>
        )}
        {screen === "done" && (
          <>
            <StageHeading headingRef={headingRef}>
              Your resume is updated
            </StageHeading>
            <p className="coach-text">
              The changes you chose are in your resume.
            </p>
          </>
        )}
      </div>
      <div ref={barRef}>
        <ActionBar
          content={content}
          others={others}
          longestSends={TASKS.map(({ id }) => ({
            action: actionFor[id],
            line: describeRequest(requestFor(id, true), recipients),
          }))}
        />
      </div>
    </>
  );
}
