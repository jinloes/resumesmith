import { useEffect, useMemo, useState } from "react";
import {
  AlertCircle,
  ChevronLeft,
  ChevronRight,
  ClipboardCopy,
  Download,
  FilePlus2,
  Layers,
  LoaderCircle,
  Moon,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Sun,
  Trash2,
  X,
} from "lucide-react";
import {
  loadJobFinderPreferences,
  MAX_ATS_BOARDS,
  MAX_JOB_AI_CANDIDATES,
  saveJobFinderPreferences,
  STARTER_ATS_PRESETS,
  validateAtsSlug,
  type AtsBoardTarget,
  type JobAggregatorCredentialStatus,
  type JobAggregatorKind,
  type JobFinderPreferences,
  type JobMatchAiItem,
  type JobPosting,
  type JobSearchProfile,
  type Resume,
  type CareerLevelTier,
} from "../model";
import {
  CAREER_LEVEL_LABELS,
  inferResumeLevelLocally,
  lookupCompanyLevelEquivalents,
} from "../jobLevels";
import {
  createManualJobPosting,
  formatJobMatchMarkdownReport,
  rankJobsForResume,
} from "../jobMatcher";
import {
  analyzeJobMatches,
  cancelAiRequest,
  clearJobAggregatorCredentials,
  desktop,
  exportDocument,
  inferJobSearchProfile,
  isAiCancelledError,
  jobAggregatorStatus,
  searchPublicJobs,
  setJobAggregatorCredentials,
} from "../platform";
import {
  resumeContentKey,
  type JobMatchesSession,
  type SortOrder,
} from "../hooks/useJobMatchesSession";
import type { StudioNotice } from "../hooks/useStudioAiWorkflows";
import type { StudioTheme } from "../uiPreferences";
import { JobLevelProfilePanel } from "./studio/JobLevelProfilePanel";
import { JobMatchDetailPane } from "./studio/JobMatchDetailPane";
import { JobMatchRow } from "./studio/JobMatchRow";
import { JobSourcesDrawer, ManualJobDrawer } from "./studio/JobMatchesDrawers";

const PAGE_SIZE = 25;

type ActiveDrawer = "sources" | "level" | "manual" | null;
export type TailorMode = "copy" | "replace";

function isMismatchedJob(match: ReturnType<typeof rankJobsForResume>[number]) {
  return (
    match.posting.source !== "manual" &&
    (!match.functionFit.compatible ||
      match.levelFit.kind === "underleveled" ||
      match.levelFit.kind === "stretch")
  );
}

export function JobMatchesView({
  session,
  resumes,
  activeResume,
  theme,
  onToggleTheme,
  onTailorForJob,
  onNotice,
  onError,
}: {
  session: JobMatchesSession;
  resumes: Resume[];
  activeResume: Resume;
  theme: StudioTheme;
  onToggleTheme: () => void;
  onTailorForJob: (
    resumeId: string,
    posting: JobPosting,
    mode: TailorMode,
  ) => void;
  onNotice: (notice: StudioNotice) => void;
  onError: (error: unknown) => void;
}) {
  const [prefs, setPrefs] = useState<JobFinderPreferences>(() =>
    loadJobFinderPreferences(),
  );
  const {
    allPostings,
    savedIds,
    shortlistLoaded,
    shortlistError,
    retryShortlist,
    addManualPosting,
    removeManualPosting,
    toggleSaved,
    applySearchResponse,
    clearResults,
    hasSearchResults,
    sourceStatuses,
    truncatedAt,
    targetResumeId,
    setTargetResumeId,
    searching,
    setSearching,
    dismissedIds,
    setDismissedIds,
    selectedJobId,
    setSelectedJobId,
    tierFilter,
    setTierFilter,
    sortOrder,
    setSortOrder,
    resultFilter,
    setResultFilter,
    hideUnrelatedTracks,
    setHideUnrelatedTracks,
    page,
    setPage,
    includeAtsBoards,
    setIncludeAtsBoards,
    aiBusy,
    setAiBusy,
    aiInsights,
    setAiInsights,
    aiInsightsKey,
    setAiInsightsKey,
    levelSelection,
    setLevelSelection,
    profileBusy,
    setProfileBusy,
    aiProfile,
    setAiProfile,
    aiProfileKey,
    setAiProfileKey,
  } = session;
  const [boardInputError, setBoardInputError] = useState<string | null>(null);
  const [activeDrawer, setActiveDrawer] = useState<ActiveDrawer>(
    desktop || allPostings.length > 0 ? null : "manual",
  );
  const [mobileShowDetail, setMobileShowDetail] = useState(false);
  const [aiConsent, setAiConsent] = useState(false);
  const [profileConsent, setProfileConsent] = useState(false);

  const [aggregatorStatuses, setAggregatorStatuses] = useState<
    JobAggregatorCredentialStatus[]
  >([]);
  const [keyBusy, setKeyBusy] = useState(false);

  useEffect(() => {
    saveJobFinderPreferences(prefs);
  }, [prefs]);

  useEffect(() => {
    let active = true;
    void jobAggregatorStatus()
      .then((statuses) => {
        if (active) setAggregatorStatuses(statuses);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!activeDrawer) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setActiveDrawer(null);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [activeDrawer]);

  const targetResume =
    resumes.find((item) => item.id === targetResumeId) ?? activeResume;

  const localLevelEstimate = useMemo(
    () => inferResumeLevelLocally(targetResume),
    [targetResume],
  );
  const targetContentKey = useMemo(
    () => resumeContentKey(targetResume),
    [targetResume],
  );
  const activeAiProfile = aiProfileKey === targetContentKey ? aiProfile : null;
  const effectiveTargetLevel: CareerLevelTier | null =
    levelSelection === "any"
      ? null
      : levelSelection === "auto"
        ? (activeAiProfile?.targetLevel ?? localLevelEstimate.level)
        : levelSelection;

  const watchlistCompanyNames = useMemo(
    () => prefs.atsBoards.map((board) => board.label || board.slug),
    [prefs.atsBoards],
  );
  const localCompanyEquivalents = useMemo(
    () =>
      effectiveTargetLevel
        ? lookupCompanyLevelEquivalents(
            effectiveTargetLevel,
            watchlistCompanyNames,
          )
        : [],
    [effectiveTargetLevel, watchlistCompanyNames],
  );

  const savedSet = useMemo(() => new Set(savedIds), [savedIds]);
  const dismissedSet = useMemo(() => new Set(dismissedIds), [dismissedIds]);

  const rankedMatches = useMemo(
    () => rankJobsForResume(targetResume, allPostings, effectiveTargetLevel),
    [targetResume, allPostings, effectiveTargetLevel],
  );

  const activeRanked = useMemo(
    () => rankedMatches.filter((m) => !dismissedSet.has(m.posting.id)),
    [rankedMatches, dismissedSet],
  );

  const mismatchedIds = useMemo(
    () =>
      new Set(
        activeRanked
          .filter(
            (match) =>
              !savedSet.has(match.posting.id) && isMismatchedJob(match),
          )
          .map((match) => match.posting.id),
      ),
    [activeRanked, savedSet],
  );
  const unrelatedCount = mismatchedIds.size;

  const relevantMatches = useMemo(
    () =>
      hideUnrelatedTracks
        ? activeRanked.filter((match) => !mismatchedIds.has(match.posting.id))
        : activeRanked,
    [activeRanked, hideUnrelatedTracks, mismatchedIds],
  );

  const filteredMatches = useMemo(() => {
    const filterLower = resultFilter.trim().toLowerCase();
    const list = relevantMatches.filter((match) => {
      if (tierFilter === "saved" && !savedSet.has(match.posting.id)) {
        return false;
      }
      if (
        tierFilter !== "all" &&
        tierFilter !== "saved" &&
        match.tier !== tierFilter
      ) {
        return false;
      }
      if (!filterLower) return true;
      return (
        match.posting.title.toLowerCase().includes(filterLower) ||
        match.posting.company.toLowerCase().includes(filterLower) ||
        match.posting.location.toLowerCase().includes(filterLower) ||
        match.matchedKeywords.some((kw) => kw.includes(filterLower))
      );
    });
    if (sortOrder === "newest") {
      return [...list].sort((a, b) =>
        b.posting.publishedAt.localeCompare(a.posting.publishedAt),
      );
    }
    return list;
  }, [relevantMatches, tierFilter, resultFilter, savedSet, sortOrder]);

  const totalPages = Math.max(1, Math.ceil(filteredMatches.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageStart = (safePage - 1) * PAGE_SIZE;
  const pageMatches = useMemo(
    () => filteredMatches.slice(pageStart, pageStart + PAGE_SIZE),
    [filteredMatches, pageStart],
  );

  const selectedMatch = useMemo(() => {
    if (filteredMatches.length === 0) return null;
    if (selectedJobId) {
      const exact = filteredMatches.find((m) => m.posting.id === selectedJobId);
      if (exact) return exact;
    }
    return pageMatches[0] ?? filteredMatches[0] ?? null;
  }, [filteredMatches, pageMatches, selectedJobId]);

  const selectedRank = selectedMatch
    ? filteredMatches.findIndex(
        (m) => m.posting.id === selectedMatch.posting.id,
      ) + 1
    : 0;

  const highCount = relevantMatches.filter((m) => m.tier === "high").length;
  const mediumCount = relevantMatches.filter((m) => m.tier === "medium").length;
  const savedCount = relevantMatches.filter((m) =>
    savedSet.has(m.posting.id),
  ).length;
  const activeAiInsights = aiInsightsKey === targetContentKey ? aiInsights : {};
  const sourceErrorCount = sourceStatuses.filter((s) =>
    Boolean(s.error),
  ).length;
  const enabledFeedCount =
    Number(prefs.includeJsearch) +
    Number(prefs.includeAdzuna) +
    Number(prefs.includeHimalayas) +
    Number(prefs.includeRemotive) +
    Number(prefs.includeArbeitnow) +
    (includeAtsBoards ? prefs.atsBoards.length : 0);

  function addBoard(board: AtsBoardTarget) {
    const slugError = validateAtsSlug(board.slug);
    if (slugError) {
      setBoardInputError(slugError);
      return;
    }
    const cleanSlug = board.slug.trim();
    const exists = prefs.atsBoards.some(
      (item) =>
        item.kind === board.kind &&
        item.slug.toLowerCase() === cleanSlug.toLowerCase(),
    );
    if (exists) {
      setBoardInputError("That company board is already in your list.");
      return;
    }
    if (prefs.atsBoards.length >= MAX_ATS_BOARDS) {
      setBoardInputError(
        `Watchlist supports up to ${MAX_ATS_BOARDS} company boards.`,
      );
      return;
    }
    setBoardInputError(null);
    setPrefs((current) => ({
      ...current,
      atsBoards: [
        ...current.atsBoards,
        {
          kind: board.kind,
          slug: cleanSlug,
          ...(board.label?.trim() ? { label: board.label.trim() } : {}),
        },
      ],
    }));
  }

  function addAllMissingPresets() {
    const missing = STARTER_ATS_PRESETS.filter(
      (preset) =>
        !prefs.atsBoards.some(
          (b) => b.kind === preset.kind && b.slug === preset.slug,
        ),
    );
    const room = MAX_ATS_BOARDS - prefs.atsBoards.length;
    const toAdd = missing.slice(0, Math.max(0, room));
    if (toAdd.length === 0) return;
    setBoardInputError(null);
    setPrefs((current) => ({
      ...current,
      atsBoards: [...current.atsBoards, ...toAdd],
    }));
  }

  function removeBoard(target: AtsBoardTarget) {
    setPrefs((current) => ({
      ...current,
      atsBoards: current.atsBoards.filter(
        (item) => !(item.kind === target.kind && item.slug === target.slug),
      ),
    }));
  }

  async function handleSaveAggregatorKey(
    provider: JobAggregatorKind,
    apiKey: string,
    appId?: string,
  ) {
    setKeyBusy(true);
    try {
      await setJobAggregatorCredentials(provider, apiKey, appId);
      const refreshed = await jobAggregatorStatus();
      setAggregatorStatuses(refreshed);
      setPrefs((current) => ({
        ...current,
        includeAdzuna: provider === "adzuna" ? true : current.includeAdzuna,
        includeJsearch: provider === "jsearch" ? true : current.includeJsearch,
      }));
      onNotice({
        kind: "success",
        text: `Saved ${provider === "adzuna" ? "Adzuna" : "JSearch"} credentials to OS Keychain and enabled it for search.`,
      });
    } catch (error) {
      onError(error);
    } finally {
      setKeyBusy(false);
    }
  }

  async function handleClearAggregatorKey(provider: JobAggregatorKind) {
    setKeyBusy(true);
    try {
      await clearJobAggregatorCredentials(provider);
      const refreshed = await jobAggregatorStatus();
      setAggregatorStatuses(refreshed);
      setPrefs((current) => ({
        ...current,
        includeAdzuna: provider === "adzuna" ? false : current.includeAdzuna,
        includeJsearch: provider === "jsearch" ? false : current.includeJsearch,
      }));
      onNotice({
        kind: "success",
        text: `Removed ${provider === "adzuna" ? "Adzuna" : "JSearch"} credentials from OS Keychain.`,
      });
    } catch (error) {
      onError(error);
    } finally {
      setKeyBusy(false);
    }
  }

  async function handleSearch(event?: React.FormEvent) {
    event?.preventDefault();
    if (searching) return;
    const effectiveBoards = includeAtsBoards ? prefs.atsBoards : [];
    if (
      !prefs.includeAdzuna &&
      !prefs.includeJsearch &&
      !prefs.includeHimalayas &&
      !prefs.includeRemotive &&
      !prefs.includeArbeitnow &&
      effectiveBoards.length === 0
    ) {
      onError(
        new Error(
          "Enable at least one all-company job feed or direct company board in Sources & API keys before searching.",
        ),
      );
      return;
    }
    setSearching(true);
    setActiveDrawer(null);
    try {
      const autoQuery = !prefs.query.trim()
        ? (activeAiProfile?.suggestedQueries.join(", ") ??
          localLevelEstimate.suggestedQuery)
        : "";
      const requestToRun = {
        ...prefs,
        ...(autoQuery ? { query: autoQuery } : {}),
        atsBoards: effectiveBoards,
      };
      const response = await searchPublicJobs(requestToRun);
      applySearchResponse(response);
      setMobileShowDetail(false);
      const failedCount = response.sources.filter((s) => s.error).length;
      const autoNote = autoQuery ? " using auto-detected role queries" : "";
      onNotice({
        kind: "success",
        text: `Scored ${response.postings.length} postings locally against “${targetResume.title}”${autoNote}${failedCount ? ` (${failedCount} source warning${failedCount === 1 ? "" : "s"} — see Sources)` : ""}.`,
      });
    } catch (error) {
      onError(error);
    } finally {
      setSearching(false);
    }
  }

  function handleAddManualJob(input: {
    title: string;
    company: string;
    location: string;
    url: string;
    description: string;
  }): boolean {
    try {
      const posting = createManualJobPosting(input);
      addManualPosting(posting);
      setSelectedJobId(posting.id);
      setActiveDrawer(null);
      onNotice({
        kind: "success",
        text: `Added “${posting.title}” and scored it locally against “${targetResume.title}”.`,
      });
      return true;
    } catch (error) {
      onError(error);
      return false;
    }
  }

  async function handleAnalyzeTopWithAi() {
    if (!aiConsent || aiBusy) return;
    const topTargets = filteredMatches.slice(0, MAX_JOB_AI_CANDIDATES);
    if (topTargets.length === 0) return;
    setAiBusy(true);
    try {
      const report = await analyzeJobMatches(
        targetResume,
        topTargets.map((match) => ({
          jobId: match.posting.id,
          title: match.posting.title,
          company: match.posting.company,
          location: match.posting.location,
          description: match.posting.description,
        })),
        true,
      );
      const nextMap: Record<string, JobMatchAiItem> = {};
      for (const item of report.items) {
        nextMap[item.jobId] = item;
      }
      setAiInsights(nextMap);
      setAiInsightsKey(targetContentKey);
      onNotice({
        kind: "success",
        text: `Completed AI deep-fit analysis for ${report.items.length} top role${report.items.length === 1 ? "" : "s"}.`,
      });
    } catch (error) {
      if (isAiCancelledError(error)) {
        onNotice({ kind: "success", text: "AI job-fit analysis cancelled." });
      } else {
        onError(error);
      }
    } finally {
      setAiConsent(false);
      setAiBusy(false);
    }
  }

  async function handleDeduceLevelWithAi() {
    if (!profileConsent || profileBusy) return;
    setProfileBusy(true);
    try {
      const profile = await inferJobSearchProfile(
        targetResume,
        watchlistCompanyNames.slice(0, 12),
        true,
      );
      setAiProfile(profile);
      setAiProfileKey(targetContentKey);
      setLevelSelection(profile.targetLevel);
      onNotice({
        kind: "success",
        text: `Deduced target level “${profile.levelLabel}” with ${profile.suggestedQueries.length} calibrated role queries.`,
      });
    } catch (error) {
      if (isAiCancelledError(error)) {
        onNotice({ kind: "success", text: "AI level deduction cancelled." });
      } else {
        onError(error);
      }
    } finally {
      setProfileConsent(false);
      setProfileBusy(false);
    }
  }

  function handleApplyAiProfile(profile: JobSearchProfile) {
    setLevelSelection(profile.targetLevel);
    setPrefs((current) => ({
      ...current,
      query: profile.suggestedQueries.join(", "),
    }));
    setActiveDrawer(null);
    onNotice({
      kind: "success",
      text: `Applied ${profile.levelLabel} and ${profile.suggestedQueries.length} search queries.`,
    });
  }

  function toggleSaveJob(jobId: string) {
    try {
      toggleSaved(jobId);
      setSelectedJobId(jobId);
    } catch (error) {
      onError(error);
    }
  }

  function dismissJob(jobId: string) {
    const idx = pageMatches.findIndex((m) => m.posting.id === jobId);
    const nextCandidate = pageMatches[idx + 1] ?? pageMatches[idx - 1] ?? null;
    setDismissedIds((current) =>
      current.includes(jobId) ? current : [...current, jobId],
    );
    setSelectedJobId(nextCandidate?.posting.id ?? null);
  }

  function handleListKeyDown(event: React.KeyboardEvent<HTMLDivElement>) {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    if (pageMatches.length === 0) return;
    const active = document.activeElement;
    if (
      active instanceof HTMLInputElement ||
      active instanceof HTMLSelectElement ||
      active instanceof HTMLTextAreaElement
    ) {
      return;
    }
    event.preventDefault();
    const currentIdx = pageMatches.findIndex(
      (m) => m.posting.id === selectedMatch?.posting.id,
    );
    const nextIdx =
      event.key === "ArrowDown"
        ? Math.min(pageMatches.length - 1, currentIdx + 1)
        : Math.max(0, currentIdx - 1);
    const next = pageMatches[nextIdx];
    if (next) setSelectedJobId(next.posting.id);
  }

  function buildMarkdownReport(): string {
    return formatJobMatchMarkdownReport({
      resume: targetResume,
      matches: filteredMatches,
      sources: sourceStatuses,
      query: prefs.query,
      location: prefs.location,
      remoteOnly: prefs.remoteOnly,
      aiInsights: activeAiInsights,
    });
  }

  async function handleExportReport() {
    try {
      const markdown = buildMarkdownReport();
      const slug = targetResume.title
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-+|-+$/g, "")
        .slice(0, 48);
      const filename = `${slug || "resume"}-job-matches.md`;
      const saved = await exportDocument(
        new Blob([markdown], { type: "text/markdown;charset=utf-8" }),
        filename,
        "md",
      );
      if (saved) {
        onNotice({
          kind: "success",
          text: `Exported Markdown match report (${filename}).`,
        });
      }
    } catch (error) {
      onError(error);
    }
  }

  function handleCopyReport() {
    const markdown = buildMarkdownReport();
    void navigator.clipboard
      .writeText(markdown)
      .then(() => {
        onNotice({
          kind: "success",
          text: "Copied Markdown job match report to clipboard.",
        });
      })
      .catch(() => {
        onError(new Error("Unable to access the clipboard."));
      });
  }

  const aiCandidateCount = Math.min(
    filteredMatches.length,
    MAX_JOB_AI_CANDIDATES,
  );
  const levelBadgeLabel =
    levelSelection === "any"
      ? "Any level"
      : CAREER_LEVEL_LABELS[effectiveTargetLevel ?? localLevelEstimate.level];
  const toggleDrawer = (drawer: Exclude<ActiveDrawer, null>) =>
    setActiveDrawer((current) => (current === drawer ? null : drawer));

  return (
    <div className="job-workbench" aria-label="Job matches workbench">
      <header className="job-command-bar">
        <form
          className="job-search-strip"
          onSubmit={(e) => void handleSearch(e)}
        >
          <h1 className="sr-only">All-company job search</h1>
          <select
            className="job-bar-select"
            aria-label="Score against resume"
            value={targetResume.id}
            onChange={(event) => {
              setTargetResumeId(event.target.value);
              setPage(1);
            }}
          >
            {resumes.map((item) => (
              <option key={item.id} value={item.id}>
                {item.title}
              </option>
            ))}
          </select>

          <input
            type="text"
            className="job-bar-input job-bar-input--query"
            aria-label="Role or skill query"
            placeholder="Role or skill query (leave blank for auto-match)"
            value={prefs.query}
            onChange={(event) =>
              setPrefs((current) => ({ ...current, query: event.target.value }))
            }
          />

          <input
            type="text"
            className="job-bar-input job-bar-input--location"
            aria-label="Location or metro"
            placeholder="City or metro (e.g. San Jose, CA)"
            value={prefs.location}
            onChange={(event) =>
              setPrefs((current) => ({
                ...current,
                location: event.target.value,
              }))
            }
          />

          <label className="job-checkbox job-bar-remote">
            <input
              type="checkbox"
              checked={prefs.remoteOnly}
              onChange={(event) =>
                setPrefs((current) => ({
                  ...current,
                  remoteOnly: event.target.checked,
                }))
              }
            />
            <span>Remote only</span>
          </label>

          <button
            type="submit"
            className="button primary small job-bar-search-btn"
            disabled={!desktop || searching}
          >
            {searching ? (
              <>
                <LoaderCircle size={14} className="spin" aria-hidden="true" />{" "}
                Searching…
              </>
            ) : (
              <>
                <Search size={14} aria-hidden="true" /> Search public jobs
              </>
            )}
          </button>

          <button
            type="button"
            className="icon-button theme-toggle"
            aria-label={
              theme === "dark"
                ? "Switch to light studio theme"
                : "Switch to dark studio theme"
            }
            aria-pressed={theme === "dark"}
            onClick={onToggleTheme}
          >
            {theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
          </button>
        </form>

        <div className="job-utility-strip">
          <div className="job-utility-left">
            <button
              type="button"
              className={`job-utility-btn ${activeDrawer === "level" ? "active" : ""}`}
              aria-expanded={activeDrawer === "level"}
              onClick={() => toggleDrawer("level")}
            >
              <Layers size={13} aria-hidden="true" /> Level: {levelBadgeLabel}
            </button>

            <button
              type="button"
              className={`job-utility-btn ${activeDrawer === "sources" ? "active" : ""}`}
              aria-expanded={activeDrawer === "sources"}
              onClick={() => toggleDrawer("sources")}
            >
              <SlidersHorizontal size={13} aria-hidden="true" /> Sources (
              {enabledFeedCount})
              {sourceErrorCount > 0 && (
                <span className="job-utility-warn">{sourceErrorCount}</span>
              )}
            </button>

            <button
              type="button"
              className={`job-utility-btn ${activeDrawer === "manual" ? "active" : ""}`}
              aria-expanded={activeDrawer === "manual"}
              onClick={() => toggleDrawer("manual")}
            >
              <FilePlus2 size={13} aria-hidden="true" /> Paste JD
            </button>

            {!desktop && (
              <span className="job-preview-pill" role="status">
                <AlertCircle size={13} aria-hidden="true" /> Browser preview ·
                paste JDs to score locally
              </span>
            )}
          </div>

          {rankedMatches.length > 0 && (
            <div className="job-utility-right">
              <button
                type="button"
                className="job-utility-btn"
                onClick={handleCopyReport}
              >
                <ClipboardCopy size={13} aria-hidden="true" /> Copy report
              </button>
              <button
                type="button"
                className="job-utility-btn"
                onClick={() => void handleExportReport()}
              >
                <Download size={13} aria-hidden="true" /> Export Markdown report
              </button>
              {hasSearchResults && (
                <button
                  type="button"
                  className="job-utility-btn"
                  title="Saved and pasted jobs are kept"
                  onClick={clearResults}
                >
                  <Trash2 size={13} aria-hidden="true" /> Clear results
                </button>
              )}
            </div>
          )}
        </div>
      </header>

      {activeDrawer === "sources" && (
        <JobSourcesDrawer
          prefs={prefs}
          aggregatorStatuses={aggregatorStatuses}
          sourceStatuses={sourceStatuses}
          includeAtsBoards={includeAtsBoards}
          keyBusy={keyBusy}
          boardInputError={boardInputError}
          onUpdatePrefs={setPrefs}
          onToggleIncludeAtsBoards={setIncludeAtsBoards}
          onAddBoard={addBoard}
          onAddAllPresets={addAllMissingPresets}
          onRemoveBoard={removeBoard}
          onClearBoardError={() => setBoardInputError(null)}
          onSaveCredentials={handleSaveAggregatorKey}
          onClearCredentials={handleClearAggregatorKey}
          onClose={() => setActiveDrawer(null)}
        />
      )}

      {activeDrawer === "level" && (
        <section className="job-drawer" aria-label="Target level and ladders">
          <div className="job-drawer-header">
            <div>
              <h2>Target level &amp; company ladders</h2>
              <p className="job-watchlist-hint">
                Adjust scoring seniority or run consented AI level deduction.
              </p>
            </div>
            <button
              type="button"
              className="icon-button"
              aria-label="Close level drawer"
              onClick={() => setActiveDrawer(null)}
            >
              <X size={16} aria-hidden="true" />
            </button>
          </div>
          <JobLevelProfilePanel
            levelSelection={levelSelection}
            inferredLevel={localLevelEstimate.level}
            inferredRationale={localLevelEstimate.rationale}
            inferredQuery={localLevelEstimate.suggestedQuery}
            localEquivalents={localCompanyEquivalents}
            aiProfile={activeAiProfile}
            aiConsent={profileConsent}
            aiBusy={profileBusy}
            onChangeLevelSelection={setLevelSelection}
            onApplyLocalQuery={() => {
              setPrefs((current) => ({
                ...current,
                query: localLevelEstimate.suggestedQuery,
              }));
              setActiveDrawer(null);
              onNotice({
                kind: "success",
                text: "Filled search query with suggested role titles for your level.",
              });
            }}
            onToggleAiConsent={setProfileConsent}
            onRunAiDeduction={() => void handleDeduceLevelWithAi()}
            onCancelAi={() => void cancelAiRequest()}
            onApplyAiProfile={handleApplyAiProfile}
          />
        </section>
      )}

      {activeDrawer === "manual" && (
        <ManualJobDrawer
          onAddManual={handleAddManualJob}
          onClose={() => setActiveDrawer(null)}
        />
      )}

      <div
        className={`job-split-pane ${mobileShowDetail ? "job-split-pane--detail-open" : ""}`}
      >
        <section
          className="job-master-pane"
          aria-label="Ranked job list"
          onKeyDown={handleListKeyDown}
        >
          <div className="job-master-controls">
            <div className="job-master-tabs-row">
              <div
                className="job-tier-pills"
                role="group"
                aria-label="Filter by match tier"
              >
                {(
                  [
                    ["all", `All (${relevantMatches.length})`],
                    ["high", `High (${highCount})`],
                    ["medium", `Medium (${mediumCount})`],
                    [
                      "low",
                      `Low (${relevantMatches.length - highCount - mediumCount})`,
                    ],
                    ["saved", `Saved (${savedCount})`],
                  ] as const
                ).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    className={`job-tier-btn ${tierFilter === value ? "active" : ""}`}
                    aria-pressed={tierFilter === value}
                    onClick={() => {
                      setTierFilter(value);
                      setPage(1);
                    }}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="job-master-filter-row">
              <input
                type="search"
                className="job-result-search"
                aria-label="Filter scored results"
                placeholder="Filter by title, company, location, or keyword…"
                value={resultFilter}
                onChange={(event) => {
                  setResultFilter(event.target.value);
                  setPage(1);
                }}
              />
              <select
                className="job-sort-select"
                aria-label="Sort matches"
                value={sortOrder}
                onChange={(event) => {
                  setSortOrder(event.target.value as SortOrder);
                  setPage(1);
                }}
              >
                <option value="score">Best match</option>
                <option value="newest">Newest</option>
              </select>
            </div>

            {(unrelatedCount > 0 || dismissedIds.length > 0) && (
              <div className="job-master-triage-row">
                {unrelatedCount > 0 && (
                  <label className="job-checkbox job-checkbox--compact">
                    <input
                      type="checkbox"
                      checked={hideUnrelatedTracks}
                      onChange={(event) => {
                        setHideUnrelatedTracks(event.target.checked);
                        setPage(1);
                      }}
                    />
                    <span>
                      Hide unrelated tracks &amp; mismatched levels (
                      {unrelatedCount})
                    </span>
                  </label>
                )}
                {dismissedIds.length > 0 && (
                  <button
                    type="button"
                    className="job-preset-btn"
                    onClick={() => setDismissedIds([])}
                  >
                    <RotateCcw size={11} aria-hidden="true" /> Restore{" "}
                    {dismissedIds.length} dismissed
                  </button>
                )}
              </div>
            )}
          </div>

          {shortlistError && (
            <div className="job-list-alert job-list-alert--error" role="alert">
              <span>{shortlistError}</span>
              <button
                type="button"
                className="button small"
                onClick={retryShortlist}
              >
                {shortlistLoaded ? "Retry saving" : "Retry loading"}
              </button>
            </div>
          )}
          {truncatedAt !== null && (
            <div className="job-list-alert" role="status">
              Search stopped at its {truncatedAt.toLocaleString()}-job limit, so
              some matches are not shown. Narrow the role, location, or sources
              to see them.
            </div>
          )}

          <div className="job-master-list">
            {pageMatches.length === 0 ? (
              <div className="job-list-empty">
                {rankedMatches.length === 0 ? (
                  <>
                    <p>
                      {sourceStatuses.length > 0
                        ? `${sourceStatuses.reduce((sum, s) => sum + s.fetchedCount, 0).toLocaleString()} listings scanned, but none matched your query or location.`
                        : "Search public career portals or paste a job description to rank roles against your resume."}
                    </p>
                    <div className="job-search-actions">
                      {desktop && (
                        <button
                          type="button"
                          className="button primary small"
                          disabled={searching}
                          onClick={() => void handleSearch()}
                        >
                          <Search size={13} aria-hidden="true" /> Run job search
                        </button>
                      )}
                      <button
                        type="button"
                        className="button small"
                        onClick={() => setActiveDrawer("manual")}
                      >
                        <FilePlus2 size={13} aria-hidden="true" /> Paste a JD
                      </button>
                    </div>
                  </>
                ) : (
                  <p>No postings match your current tier or filter.</p>
                )}
              </div>
            ) : (
              pageMatches.map((match, idx) => (
                <JobMatchRow
                  key={match.posting.id}
                  match={match}
                  rank={pageStart + idx + 1}
                  selected={selectedMatch?.posting.id === match.posting.id}
                  saved={savedSet.has(match.posting.id)}
                  onSelect={() => {
                    setSelectedJobId(match.posting.id);
                    setMobileShowDetail(true);
                  }}
                />
              ))
            )}
          </div>

          {filteredMatches.length > 0 && (
            <footer className="job-pagination" aria-label="Results pagination">
              <button
                type="button"
                className="button small"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
              >
                <ChevronLeft size={14} aria-hidden="true" /> Prev
              </button>
              <span className="job-pagination-status">
                {pageStart + 1}–
                {Math.min(pageStart + PAGE_SIZE, filteredMatches.length)} of{" "}
                {filteredMatches.length} · Page {safePage}/{totalPages}
              </span>
              <button
                type="button"
                className="button small"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
              >
                Next <ChevronRight size={14} aria-hidden="true" />
              </button>
            </footer>
          )}
        </section>

        <div className="job-reader-slot">
          {selectedMatch ? (
            <JobMatchDetailPane
              match={selectedMatch}
              rank={selectedRank}
              saved={savedSet.has(selectedMatch.posting.id)}
              aiInsight={activeAiInsights[selectedMatch.posting.id]}
              aiCandidateCount={aiCandidateCount}
              aiConsent={aiConsent}
              aiBusy={aiBusy}
              onBackToList={() => setMobileShowDetail(false)}
              onToggleSave={toggleSaveJob}
              onDismiss={dismissJob}
              onTailor={(posting, mode) => {
                // Keep scoring against this resume when the user comes back.
                setTargetResumeId(targetResume.id);
                onTailorForJob(targetResume.id, posting, mode);
              }}
              onRemoveManual={(jobId) => {
                removeManualPosting(jobId);
                setSelectedJobId(null);
              }}
              onToggleAiConsent={setAiConsent}
              onAnalyzeTopWithAi={() => void handleAnalyzeTopWithAi()}
              onCancelAi={() => void cancelAiRequest()}
              onError={onError}
            />
          ) : (
            <div className="job-reader-empty">
              <h2>Select a role to inspect</h2>
              <p>
                Match scores, matched vs. missing skills, optional AI deep fit,
                and the full job description appear here alongside the ranked
                list.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
