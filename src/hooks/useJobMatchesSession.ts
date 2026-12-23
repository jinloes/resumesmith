import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  emptyJobShortlist,
  errorMessage,
  MAX_SHORTLIST_JOBS,
  type JobMatchAiItem,
  type JobPosting,
  type JobSearchProfile,
  type JobSearchResponse,
  type JobShortlist,
  type JobSourceStatus,
  type Resume,
} from "../model";
import type { TargetLevelSelection } from "../components/studio/JobLevelProfilePanel";
import type { MatchTier } from "../jobMatcher";
import { loadJobShortlist, saveJobShortlist } from "../platform";

export type TierTab = "all" | MatchTier | "saved";
export type SortOrder = "score" | "newest";

/**
 * Identifies the resume content an AI result was based on, so edits invalidate it
 * while retargeting or copying the same resume does not.
 */
export function resumeContentKey(resume: Resume): string {
  return JSON.stringify({
    ...resume,
    id: "",
    title: "",
    updatedAt: "",
    jobDescription: "",
    skippedKeywords: [],
  });
}

function mergeShortlists(
  loaded: JobShortlist,
  current: JobShortlist,
): JobShortlist {
  const loadedIds = new Set(loaded.postings.map((posting) => posting.id));
  const postings = [
    ...current.postings.filter((posting) => !loadedIds.has(posting.id)),
    ...loaded.postings,
  ];
  return {
    version: 1,
    postings,
    savedIds: Array.from(new Set([...current.savedIds, ...loaded.savedIds])),
  };
}

/**
 * Job Matches state that outlives the view. Saved and pasted jobs are written to disk;
 * search results, filters, and AI results last until the app closes.
 */
export function useJobMatchesSession() {
  const [shortlist, setShortlist] = useState<JobShortlist>(emptyJobShortlist);
  const [shortlistLoaded, setShortlistLoaded] = useState(false);
  const [shortlistError, setShortlistError] = useState<string | null>(null);
  const latest = useRef(shortlist);
  const persisted = useRef(JSON.stringify(emptyJobShortlist()));
  const queue = useRef<Promise<void>>(Promise.resolve());

  const [targetResumeId, setTargetResumeId] = useState<string | null>(null);
  const [fetchedPostings, setFetchedPostings] = useState<JobPosting[]>([]);
  const [sourceStatuses, setSourceStatuses] = useState<JobSourceStatus[]>([]);
  const [truncatedAt, setTruncatedAt] = useState<number | null>(null);
  const [searching, setSearching] = useState(false);
  const [dismissedIds, setDismissedIds] = useState<string[]>([]);
  const [selectedJobId, setSelectedJobId] = useState<string | null>(null);
  const [tierFilter, setTierFilter] = useState<TierTab>("all");
  const [sortOrder, setSortOrder] = useState<SortOrder>("score");
  const [resultFilter, setResultFilter] = useState("");
  const [hideUnrelatedTracks, setHideUnrelatedTracks] = useState(true);
  const [page, setPage] = useState(1);
  const [includeAtsBoards, setIncludeAtsBoards] = useState(true);

  const [aiBusy, setAiBusy] = useState(false);
  const [aiInsights, setAiInsights] = useState<Record<string, JobMatchAiItem>>(
    {},
  );
  const [aiInsightsKey, setAiInsightsKey] = useState<string | null>(null);
  const [levelSelection, setLevelSelection] =
    useState<TargetLevelSelection>("auto");
  const [profileBusy, setProfileBusy] = useState(false);
  const [aiProfile, setAiProfile] = useState<JobSearchProfile | null>(null);
  const [aiProfileKey, setAiProfileKey] = useState<string | null>(null);

  const reloadShortlist = useCallback(async () => {
    try {
      const loaded = (await loadJobShortlist()) ?? emptyJobShortlist();
      const excess =
        mergeShortlists(loaded, latest.current).postings.length -
        MAX_SHORTLIST_JOBS;
      if (excess > 0) {
        throw new Error(
          `the list would be over its ${MAX_SHORTLIST_JOBS}-job limit. Remove ${excess} of the jobs shown here, then retry.`,
        );
      }
      persisted.current = JSON.stringify(loaded);
      setShortlist((current) => mergeShortlists(loaded, current));
      setShortlistError(null);
      setShortlistLoaded(true);
    } catch (error) {
      setShortlistError(
        `Saved jobs could not be loaded, so new changes are not being saved: ${errorMessage(error)}`,
      );
    }
  }, []);

  const persistShortlist = useCallback(() => {
    // Serialize writes so a slower, older save cannot replace a newer one.
    queue.current = queue.current.then(async () => {
      const next = latest.current;
      const snapshot = JSON.stringify(next);
      if (snapshot === persisted.current) {
        setShortlistError(null);
        return;
      }
      try {
        await saveJobShortlist(next);
        persisted.current = snapshot;
        setShortlistError(null);
      } catch (error) {
        setShortlistError(
          `Saved jobs could not be written: ${errorMessage(error)}`,
        );
      }
    });
  }, []);

  useEffect(() => {
    void Promise.resolve().then(() => reloadShortlist());
  }, [reloadShortlist]);

  useEffect(() => {
    latest.current = shortlist;
    // Never write before a successful load, which would replace an unreadable file.
    if (shortlistLoaded) persistShortlist();
  }, [shortlist, shortlistLoaded, persistShortlist]);

  const allPostings = useMemo(() => {
    const kept = new Set(shortlist.postings.map((posting) => posting.id));
    return [
      ...shortlist.postings,
      ...fetchedPostings.filter((posting) => !kept.has(posting.id)),
    ];
  }, [shortlist.postings, fetchedPostings]);

  function requireShortlistRoom() {
    if (shortlist.postings.length >= MAX_SHORTLIST_JOBS) {
      throw new Error(
        `You can keep up to ${MAX_SHORTLIST_JOBS} saved and pasted jobs. Remove one first.`,
      );
    }
  }

  function addManualPosting(posting: JobPosting) {
    requireShortlistRoom();
    setShortlist((current) => ({
      ...current,
      postings: [posting, ...current.postings],
    }));
  }

  function removeManualPosting(jobId: string) {
    setShortlist((current) => ({
      ...current,
      postings: current.postings.filter((posting) => posting.id !== jobId),
      savedIds: current.savedIds.filter((id) => id !== jobId),
    }));
  }

  function toggleSaved(jobId: string) {
    const posting = allPostings.find((item) => item.id === jobId);
    if (!posting) return;
    const isManual = posting.source === "manual";
    if (shortlist.savedIds.includes(jobId)) {
      setShortlist((current) => ({
        ...current,
        postings: isManual
          ? current.postings
          : current.postings.filter((item) => item.id !== jobId),
        savedIds: current.savedIds.filter((id) => id !== jobId),
      }));
      if (!isManual) {
        // Keep it listed for this session so an accidental unsave can be reversed.
        setFetchedPostings((current) =>
          current.some((item) => item.id === jobId)
            ? current
            : [posting, ...current],
        );
      }
      return;
    }
    if (!isManual) requireShortlistRoom();
    setShortlist((current) => ({
      ...current,
      postings: isManual ? current.postings : [posting, ...current.postings],
      savedIds: [...current.savedIds, jobId],
    }));
  }

  function clearAiInsights() {
    setAiInsights({});
    setAiInsightsKey(null);
  }

  function applySearchResponse(response: JobSearchResponse) {
    const fresh = new Map(response.postings.map((item) => [item.id, item]));
    setFetchedPostings(response.postings);
    setShortlist((current) => ({
      ...current,
      postings: current.postings.map((item) => fresh.get(item.id) ?? item),
    }));
    setSourceStatuses(response.sources);
    setTruncatedAt(response.truncated ? response.postings.length : null);
    setDismissedIds([]);
    setPage(1);
    setSelectedJobId(null);
    clearAiInsights();
  }

  function clearResults() {
    setFetchedPostings([]);
    setSourceStatuses([]);
    setTruncatedAt(null);
    setDismissedIds([]);
    setPage(1);
    setSelectedJobId(null);
    clearAiInsights();
  }

  return {
    allPostings,
    savedIds: shortlist.savedIds,
    shortlistLoaded,
    shortlistError,
    retryShortlist: () =>
      shortlistLoaded ? persistShortlist() : void reloadShortlist(),
    addManualPosting,
    removeManualPosting,
    toggleSaved,
    applySearchResponse,
    clearResults,
    hasSearchResults: fetchedPostings.length > 0 || sourceStatuses.length > 0,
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
  };
}

export type JobMatchesSession = ReturnType<typeof useJobMatchesSession>;
