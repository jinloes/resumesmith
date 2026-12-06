import { useState } from "react";
import { KeyRound, Trash2 } from "lucide-react";
import type {
  JobAggregatorCredentialStatus,
  JobAggregatorKind,
} from "../../model";
import { desktop } from "../../platform";

export function JobAggregatorKeysCard({
  statuses,
  busy,
  onSaveCredentials,
  onClearCredentials,
}: {
  statuses: JobAggregatorCredentialStatus[];
  busy: boolean;
  onSaveCredentials: (
    provider: JobAggregatorKind,
    apiKey: string,
    appId?: string,
  ) => Promise<void>;
  onClearCredentials: (provider: JobAggregatorKind) => Promise<void>;
}) {
  const [adzunaAppId, setAdzunaAppId] = useState("");
  const [adzunaAppKey, setAdzunaAppKey] = useState("");
  const [jsearchKey, setJsearchKey] = useState("");

  const adzuna = statuses.find((s) => s.provider === "adzuna");
  const jsearch = statuses.find((s) => s.provider === "jsearch");

  if (!desktop) {
    return null;
  }

  return (
    <div className="job-keys-drawer" aria-label="All-company job API keys">
      <p className="job-watchlist-hint">
        API keys are stored only in your OS Keychain (never in{" "}
        <code>workspace.json</code> or browser storage). You can also set{" "}
        <code>ADZUNA_APP_ID</code> / <code>ADZUNA_APP_KEY</code> or{" "}
        <code>JSEARCH_API_KEY</code> environment variables.
      </p>

      <div className="job-keys-grid">
        <div className="job-key-card">
          <div className="job-key-card-head">
            <strong>Adzuna (US / Bay Area all-company search)</strong>
            <span
              className={`job-key-status ${adzuna?.configured ? "job-key-status--ok" : ""}`}
            >
              {adzuna?.configured
                ? adzuna.hasStoredKey
                  ? "Keychain ready"
                  : "Env ready"
                : "Not configured"}
            </span>
          </div>
          <p className="job-watchlist-hint">
            Free developer tier at <code>developer.adzuna.com</code> (250
            requests/day across US on-site, hybrid, and remote companies).
          </p>
          <form
            className="job-key-form"
            onSubmit={(event) => {
              event.preventDefault();
              void onSaveCredentials("adzuna", adzunaAppKey, adzunaAppId).then(
                () => {
                  setAdzunaAppId("");
                  setAdzunaAppKey("");
                },
              );
            }}
          >
            <input
              type="text"
              aria-label="Adzuna App ID"
              placeholder="Adzuna App ID"
              value={adzunaAppId}
              disabled={busy}
              onChange={(event) => setAdzunaAppId(event.target.value)}
            />
            <input
              type="password"
              aria-label="Adzuna App Key"
              placeholder="Adzuna App Key"
              value={adzunaAppKey}
              disabled={busy}
              onChange={(event) => setAdzunaAppKey(event.target.value)}
            />
            <div className="job-search-actions">
              <button
                type="submit"
                className="button primary small"
                disabled={busy || !adzunaAppId.trim() || !adzunaAppKey.trim()}
              >
                <KeyRound size={13} aria-hidden="true" /> Save to Keychain
              </button>
              {adzuna?.hasStoredKey && (
                <button
                  type="button"
                  className="button small"
                  disabled={busy}
                  onClick={() => void onClearCredentials("adzuna")}
                >
                  <Trash2 size={13} aria-hidden="true" /> Clear key
                </button>
              )}
            </div>
          </form>
        </div>

        <div className="job-key-card">
          <div className="job-key-card-head">
            <strong>
              JSearch (Google Jobs · LinkedIn · Indeed · Glassdoor)
            </strong>
            <span
              className={`job-key-status ${jsearch?.configured ? "job-key-status--ok" : ""}`}
            >
              {jsearch?.configured
                ? jsearch.hasStoredKey
                  ? "Keychain ready"
                  : "Env ready"
                : "Not configured"}
            </span>
          </div>
          <p className="job-watchlist-hint">
            Free monthly tier via RapidAPI (<code>jsearch.p.rapidapi.com</code>
            ). Searches across LinkedIn, Indeed, Glassdoor, ZipRecruiter, and
            company ATS sites without scraping.
          </p>
          <form
            className="job-key-form"
            onSubmit={(event) => {
              event.preventDefault();
              void onSaveCredentials("jsearch", jsearchKey).then(() => {
                setJsearchKey("");
              });
            }}
          >
            <input
              type="password"
              aria-label="JSearch RapidAPI Key"
              placeholder="RapidAPI Key"
              value={jsearchKey}
              disabled={busy}
              onChange={(event) => setJsearchKey(event.target.value)}
            />
            <div className="job-search-actions">
              <button
                type="submit"
                className="button primary small"
                disabled={busy || !jsearchKey.trim()}
              >
                <KeyRound size={13} aria-hidden="true" /> Save to Keychain
              </button>
              {jsearch?.hasStoredKey && (
                <button
                  type="button"
                  className="button small"
                  disabled={busy}
                  onClick={() => void onClearCredentials("jsearch")}
                >
                  <Trash2 size={13} aria-hidden="true" /> Clear key
                </button>
              )}
            </div>
          </form>
        </div>
      </div>
    </div>
  );
}
