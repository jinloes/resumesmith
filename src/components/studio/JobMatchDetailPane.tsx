import {
  ArrowLeft,
  Bookmark,
  ExternalLink,
  EyeOff,
  LoaderCircle,
  MapPin,
  Sparkles,
  Trash2,
  WandSparkles,
} from "lucide-react";
import type { JobMatchAiItem, JobPosting } from "../../model";
import type { ScoredJobMatch } from "../../jobMatcher";
import { desktop, openExternalUrl } from "../../platform";

const TIER_LABELS = {
  high: "High match",
  medium: "Medium match",
  low: "Low match",
} as const;

const VERDICT_LABELS = {
  strong: "Strong fit",
  good: "Good fit",
  stretch: "Stretch fit",
} as const;

type DescriptionBlock =
  | { kind: "heading"; text: string }
  | { kind: "list"; items: string[] }
  | { kind: "paragraph"; text: string };

function parseDescriptionBlocks(description: string): DescriptionBlock[] {
  const blocks: DescriptionBlock[] = [];
  const rawLines = description.replace(/\r/g, "").split("\n");
  let currentList: string[] = [];

  const flushList = () => {
    if (currentList.length > 0) {
      blocks.push({ kind: "list", items: currentList });
      currentList = [];
    }
  };

  for (const rawLine of rawLines) {
    const line = rawLine.trim();
    if (!line || line === "-" || line === "•") {
      flushList();
      continue;
    }
    if (line.startsWith("## ")) {
      flushList();
      const headingText = line.slice(3).trim();
      if (headingText) blocks.push({ kind: "heading", text: headingText });
      continue;
    }
    if (/^[-•*]\s+/.test(line)) {
      const itemText = line.replace(/^[-•*]\s+/, "").trim();
      if (itemText) currentList.push(itemText);
      continue;
    }
    flushList();
    const looksLikeHeading =
      line.length <= 64 &&
      !/[.!?]$/.test(line) &&
      /^(about|who we are|who you are|what you|responsibilities|qualifications|requirements|minimum qualifications|preferred qualifications|nice to have|benefits|compensation|our team|the role|overview|skills|experience|location)/i.test(
        line,
      );
    if (looksLikeHeading) {
      blocks.push({ kind: "heading", text: line.replace(/:$/, "") });
    } else {
      blocks.push({ kind: "paragraph", text: line });
    }
  }
  flushList();
  return blocks;
}

export function JobMatchDetailPane({
  match,
  rank,
  saved,
  aiInsight,
  aiCandidateCount,
  aiConsent,
  aiBusy,
  onBackToList,
  onToggleSave,
  onDismiss,
  onTailor,
  onRemoveManual,
  onToggleAiConsent,
  onAnalyzeTopWithAi,
  onCancelAi,
  onError,
}: {
  match: ScoredJobMatch;
  rank: number;
  saved: boolean;
  aiInsight?: JobMatchAiItem;
  aiCandidateCount: number;
  aiConsent: boolean;
  aiBusy: boolean;
  onBackToList?: () => void;
  onToggleSave: (jobId: string) => void;
  onDismiss: (jobId: string) => void;
  onTailor: (posting: JobPosting, mode: "copy" | "replace") => void;
  onRemoveManual?: (jobId: string) => void;
  onToggleAiConsent: (checked: boolean) => void;
  onAnalyzeTopWithAi: () => void;
  onCancelAi: () => void;
  onError?: (error: unknown) => void;
}) {
  const { posting } = match;

  return (
    <section
      className="job-detail-pane"
      aria-label={`Job details: ${posting.title} at ${posting.company}`}
    >
      <header className="job-detail-header">
        {onBackToList && (
          <button
            type="button"
            className="button small job-detail-back"
            onClick={onBackToList}
          >
            <ArrowLeft size={14} aria-hidden="true" /> Back to results
          </button>
        )}

        <div className="job-detail-title-row">
          <div className="job-detail-heading">
            <div className="job-card-kicker">
              <span className="job-rank">#{rank}</span>
              <span className="job-source-pill">{posting.sourceLabel}</span>
              {posting.remote && (
                <span className="job-remote-pill">Remote</span>
              )}
              {match.functionFit.label && (
                <span
                  className={`job-level-pill ${match.functionFit.compatible ? "job-level-pill--adjacent" : "job-level-pill--stretch"}`}
                >
                  {match.functionFit.label}
                </span>
              )}
              {match.levelFit.label && (
                <span
                  className={`job-level-pill job-level-pill--${match.levelFit.kind}`}
                >
                  {match.levelFit.label}
                </span>
              )}
              {posting.publishedAt && (
                <span className="job-date">{posting.publishedAt}</span>
              )}
            </div>
            <h2 className="job-detail-title">{posting.title}</h2>
            <p className="job-card-meta">
              <strong>{posting.company}</strong>
              <span aria-hidden="true">·</span>
              <span className="job-location">
                <MapPin size={13} aria-hidden="true" /> {posting.location}
              </span>
            </p>
          </div>

          <div className={`job-score-badge job-score-badge--${match.tier}`}>
            <span className="job-score-value">{match.score}%</span>
            <span className="job-score-label">{TIER_LABELS[match.tier]}</span>
          </div>
        </div>

        <div className="job-card-actions">
          <button
            type="button"
            className="button primary small"
            title="Creates a new resume for this job and leaves the original unchanged"
            onClick={() => onTailor(posting, "copy")}
          >
            <WandSparkles size={14} aria-hidden="true" /> Tailor a copy
          </button>
          <button
            type="button"
            className="button small"
            title="Replaces the job description saved on the selected resume"
            onClick={() => onTailor(posting, "replace")}
          >
            Tailor this resume
          </button>
          {posting.url && (
            <a
              href={posting.url}
              target="_blank"
              rel="noopener noreferrer"
              className="button small"
              onClick={(event) => {
                if (desktop) {
                  event.preventDefault();
                  void openExternalUrl(posting.url).catch((error) =>
                    onError?.(error),
                  );
                }
              }}
            >
              <ExternalLink size={14} aria-hidden="true" /> Open listing
            </a>
          )}
          <button
            type="button"
            className={`button small ${saved ? "job-btn-saved" : ""}`}
            aria-pressed={saved}
            onClick={() => onToggleSave(posting.id)}
          >
            <Bookmark
              size={14}
              fill={saved ? "currentColor" : "none"}
              aria-hidden="true"
            />{" "}
            {saved ? "Saved" : "Save"}
          </button>
          {posting.source === "manual" && onRemoveManual ? (
            <button
              type="button"
              className="button small"
              aria-label={`Remove pasted job ${posting.title}`}
              onClick={() => onRemoveManual(posting.id)}
            >
              <Trash2 size={14} aria-hidden="true" /> Remove
            </button>
          ) : (
            <button
              type="button"
              className="button small"
              aria-label={`Dismiss ${posting.title}`}
              onClick={() => onDismiss(posting.id)}
            >
              <EyeOff size={14} aria-hidden="true" /> Dismiss
            </button>
          )}
        </div>
      </header>

      <div className="job-detail-scroll">
        <section className="job-detail-summary" aria-label="Match breakdown">
          <p className="job-reasons">{match.reasons.join(" · ")}</p>

          {(match.matchedKeywords.length > 0 ||
            match.missingKeywords.length > 0) && (
            <div className="job-detail-skills-grid">
              <div className="job-detail-skill-col">
                <span className="job-keyword-label">
                  Matched ({match.matchedKeywords.length})
                </span>
                <div className="job-keyword-chips">
                  {match.matchedKeywords.length > 0 ? (
                    match.matchedKeywords.slice(0, 16).map((term) => (
                      <span
                        key={`m-${term}`}
                        className="job-chip job-chip--matched"
                      >
                        {term}
                      </span>
                    ))
                  ) : (
                    <span className="job-muted-note">None detected</span>
                  )}
                </div>
              </div>
              <div className="job-detail-skill-col">
                <span className="job-keyword-label">
                  Missing ({match.missingKeywords.length})
                </span>
                <div className="job-keyword-chips">
                  {match.missingKeywords.length > 0 ? (
                    match.missingKeywords.slice(0, 14).map((term) => (
                      <span
                        key={`g-${term}`}
                        className="job-chip job-chip--missing"
                      >
                        {term}
                      </span>
                    ))
                  ) : (
                    <span className="job-muted-note">None missing</span>
                  )}
                </div>
              </div>
            </div>
          )}
        </section>

        {aiInsight && (
          <section className="job-ai-insight" aria-label="AI deep-fit analysis">
            <div className="job-ai-insight-head">
              <span className="job-ai-badge">
                <Sparkles size={13} aria-hidden="true" /> AI Deep Fit
              </span>
              <span
                className={`job-verdict-pill job-verdict-pill--${aiInsight.verdict}`}
              >
                {VERDICT_LABELS[aiInsight.verdict]}
              </span>
            </div>
            <p className="job-ai-summary">{aiInsight.fitSummary}</p>
            <div className="job-ai-columns">
              {aiInsight.strengths.length > 0 && (
                <div>
                  <strong>Strengths</strong>
                  <ul>
                    {aiInsight.strengths.map((item, idx) => (
                      <li key={idx}>{item}</li>
                    ))}
                  </ul>
                </div>
              )}
              {aiInsight.gaps.length > 0 && (
                <div>
                  <strong>Gaps &amp; risks</strong>
                  <ul>
                    {aiInsight.gaps.map((item, idx) => (
                      <li key={idx}>{item}</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>
            <p className="job-ai-angle">
              <strong>Tailoring angle:</strong> {aiInsight.tailoringAngle}
            </p>
          </section>
        )}

        {desktop && !aiInsight && aiCandidateCount > 0 && (
          <section className="job-ai-inline" aria-label="AI deep-fit request">
            <div className="job-ai-bar-copy">
              <span className="job-ai-bar-title">
                <Sparkles size={14} aria-hidden="true" /> Optional AI deep-fit
                analysis (top {aiCandidateCount} visible match
                {aiCandidateCount === 1 ? "" : "es"})
              </span>
              <label className="job-checkbox">
                <input
                  type="checkbox"
                  checked={aiConsent}
                  disabled={aiBusy}
                  onChange={(event) => onToggleAiConsent(event.target.checked)}
                />
                <span>
                  Send redacted resume content (no contact info or URLs) and the
                  top {aiCandidateCount} job description
                  {aiCandidateCount === 1 ? "" : "s"} to my configured AI
                  provider.
                </span>
              </label>
            </div>
            <div className="job-ai-bar-buttons">
              {aiBusy ? (
                <button
                  type="button"
                  className="button small"
                  onClick={onCancelAi}
                >
                  <LoaderCircle size={13} className="spin" aria-hidden="true" />{" "}
                  Cancel AI
                </button>
              ) : (
                <button
                  type="button"
                  className="button small"
                  disabled={!aiConsent}
                  onClick={onAnalyzeTopWithAi}
                >
                  <Sparkles size={13} aria-hidden="true" /> Analyze top{" "}
                  {aiCandidateCount} with AI
                </button>
              )}
            </div>
          </section>
        )}

        <section
          className="job-description-reader"
          aria-label="Job description"
        >
          {posting.description.trim() ? (
            parseDescriptionBlocks(posting.description).map((block, idx) =>
              block.kind === "heading" ? (
                <h3 key={idx} className="job-desc-heading">
                  {block.text}
                </h3>
              ) : block.kind === "list" ? (
                <ul key={idx} className="job-desc-list">
                  {block.items.map((item, itemIdx) => (
                    <li key={itemIdx}>{item}</li>
                  ))}
                </ul>
              ) : (
                <p key={idx} className="job-desc-para">
                  {block.text}
                </p>
              ),
            )
          ) : (
            <p className="job-desc-para">
              No description text was included by this job board. Use{" "}
              <strong>Open listing</strong> above to view the full posting.
            </p>
          )}
        </section>
      </div>
    </section>
  );
}
