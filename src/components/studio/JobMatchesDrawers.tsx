import { useState } from "react";
import { ChevronDown, ChevronUp, Plus, X } from "lucide-react";
import {
  ATS_BOARD_LABELS,
  MAX_ATS_BOARDS,
  STARTER_ATS_PRESETS,
  type AtsBoardKind,
  type AtsBoardTarget,
  type JobAggregatorCredentialStatus,
  type JobAggregatorKind,
  type JobFinderPreferences,
  type JobSourceStatus,
} from "../../model";
import { desktop } from "../../platform";
import { JobAggregatorKeysCard } from "./JobAggregatorKeysCard";

export function JobSourcesDrawer({
  prefs,
  aggregatorStatuses,
  sourceStatuses,
  includeAtsBoards,
  keyBusy,
  boardInputError,
  onUpdatePrefs,
  onToggleIncludeAtsBoards,
  onAddBoard,
  onAddAllPresets,
  onRemoveBoard,
  onClearBoardError,
  onSaveCredentials,
  onClearCredentials,
  onClose,
}: {
  prefs: JobFinderPreferences;
  aggregatorStatuses: JobAggregatorCredentialStatus[];
  sourceStatuses: JobSourceStatus[];
  includeAtsBoards: boolean;
  keyBusy: boolean;
  boardInputError: string | null;
  onUpdatePrefs: (
    updater: (current: JobFinderPreferences) => JobFinderPreferences,
  ) => void;
  onToggleIncludeAtsBoards: (checked: boolean) => void;
  onAddBoard: (board: AtsBoardTarget) => void;
  onAddAllPresets: () => void;
  onRemoveBoard: (board: AtsBoardTarget) => void;
  onClearBoardError: () => void;
  onSaveCredentials: (
    provider: JobAggregatorKind,
    apiKey: string,
    appId?: string,
  ) => Promise<void>;
  onClearCredentials: (provider: JobAggregatorKind) => Promise<void>;
  onClose: () => void;
}) {
  const [newBoardKind, setNewBoardKind] = useState<AtsBoardKind>("greenhouse");
  const [newBoardSlug, setNewBoardSlug] = useState("");
  const [newBoardLabel, setNewBoardLabel] = useState("");
  const [showBoardsList, setShowBoardsList] = useState(false);
  const [showAllStatuses, setShowAllStatuses] = useState(false);

  const adzunaReady = aggregatorStatuses.find(
    (s) => s.provider === "adzuna",
  )?.configured;
  const jsearchReady = aggregatorStatuses.find(
    (s) => s.provider === "jsearch",
  )?.configured;
  const missingPresets = STARTER_ATS_PRESETS.filter(
    (preset) =>
      !prefs.atsBoards.some(
        (b) => b.kind === preset.kind && b.slug === preset.slug,
      ),
  );

  return (
    <section
      className="job-drawer"
      aria-labelledby="job-sources-drawer-heading"
    >
      <div className="job-drawer-header">
        <div>
          <h2 id="job-sources-drawer-heading">Sources &amp; API keys</h2>
          <p className="job-watchlist-hint">
            Read-only public feeds and direct company career portals. Zero
            resume data leaves your device during search.
          </p>
        </div>
        <button
          type="button"
          className="icon-button"
          aria-label="Close sources drawer"
          onClick={onClose}
        >
          <X size={16} aria-hidden="true" />
        </button>
      </div>

      <div className="job-toggles-row">
        <label className="job-checkbox">
          <input
            type="checkbox"
            checked={prefs.includeJsearch}
            onChange={(event) =>
              onUpdatePrefs((current) => ({
                ...current,
                includeJsearch: event.target.checked,
              }))
            }
          />
          <span>
            JSearch (Google Jobs / LinkedIn / Indeed{" "}
            {jsearchReady ? "· Ready" : "· RapidAPI key"})
          </span>
        </label>
        <label className="job-checkbox">
          <input
            type="checkbox"
            checked={prefs.includeAdzuna}
            onChange={(event) =>
              onUpdatePrefs((current) => ({
                ...current,
                includeAdzuna: event.target.checked,
              }))
            }
          />
          <span>
            Adzuna (all US companies {adzunaReady ? "· Ready" : "· Free key"})
          </span>
        </label>
        <label className="job-checkbox">
          <input
            type="checkbox"
            checked={prefs.includeHimalayas}
            onChange={(event) =>
              onUpdatePrefs((current) => ({
                ...current,
                includeHimalayas: event.target.checked,
              }))
            }
          />
          <span>Himalayas (no-key, 120k+ jobs)</span>
        </label>
        <label className="job-checkbox">
          <input
            type="checkbox"
            checked={prefs.includeRemotive}
            onChange={(event) =>
              onUpdatePrefs((current) => ({
                ...current,
                includeRemotive: event.target.checked,
              }))
            }
          />
          <span>Remotive (no-key, remote)</span>
        </label>
        <label className="job-checkbox">
          <input
            type="checkbox"
            checked={prefs.includeArbeitnow}
            onChange={(event) =>
              onUpdatePrefs((current) => ({
                ...current,
                includeArbeitnow: event.target.checked,
              }))
            }
          />
          <span>Arbeitnow (EU-focused)</span>
        </label>
      </div>

      {desktop && (
        <JobAggregatorKeysCard
          statuses={aggregatorStatuses}
          busy={keyBusy}
          onSaveCredentials={onSaveCredentials}
          onClearCredentials={onClearCredentials}
        />
      )}

      <div className="job-watchlist">
        <div className="job-watchlist-header">
          <label className="job-checkbox">
            <input
              type="checkbox"
              checked={includeAtsBoards}
              onChange={(event) =>
                onToggleIncludeAtsBoards(event.target.checked)
              }
            />
            <span>
              <strong>
                Direct company career portals ({prefs.atsBoards.length}/
                {MAX_ATS_BOARDS})
              </strong>
            </span>
          </label>
          <button
            type="button"
            className="button small"
            aria-expanded={showBoardsList}
            onClick={() => setShowBoardsList((current) => !current)}
          >
            {showBoardsList ? (
              <>
                <ChevronUp size={14} aria-hidden="true" /> Hide company list
              </>
            ) : (
              <>
                <ChevronDown size={14} aria-hidden="true" /> Edit company list
              </>
            )}
          </button>
        </div>

        {showBoardsList && (
          <>
            <div className="job-board-chips job-board-chips--scroll">
              {prefs.atsBoards.length === 0 ? (
                <span className="job-muted-note">
                  No company boards configured.
                </span>
              ) : (
                prefs.atsBoards.map((board) => (
                  <span
                    key={`${board.kind}:${board.slug}`}
                    className="job-board-chip"
                  >
                    <span className="job-board-kind">
                      {ATS_BOARD_LABELS[board.kind]}
                    </span>
                    <span>{board.label || board.slug}</span>
                    <button
                      type="button"
                      aria-label={`Remove ${board.label || board.slug} (${ATS_BOARD_LABELS[board.kind]})`}
                      onClick={() => onRemoveBoard(board)}
                    >
                      <X size={12} aria-hidden="true" />
                    </button>
                  </span>
                ))
              )}
            </div>

            <form
              className="job-add-board-form"
              onSubmit={(event) => {
                event.preventDefault();
                onAddBoard({
                  kind: newBoardKind,
                  slug: newBoardSlug,
                  label: newBoardLabel.trim() || undefined,
                });
                setNewBoardSlug("");
                setNewBoardLabel("");
              }}
            >
              <select
                aria-label="ATS platform"
                value={newBoardKind}
                onChange={(event) =>
                  setNewBoardKind(event.target.value as AtsBoardKind)
                }
              >
                <option value="greenhouse">Greenhouse</option>
                <option value="lever">Lever</option>
                <option value="ashby">Ashby</option>
                <option value="workday">Workday (tenant.wdN.site)</option>
                <option value="amazon">Amazon Jobs</option>
                <option value="apple">Apple Jobs</option>
                <option value="netflix">Netflix Jobs</option>
                <option value="atlassian">Atlassian Jobs</option>
              </select>
              <input
                type="text"
                aria-label="Company ATS slug"
                placeholder="Board slug (e.g. stripe)"
                value={newBoardSlug}
                onChange={(event) => {
                  setNewBoardSlug(event.target.value);
                  onClearBoardError();
                }}
              />
              <input
                type="text"
                aria-label="Company display name (optional)"
                placeholder="Display name (optional)"
                value={newBoardLabel}
                onChange={(event) => setNewBoardLabel(event.target.value)}
              />
              <button type="submit" className="button small">
                <Plus size={14} aria-hidden="true" /> Add board
              </button>
            </form>

            {boardInputError && (
              <p className="job-inline-error" role="alert">
                {boardInputError}
              </p>
            )}

            {missingPresets.length > 0 && (
              <div className="job-presets-row">
                <span className="job-presets-label">Quick add:</span>
                <button
                  type="button"
                  className="job-preset-btn"
                  onClick={onAddAllPresets}
                >
                  + Add all presets ({missingPresets.length})
                </button>
                {missingPresets.slice(0, 12).map((preset) => (
                  <button
                    key={`${preset.kind}:${preset.slug}`}
                    type="button"
                    className="job-preset-btn"
                    onClick={() => onAddBoard(preset)}
                  >
                    + {preset.label}
                  </button>
                ))}
              </div>
            )}
          </>
        )}
      </div>

      {sourceStatuses.length > 0 && (
        <div className="job-sources-report">
          <div className="job-watchlist-header">
            <span className="job-watchlist-hint">
              Last search: <strong>{sourceStatuses.length}</strong> sources ·{" "}
              {sourceStatuses.filter((s) => s.matchedCount > 0).length} matched
              ·{" "}
              {sourceStatuses
                .reduce((sum, s) => sum + s.fetchedCount, 0)
                .toLocaleString()}{" "}
              scanned
            </span>
            {sourceStatuses.length > 8 && (
              <button
                type="button"
                className="job-preset-btn"
                onClick={() => setShowAllStatuses((current) => !current)}
              >
                {showAllStatuses
                  ? "Show errors & top matches only"
                  : `Show all ${sourceStatuses.length} sources`}
              </button>
            )}
          </div>
          <div className="job-sources-strip">
            {(showAllStatuses
              ? sourceStatuses
              : sourceStatuses
                  .filter((s) => Boolean(s.error) || s.matchedCount > 0)
                  .slice(0, 12)
            ).map((status) => (
              <span
                key={`${status.source}:${status.label}`}
                className={`job-source-status ${status.error ? "job-source-status--err" : ""}`}
                title={status.error || undefined}
              >
                <strong>{status.label}:</strong>{" "}
                {status.error
                  ? status.error
                  : `${status.matchedCount} matched / ${status.fetchedCount}`}
              </span>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}

export function ManualJobDrawer({
  onAddManual,
  onClose,
}: {
  onAddManual: (input: {
    title: string;
    company: string;
    location: string;
    url: string;
    description: string;
  }) => boolean;
  onClose: () => void;
}) {
  const [title, setTitle] = useState("");
  const [company, setCompany] = useState("");
  const [location, setLocation] = useState("");
  const [url, setUrl] = useState("");
  const [description, setDescription] = useState("");

  return (
    <section className="job-drawer" aria-labelledby="manual-jd-heading">
      <div className="job-drawer-header">
        <div>
          <h2 id="manual-jd-heading">Add a job description manually</h2>
          <p className="job-watchlist-hint">
            Paste postings from LinkedIn or any career page to score and compare
            them in the same local match workbench.
          </p>
        </div>
        <button
          type="button"
          className="icon-button"
          aria-label="Close manual job drawer"
          onClick={onClose}
        >
          <X size={16} aria-hidden="true" />
        </button>
      </div>

      <form
        className="job-manual-form"
        onSubmit={(event) => {
          event.preventDefault();
          if (onAddManual({ title, company, location, url, description })) {
            setTitle("");
            setCompany("");
            setLocation("");
            setUrl("");
            setDescription("");
          }
        }}
      >
        <div className="job-filters-grid">
          <label className="job-field">
            <span>Job title *</span>
            <input
              type="text"
              required
              placeholder="e.g. Senior Frontend Engineer"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
            />
          </label>
          <label className="job-field">
            <span>Company</span>
            <input
              type="text"
              placeholder="e.g. Acme Corp"
              value={company}
              onChange={(event) => setCompany(event.target.value)}
            />
          </label>
          <label className="job-field">
            <span>Location</span>
            <input
              type="text"
              placeholder="e.g. Remote (US)"
              value={location}
              onChange={(event) => setLocation(event.target.value)}
            />
          </label>
        </div>
        <label className="job-field">
          <span>Listing URL (optional)</span>
          <input
            type="url"
            placeholder="https://..."
            value={url}
            onChange={(event) => setUrl(event.target.value)}
          />
        </label>
        <label className="job-field">
          <span>Job description *</span>
          <textarea
            rows={4}
            required
            placeholder="Paste the job requirements and responsibilities…"
            value={description}
            onChange={(event) => setDescription(event.target.value)}
          />
        </label>
        <div className="job-search-actions">
          <button type="submit" className="button primary small">
            <Plus size={14} aria-hidden="true" /> Add &amp; score locally
          </button>
        </div>
      </form>
    </section>
  );
}
