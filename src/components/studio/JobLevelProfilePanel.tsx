import { Layers, LoaderCircle, Sparkles, WandSparkles } from "lucide-react";
import {
  CAREER_LEVEL_LABELS,
  type CompanyLevelReference,
} from "../../jobLevels";
import type { CareerLevelTier, JobSearchProfile } from "../../model";
import { desktop } from "../../platform";

export type TargetLevelSelection = "auto" | "any" | CareerLevelTier;

export function JobLevelProfilePanel({
  levelSelection,
  inferredLevel,
  inferredRationale,
  inferredQuery,
  localEquivalents,
  aiProfile,
  aiConsent,
  aiBusy,
  onChangeLevelSelection,
  onApplyLocalQuery,
  onToggleAiConsent,
  onRunAiDeduction,
  onCancelAi,
  onApplyAiProfile,
}: {
  levelSelection: TargetLevelSelection;
  inferredLevel: CareerLevelTier;
  inferredRationale: string;
  inferredQuery: string;
  localEquivalents: CompanyLevelReference[];
  aiProfile: JobSearchProfile | null;
  aiConsent: boolean;
  aiBusy: boolean;
  onChangeLevelSelection: (next: TargetLevelSelection) => void;
  onApplyLocalQuery: () => void;
  onToggleAiConsent: (checked: boolean) => void;
  onRunAiDeduction: () => void;
  onCancelAi: () => void;
  onApplyAiProfile: (profile: JobSearchProfile) => void;
}) {
  const effectiveLevel: CareerLevelTier | null =
    levelSelection === "any"
      ? null
      : levelSelection === "auto"
        ? (aiProfile?.targetLevel ?? inferredLevel)
        : levelSelection;

  return (
    <div className="job-level-panel" aria-labelledby="job-level-heading">
      <div className="job-level-head">
        <div>
          <h3 id="job-level-heading">
            <Layers size={15} aria-hidden="true" /> Target level &amp; company
            ladder equivalents
          </h3>
          <p className="job-watchlist-hint">
            {aiProfile ? aiProfile.levelRationale : inferredRationale} Estimated
            benchmark mappings follow public Levels.fyi-style ladders.
          </p>
        </div>

        <label className="job-field job-level-select">
          <span>Target level for scoring</span>
          <select
            aria-label="Target level for scoring"
            value={levelSelection}
            onChange={(event) =>
              onChangeLevelSelection(event.target.value as TargetLevelSelection)
            }
          >
            <option value="auto">
              Auto (
              {CAREER_LEVEL_LABELS[aiProfile?.targetLevel ?? inferredLevel]})
            </option>
            <option value="entry">{CAREER_LEVEL_LABELS.entry}</option>
            <option value="mid">{CAREER_LEVEL_LABELS.mid}</option>
            <option value="senior">{CAREER_LEVEL_LABELS.senior}</option>
            <option value="staff">{CAREER_LEVEL_LABELS.staff}</option>
            <option value="principal">{CAREER_LEVEL_LABELS.principal}</option>
            <option value="manager">{CAREER_LEVEL_LABELS.manager}</option>
            <option value="any">Any level (disable level scoring)</option>
          </select>
        </label>
      </div>

      {!aiProfile && effectiveLevel && localEquivalents.length > 0 && (
        <div className="job-ladder-strip" aria-label="Estimated company levels">
          {localEquivalents.map((item) => (
            <span key={item.company} className="job-ladder-chip">
              <strong>{item.company}:</strong> {item.level} ·{" "}
              {item.titleEquivalent}
            </span>
          ))}
          <button
            type="button"
            className="job-preset-btn"
            onClick={onApplyLocalQuery}
            title={`Fill role query with: ${inferredQuery}`}
          >
            Use suggested query
          </button>
        </div>
      )}

      {desktop && (
        <div className="job-level-ai-row">
          <label className="job-checkbox">
            <input
              type="checkbox"
              checked={aiConsent}
              disabled={aiBusy}
              onChange={(event) => onToggleAiConsent(event.target.checked)}
            />
            <span>
              Send redacted resume content (no contact info or URLs) to my AI
              provider to deduce my target level, company ladder equivalents,
              and role search queries.
            </span>
          </label>
          <div className="job-ai-bar-buttons">
            {aiBusy ? (
              <button
                type="button"
                className="button small"
                onClick={onCancelAi}
              >
                <LoaderCircle size={14} className="spin" aria-hidden="true" />{" "}
                Cancel AI
              </button>
            ) : (
              <button
                type="button"
                className="button small"
                disabled={!aiConsent}
                onClick={onRunAiDeduction}
              >
                <Sparkles size={14} aria-hidden="true" /> Deduce level &amp;
                queries with AI
              </button>
            )}
          </div>
        </div>
      )}

      {aiProfile && (
        <div className="job-ai-profile-result">
          <div className="job-ai-profile-top">
            <div>
              <span className="job-ai-badge">
                <Sparkles size={13} aria-hidden="true" /> AI-deduced level
              </span>
              <strong className="job-ai-profile-label">
                {aiProfile.levelLabel}
              </strong>
            </div>
            <button
              type="button"
              className="button primary small"
              onClick={() => onApplyAiProfile(aiProfile)}
            >
              <WandSparkles size={14} aria-hidden="true" /> Apply level &amp;
              queries to search
            </button>
          </div>
          <p className="job-ai-summary">{aiProfile.levelRationale}</p>
          <div className="job-keyword-row">
            <span className="job-keyword-label">Queries</span>
            <div className="job-keyword-chips">
              {aiProfile.suggestedQueries.map((query) => (
                <span key={query} className="job-chip job-chip--matched">
                  {query}
                </span>
              ))}
            </div>
          </div>
          {aiProfile.companyLevels.length > 0 && (
            <div className="job-company-levels-grid">
              {aiProfile.companyLevels.map((mapping) => (
                <div
                  key={`${mapping.company}:${mapping.level}`}
                  className="job-company-level-card"
                >
                  <div className="job-company-level-head">
                    <strong>{mapping.company}</strong>
                    <span className="job-source-pill">{mapping.level}</span>
                  </div>
                  <div className="job-company-level-title">
                    {mapping.titleEquivalent}
                  </div>
                  <p className="job-company-level-note">{mapping.rationale}</p>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
