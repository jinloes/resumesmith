import { useEffect, useRef, useState } from "react";
import {
  Check,
  CheckCheck,
  ClipboardPaste,
  Copy,
  LoaderCircle,
  ShieldCheck,
  Sparkles,
  X,
} from "lucide-react";
import {
  projectRoleLabel,
  type AprAnalysis,
  type AprRefinement,
  type AprTarget,
  type Resume,
} from "../../model";
import { desktop } from "../../platform";
import { Field } from "../Editor";
import { buildAprAgentPrompt, parseAprAgentAnswers } from "./aprAgentHandoff";
import type { KeywordEntry } from "./KeywordTriageCard";
import {
  findGroundingItem,
  GroundingBadge,
  type AiBusyKind,
} from "./ProposalPrimitives";

export function AprCoachingSection({
  sectionRef,
  resume,
  activeProviderLabel,
  factCheckLabel,
  secondRecipient,
  providerReady,
  busy,
  missingKeywords,
  aprFocusKeyword,
  onSetAprFocusKeyword,
  aprTarget,
  onSelectApr,
  aprConsent,
  onAprConsent,
  onAnalyzeApr,
  aprAnalysis,
  aprStale,
  onApplyApr,
  onDiscardApr,
  aprAnswers,
  onAprAnswer,
  aprFeedback = "",
  onAprFeedback,
  aprRefinementConsent,
  onAprRefinementConsent,
  onRefineApr,
  aprRefinement,
  aprRefinementStale,
  onApplyAprRefinement,
}: {
  sectionRef: React.RefObject<HTMLElement | null>;
  resume: Resume;
  activeProviderLabel: string;
  factCheckLabel: string | null;
  /** Set only when fact-checking brings in a second provider. */
  secondRecipient: string | null;
  providerReady: boolean;
  busy: AiBusyKind;
  missingKeywords: KeywordEntry[];
  aprFocusKeyword: string;
  onSetAprFocusKeyword: (value: string) => void;
  aprTarget: AprTarget | null;
  onSelectApr: (target: AprTarget) => void;
  aprConsent: boolean;
  onAprConsent: (value: boolean) => void;
  onAnalyzeApr: () => void;
  aprAnalysis: AprAnalysis | null;
  aprStale: boolean;
  onApplyApr: () => void;
  onDiscardApr: () => void;
  aprAnswers: string[];
  onAprAnswer: (index: number, value: string) => void;
  aprFeedback?: string;
  onAprFeedback?: (value: string) => void;
  aprRefinementConsent: boolean;
  onAprRefinementConsent: (value: boolean) => void;
  onRefineApr: () => void;
  aprRefinement: AprRefinement | null;
  aprRefinementStale: boolean;
  onApplyAprRefinement: () => void;
}) {
  const requestCardRef = useRef<HTMLDivElement>(null);
  const [pasteOpen, setPasteOpen] = useState(false);
  const [pasteDraft, setPasteDraft] = useState("");
  const [handoffStatus, setHandoffStatus] = useState<string | null>(null);
  const [handoffError, setHandoffError] = useState<string | null>(null);
  const [copiedPrompt, setCopiedPrompt] = useState(false);
  const [prevAnalysis, setPrevAnalysis] = useState<AprAnalysis | null>(
    aprAnalysis,
  );
  if (aprAnalysis !== prevAnalysis) {
    setPrevAnalysis(aprAnalysis);
    setPasteOpen(false);
    setPasteDraft("");
    setHandoffStatus(null);
    setHandoffError(null);
    setCopiedPrompt(false);
  }

  useEffect(() => {
    if (!copiedPrompt) return;
    const timer = window.setTimeout(() => setCopiedPrompt(false), 2_500);
    return () => window.clearTimeout(timer);
  }, [copiedPrompt]);

  async function handleCopyAgentPrompt() {
    if (!aprAnalysis) return;
    const prompt = buildAprAgentPrompt({
      role: aprAnalysis.target.role,
      bullet: aprAnalysis.target.bullet,
      focusKeyword: aprAnalysis.target.focusKeyword,
      questions: aprAnalysis.questions,
    });
    setHandoffError(null);
    try {
      if (!navigator.clipboard?.writeText) {
        throw new Error("Clipboard API unavailable");
      }
      await navigator.clipboard.writeText(prompt);
      setCopiedPrompt(true);
      setHandoffStatus(
        "Copied prompt for your external AI agent. Paste its reply below when ready.",
      );
    } catch {
      setCopiedPrompt(false);
      setHandoffStatus(null);
      setHandoffError(
        "Could not write to the clipboard automatically. Check browser/system clipboard permissions and try again.",
      );
    }
  }

  function handleImportPastedAnswers() {
    if (!aprAnalysis) return;
    const { answers } = parseAprAgentAnswers(
      pasteDraft,
      aprAnalysis.questions.length,
    );
    if (answers.length === 0) {
      setHandoffStatus(null);
      setHandoffError(
        "No matching answers found. Paste replies formatted as A1: ..., A2: ..., numbered lines, or JSON.",
      );
      return;
    }
    for (const { index, value } of answers) {
      onAprAnswer(index, value);
    }
    setHandoffError(null);
    setHandoffStatus(
      `Filled ${answers.length} of ${aprAnalysis.questions.length} ${aprAnalysis.questions.length === 1 ? "answer" : "answers"}. Review them before refining.`,
    );
    setPasteDraft("");
    setPasteOpen(false);
  }

  useEffect(() => {
    if (!aprTarget) return;
    const reducedMotion =
      typeof window !== "undefined" &&
      typeof window.matchMedia === "function" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    requestCardRef.current?.scrollIntoView?.({
      behavior: reducedMotion ? "auto" : "smooth",
      block: "nearest",
    });
  }, [aprTarget]);

  function summarizeBulletOption(text: string): string {
    const collapsed = text.replace(/\s+/g, " ").trim();
    return collapsed.length > 96 ? `${collapsed.slice(0, 93)}…` : collapsed;
  }

  const accomplishmentGroups = [
    ...resume.experience
      .map((experience) => {
        const items = experience.bullets
          .map((text, bulletIndex) => ({ text, bulletIndex }))
          .filter(({ text }) => text.trim())
          .map(({ text, bulletIndex }) => ({
            key: `${experience.id}::${bulletIndex}`,
            label: summarizeBulletOption(text),
            target: {
              resumeId: resume.id,
              experienceId: experience.id,
              bulletIndex,
              role: experience.role,
              bullet: text,
              ...(aprFocusKeyword ? { focusKeyword: aprFocusKeyword } : {}),
            } satisfies AprTarget,
          }));
        return {
          id: experience.id,
          label: experience.role.trim() || "Untitled role",
          items,
        };
      })
      .filter((group) => group.items.length > 0),
    ...resume.projects
      .map((project) => {
        const roleLabel = projectRoleLabel(project);
        const items = project.bullets
          .map((text, bulletIndex) => ({ text, bulletIndex }))
          .filter(({ text }) => text.trim())
          .map(({ text, bulletIndex }) => ({
            key: `${project.id}::${bulletIndex}`,
            label: summarizeBulletOption(text),
            target: {
              resumeId: resume.id,
              experienceId: project.id,
              bulletIndex,
              role: roleLabel,
              bullet: text,
              ...(aprFocusKeyword ? { focusKeyword: aprFocusKeyword } : {}),
            } satisfies AprTarget,
          }));
        return {
          id: project.id,
          label: project.name.trim() || "Untitled project",
          items,
        };
      })
      .filter((group) => group.items.length > 0),
  ];

  const accomplishmentByKey = new Map(
    accomplishmentGroups.flatMap((group) =>
      group.items.map((item) => [item.key, item.target] as const),
    ),
  );
  const selectedAccomplishmentKey =
    aprTarget && aprTarget.resumeId === resume.id
      ? `${aprTarget.experienceId}::${aprTarget.bulletIndex}`
      : "";
  const validSelectedKey = accomplishmentByKey.has(selectedAccomplishmentKey)
    ? selectedAccomplishmentKey
    : "";

  return (
    <section
      ref={sectionRef}
      className="apr-section"
      aria-labelledby="apr-heading"
    >
      <div className="card-heading">
        <div>
          <span className="eyebrow">ACTION · PROJECT · RESULT</span>
          <h2 id="apr-heading">Analyze accomplishments</h2>
        </div>
      </div>
      <p className="fine-print">
        Review one accomplishment at a time for a specific action, meaningful
        project, and supported result. {activeProviderLabel} may suggest
        improvements, but you decide whether to apply them.
      </p>
      {aprFocusKeyword && (
        <div className="apr-keyword-banner">
          <span>
            Target skill focus: <strong>{aprFocusKeyword}</strong>
          </span>
          <button
            type="button"
            className="text-button"
            aria-label="Clear target skill focus"
            onClick={() => {
              onSetAprFocusKeyword("");
              if (aprTarget?.focusKeyword) {
                const clean = { ...aprTarget };
                delete clean.focusKeyword;
                onSelectApr(clean);
              }
            }}
          >
            <X size={12} /> Clear
          </button>
        </div>
      )}
      {accomplishmentGroups.length > 0 ? (
        <div className="field apr-accomplishment-picker">
          <label htmlFor="apr-accomplishment-select">
            Accomplishment to coach
          </label>
          <select
            id="apr-accomplishment-select"
            value={validSelectedKey}
            disabled={Boolean(busy)}
            onChange={(event) => {
              const key = event.target.value;
              if (!key) {
                onDiscardApr();
                return;
              }
              const next = accomplishmentByKey.get(key);
              if (next) onSelectApr(next);
            }}
          >
            <option value="">Select an accomplishment…</option>
            {accomplishmentGroups.map((group) => (
              <optgroup key={group.id} label={group.label}>
                {group.items.map((item) => (
                  <option key={item.key} value={item.key}>
                    {item.label}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
          {!aprTarget && (
            <p className="fine-print">
              Pick an accomplishment above, or click{" "}
              <strong>Coach with APR</strong> under any highlight on the Content
              tab.
            </p>
          )}
        </div>
      ) : (
        <p className="fine-print">
          Add a nonempty experience or project accomplishment on the Content tab
          to analyze it.
        </p>
      )}
      {aprTarget && (
        <div ref={requestCardRef} className="apr-request-card">
          <div className="card-heading">
            <h3>Selected accomplishment</h3>
            <button
              type="button"
              className="icon-button"
              aria-label="Clear selected accomplishment"
              onClick={onDiscardApr}
            >
              <X size={16} />
            </button>
          </div>
          <blockquote>{aprTarget.bullet}</blockquote>
          {missingKeywords.length > 0 && (
            <div className="field apr-keyword-picker">
              <label htmlFor="apr-focus-keyword-select">
                Optional target job keyword for follow-up questions
              </label>
              <select
                id="apr-focus-keyword-select"
                value={aprTarget.focusKeyword ?? ""}
                disabled={busy === "analyze" || !desktop}
                onChange={(e) => {
                  const kw = e.target.value.trim();
                  onSetAprFocusKeyword(kw);
                  const nextTarget: AprTarget = {
                    resumeId: aprTarget.resumeId,
                    experienceId: aprTarget.experienceId,
                    bulletIndex: aprTarget.bulletIndex,
                    role: aprTarget.role,
                    bullet: aprTarget.bullet,
                    ...(kw ? { focusKeyword: kw } : {}),
                  };
                  onSelectApr(nextTarget);
                }}
              >
                <option value="">None (general APR review)</option>
                {missingKeywords.map(({ term }) => (
                  <option key={term} value={term}>
                    {term}
                  </option>
                ))}
              </select>
            </div>
          )}
          <p className="privacy-note apr-disclosure">
            <ShieldCheck size={18} />
            <span>
              {aprTarget.focusKeyword
                ? `Only this bullet, the role “${aprTarget.role || "Untitled role"}”, and target keyword “${aprTarget.focusKeyword}”`
                : `Only this bullet and the role “${aprTarget.role || "Untitled role"}”`}{" "}
              will be sent to {activeProviderLabel}. Resume IDs and the bullet
              position stay local.
              {factCheckLabel &&
                ` ${factCheckLabel} also receives the role, bullet, and AI rewrite, to fact-check it.`}
            </span>
          </p>
          <label className="consent-check">
            <input
              type="checkbox"
              checked={aprConsent}
              onChange={(event) => onAprConsent(event.target.checked)}
              disabled={busy === "analyze" || !desktop}
            />
            <span>
              Send this selected bullet and role
              {aprTarget.focusKeyword
                ? ` (with target keyword “${aprTarget.focusKeyword}”)`
                : ""}{" "}
              to {activeProviderLabel}
              {secondRecipient &&
                `, and the role and bullet to ${secondRecipient},`}{" "}
              for this APR request.
            </span>
          </label>
          <button
            type="button"
            className="button primary generate-button"
            disabled={
              !desktop || !providerReady || !aprConsent || Boolean(busy)
            }
            onClick={onAnalyzeApr}
          >
            {busy === "analyze" ? (
              <LoaderCircle className="spin" size={17} />
            ) : (
              <Sparkles size={17} />
            )}
            {busy === "analyze"
              ? "Analyzing accomplishment…"
              : "Confirm APR analysis"}
          </button>
          {!desktop && (
            <p className="fine-print" role="status">
              APR analysis is available only in the desktop app.
            </p>
          )}
          {desktop && !providerReady && (
            <p className="fine-print" role="status">
              Configure {activeProviderLabel} in Provider Setup before running
              APR analysis.
            </p>
          )}
        </div>
      )}
      {aprAnalysis && (
        <section className="apr-analysis" aria-label="APR analysis">
          <div className="card-heading">
            <strong>
              <Sparkles size={16} /> APR review
            </strong>
            <button
              type="button"
              className="icon-button"
              aria-label="Discard APR analysis"
              onClick={onDiscardApr}
            >
              <X size={16} />
            </button>
          </div>
          <p className="fine-print">
            Review every claim. Ask yourself the follow-up questions before
            adding facts or metrics.
          </p>
          {aprAnalysis.verificationWarning && (
            <p className="inline-error">{aprAnalysis.verificationWarning}</p>
          )}
          {(["action", "project", "result"] as const).map((dimension) => (
            <div className="apr-dimension" key={dimension}>
              <h3>{dimension}</h3>
              <span className={`apr-status ${aprAnalysis[dimension].status}`}>
                {aprAnalysis[dimension].status}
              </span>
              <p>{aprAnalysis[dimension].feedback}</p>
            </div>
          ))}
          {aprAnalysis.rewrite !== undefined && (
            <div className="apr-rewrite">
              <h3>Suggested rewrite</h3>
              <p>{aprAnalysis.rewrite || "(No rewrite suggested)"}</p>
              <GroundingBadge
                item={findGroundingItem(aprAnalysis.verification, "rewrite")}
              />
            </div>
          )}
          {aprAnalysis.questions.length > 0 && (
            <div className="proposal-notes apr-questions">
              <div className="apr-questions-header">
                <h3>Questions to strengthen the result</h3>
                <div className="apr-handoff-actions">
                  <button
                    type="button"
                    className="button secondary small"
                    onClick={() => void handleCopyAgentPrompt()}
                  >
                    {copiedPrompt ? <Check size={13} /> : <Copy size={13} />}
                    {copiedPrompt ? "Prompt copied" : "Copy agent prompt"}
                  </button>
                  <button
                    type="button"
                    className="button secondary small"
                    aria-expanded={pasteOpen}
                    onClick={() => {
                      setPasteOpen((prev) => !prev);
                      setHandoffError(null);
                    }}
                  >
                    <ClipboardPaste size={13} />
                    {pasteOpen ? "Hide paste box" : "Paste answers"}
                  </button>
                </div>
              </div>
              <p className="fine-print">
                Working from another machine? Copy a structured prompt for your
                external AI agent, then paste its full reply to fill these
                fields.
              </p>
              {handoffStatus && (
                <p className="fine-print apr-handoff-status" role="status">
                  {handoffStatus}
                </p>
              )}
              {handoffError && (
                <p className="inline-error" role="alert">
                  {handoffError}
                </p>
              )}
              {pasteOpen && (
                <div className="apr-handoff-paste">
                  <Field
                    label="Paste agent reply"
                    value={pasteDraft}
                    onChange={setPasteDraft}
                    multiline
                    rows={4}
                    maxLength={12_000}
                    placeholder="Paste A1: ... A2: ..., numbered answers, or JSON from your external AI agent"
                  />
                  <div className="button-row">
                    <button
                      type="button"
                      className="button primary small"
                      disabled={!pasteDraft.trim()}
                      onClick={handleImportPastedAnswers}
                    >
                      Fill answers
                    </button>
                    <button
                      type="button"
                      className="button secondary small"
                      onClick={() => {
                        setPasteOpen(false);
                        setHandoffError(null);
                      }}
                    >
                      Cancel
                    </button>
                  </div>
                </div>
              )}
              {aprAnalysis.questions.map((question, index) => (
                <div className="apr-answer" key={question}>
                  <p>{question}</p>
                  <Field
                    label={`Answer ${index + 1}`}
                    value={aprAnswers[index] ?? ""}
                    onChange={(value) => onAprAnswer(index, value)}
                    multiline
                    rows={3}
                    maxLength={2_000}
                    hint="Optional. Only nonblank answers are sent."
                  />
                </div>
              ))}
            </div>
          )}
          <div className="proposal-notes apr-refinement-request">
            {onAprFeedback && (
              <div className="refinement-feedback-block">
                <Field
                  label="Refinement feedback (optional)"
                  value={aprFeedback}
                  onChange={onAprFeedback}
                  multiline
                  rows={2}
                  maxLength={2_000}
                  placeholder="e.g. Make it less jargony for hiring managers and recruiters—avoid low-level terms like old-gen heap."
                  hint="Optional. Steer tone, audience, or conciseness; can be used with or without Q&A answers."
                />
                <div
                  className="feedback-preset-row"
                  role="group"
                  aria-label="Quick APR feedback presets"
                >
                  {[
                    {
                      label: "Less jargon (recruiter-friendly)",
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
                  ].map((preset) => (
                    <button
                      key={preset.label}
                      type="button"
                      className="feedback-preset-chip"
                      onClick={() => {
                        const trimmed = aprFeedback.trim();
                        if (trimmed.includes(preset.text)) return;
                        onAprFeedback(
                          trimmed ? `${trimmed} ${preset.text}` : preset.text,
                        );
                      }}
                    >
                      + {preset.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <p className="privacy-note apr-disclosure">
              <ShieldCheck size={18} />
              <span>
                A refinement sends only the role, original bullet, your nonblank
                question-and-answer pairs
                {aprFeedback.trim()
                  ? ", your refinement feedback, and the current draft rewrite"
                  : ""}
                . Unanswered questions, resume IDs, APR rubric feedback, contact
                details, and all other resume data stay local.
                {factCheckLabel &&
                  ` ${factCheckLabel} also receives the role, bullet, answers, and new rewrite, to fact-check it.`}
              </span>
            </p>
            <label className="consent-check">
              <input
                type="checkbox"
                checked={aprRefinementConsent}
                onChange={(event) =>
                  onAprRefinementConsent(event.target.checked)
                }
                disabled={busy === "refine" || !desktop || aprStale}
              />
              <span>
                Send these nonblank answers
                {aprFeedback.trim() ? " and refinement feedback" : ""} with the
                selected role and bullet to {activeProviderLabel}
                {secondRecipient &&
                  `, and the answers, role, and bullet to ${secondRecipient},`}{" "}
                for this refinement request.
              </span>
            </label>
            <button
              type="button"
              className="button primary generate-button"
              disabled={
                !desktop ||
                !providerReady ||
                aprStale ||
                (!aprAnswers.some((answer) => answer.trim()) &&
                  !aprFeedback.trim()) ||
                !aprRefinementConsent ||
                Boolean(busy)
              }
              onClick={onRefineApr}
            >
              {busy === "refine" ? (
                <LoaderCircle className="spin" size={17} />
              ) : (
                <Sparkles size={17} />
              )}
              {busy === "refine"
                ? "Refining rewrite…"
                : !aprAnswers.some((answer) => answer.trim()) &&
                    aprFeedback.trim()
                  ? "Refine rewrite with feedback"
                  : "Refine rewrite with answers"}
            </button>
            {!desktop && (
              <p className="fine-print" role="status">
                APR refinement is available only in the desktop app.
              </p>
            )}
            {desktop && !providerReady && (
              <p className="fine-print" role="status">
                Configure {activeProviderLabel} in Provider Setup before
                refining this rewrite.
              </p>
            )}
          </div>
          {aprRefinement && (
            <section
              className="apr-refinement"
              aria-label="Latest refined rewrite"
            >
              <h3>Latest refined rewrite</h3>
              <p>{aprRefinement.rewrite}</p>
              {aprRefinement.verificationWarning && (
                <p className="inline-error">
                  {aprRefinement.verificationWarning}
                </p>
              )}
              <GroundingBadge
                item={findGroundingItem(aprRefinement.verification, "rewrite")}
              />
              {aprRefinementStale && (
                <p className="inline-error">
                  This accomplishment or its answers changed after refinement.
                  Restore the submitted answers or refine again before applying.
                </p>
              )}
              <button
                type="button"
                className="button primary"
                disabled={aprRefinementStale || Boolean(busy)}
                onClick={onApplyAprRefinement}
              >
                <CheckCheck size={16} /> Apply refined rewrite
              </button>
            </section>
          )}
          {aprStale && (
            <p className="inline-error">
              This accomplishment or its role changed after analysis. Analyze it
              again before applying.
            </p>
          )}
          <button
            type="button"
            className="button primary"
            disabled={
              aprStale ||
              Boolean(busy) ||
              !aprAnalysis.rewrite?.trim() ||
              aprAnalysis.rewrite === aprAnalysis.target.bullet
            }
            onClick={onApplyApr}
          >
            <CheckCheck size={16} /> Apply initial rewrite
          </button>
        </section>
      )}
    </section>
  );
}
