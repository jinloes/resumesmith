import { Bookmark, MapPin } from "lucide-react";
import type { ScoredJobMatch } from "../../jobMatcher";

const TIER_SHORT = {
  high: "High match",
  medium: "Medium match",
  low: "Low match",
} as const;

export function JobMatchRow({
  match,
  rank,
  selected,
  saved,
  onSelect,
}: {
  match: ScoredJobMatch;
  rank: number;
  selected: boolean;
  saved: boolean;
  onSelect: () => void;
}) {
  const { posting } = match;

  return (
    <article
      className={`job-row ${selected ? "job-row--selected" : ""}`}
      aria-label={`${posting.title} at ${posting.company}`}
    >
      <button
        type="button"
        className="job-row-trigger"
        aria-current={selected ? "true" : undefined}
        onClick={onSelect}
      >
        <div
          className={`job-row-score job-row-score--${match.tier}`}
          aria-label={`${match.score}% ${TIER_SHORT[match.tier]}`}
        >
          <span className="job-row-score-num">{match.score}%</span>
          <span className="job-row-score-tier">{match.tier}</span>
        </div>

        <div className="job-row-body">
          <div className="job-row-topline">
            <span className="job-row-rank">#{rank}</span>
            <span className="job-row-company">{posting.company}</span>
            {saved && (
              <span className="job-row-saved" title="Saved to shortlist">
                <Bookmark size={12} fill="currentColor" aria-hidden="true" />
              </span>
            )}
            {posting.publishedAt && (
              <span className="job-row-date">{posting.publishedAt}</span>
            )}
          </div>

          <h3 className="job-row-title">{posting.title}</h3>

          <div className="job-row-meta">
            <span className="job-location">
              <MapPin size={12} aria-hidden="true" /> {posting.location}
            </span>
            {posting.remote && <span className="job-remote-pill">Remote</span>}
          </div>

          <div className="job-row-tags">
            <span className="job-source-pill">{posting.sourceLabel}</span>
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
          </div>
        </div>
      </button>
    </article>
  );
}
