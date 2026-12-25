import { useCallback, useEffect, useRef, useState } from "react";
import {
  applyPartialProposal,
  applyRoleTailorProposal,
  applySkillGroupsProposal,
  COPILOT_MODELS,
  defaultAiSettings,
  defaultProposalSelection,
  errorMessage,
  PROVIDER_LABELS,
  selectCutsForPages,
  validateProposal,
  type AiProposal,
  type AiSettings,
  type CutProposal,
  type PageTarget,
  type ProposalSelection,
  type ProviderKind,
  type Resume,
  type RoleTailorProposal,
  type SkillGroupsApplyOptions,
  type SkillGroupsProposal,
  type SummaryOptionsProposal,
} from "../model";
import {
  aiProviderStatus,
  cancelAiRequest,
  clearProviderApiKey,
  copilotStatus,
  desktop,
  generateResume,
  generateSkillGroups,
  generateSummaryOptions,
  isAiCancelledError,
  listProviderModels,
  loginToCopilot,
  saveAiSettings,
  setProviderApiKey,
  suggestBulletCuts,
  tailorExperienceRole,
  type CopilotStatus,
  type ProviderCredentialStatus,
} from "../platform";
import {
  classifyFailure,
  failureText,
  recipientsFor,
  type AiFailure,
  type AssistantView,
  type RequestOwner,
  type TailorTask,
} from "../components/copilot/coachModel";
import type { AiBusyKind } from "../components/copilot/ProposalPrimitives";
import {
  barMessage,
  outdated,
  useCoachSessions,
  type RequestMessage,
} from "./useCoachSessions";

export type StudioNotice = {
  kind: "success" | "error";
  text: string;
  canUndo?: boolean;
  /** The coaching or tailoring request this is about, if any. */
  owner?: RequestOwner;
};

/** Where focus goes once, after a route opens the assistant. */
export type AssistantFocus = "heading" | "highlightMenu" | "keywords";

export type TailorScreen = "inputs" | "result" | "done";

export const MISSING_FACTS_MESSAGE =
  "Add some experience, projects, skills, or a draft summary first so the AI has real facts to work with.";

const TAILOR_TASKS: TailorTask[] = ["resume", "summary", "role", "length"];

function forEachTask<T>(value: T): Record<TailorTask, T> {
  return Object.fromEntries(
    TAILOR_TASKS.map((task) => [task, value]),
  ) as Record<TailorTask, T>;
}

type Suggestion = {
  value: AiProposal;
  source: string;
  selection: ProposalSelection;
};
type SummarySuggestion = {
  value: SummaryOptionsProposal;
  source: string;
};
type SkillGroupsSuggestion = {
  value: SkillGroupsProposal;
  resumeId: string;
  sourceSkillsKey: string;
};
type RoleSuggestion = {
  value: RoleTailorProposal;
  source: string;
  selection: boolean[];
};
type CutSuggestions = {
  value: CutProposal;
  resume: Resume;
  source: string;
  selection: boolean[];
};
export function hasDraftFacts(target: Resume): boolean {
  return Boolean(
    target.summary.trim() ||
    target.experience.some(
      (entry) => entry.role.trim() || entry.bullets.some((text) => text.trim()),
    ) ||
    target.projects.some(
      (project) =>
        project.name.trim() || project.bullets.some((text) => text.trim()),
    ) ||
    target.skills.some((skill) => skill.trim()) ||
    target.skillGroups.some((g) => g.items.some((i) => i.trim())),
  );
}

export function useStudioAiWorkflows({
  resume,
  resumeSnapshot,
  applyResumeDirect,
  recordAiHistory,
  setNotice,
  report,
}: {
  resume: Resume | undefined;
  resumeSnapshot: string;
  applyResumeDirect: (next: Resume) => void;
  recordAiHistory: (previous: Resume) => string;
  setNotice: (notice: StudioNotice | null) => void;
  report: (error: unknown) => void;
}) {
  const requestSeq = useRef(0);
  const inFlight = useRef<{
    owner: RequestOwner | null;
    kind: Exclude<AiBusyKind, null>;
  } | null>(null);
  const resumeSwitches = useRef(0);
  const [aiSettings, setAiSettings] = useState<AiSettings>(() =>
    defaultAiSettings(),
  );
  const [providerStates, setProviderStates] = useState<
    ProviderCredentialStatus[]
  >([]);
  const [availableModelsByProvider, setAvailableModelsByProvider] = useState<
    Partial<Record<ProviderKind, string[]>>
  >(() => ({ copilot: [...COPILOT_MODELS] }));
  const [modelsLoading, setModelsLoading] = useState<
    Partial<Record<ProviderKind, boolean>>
  >({});
  const [modelsError, setModelsError] = useState<
    Partial<Record<ProviderKind, string>>
  >({});
  const [copilot, setCopilot] = useState<CopilotStatus | null>(null);
  const [busy, setBusy] = useState<AiBusyKind>(null);
  const [activeOwner, setActiveOwner] = useState<RequestOwner | null>(null);
  /** What `activeOwner` is doing, which `busy` stops saying during an import. */
  const [activeKind, setActiveKind] = useState<AiBusyKind>(null);
  const [assistantView, setAssistantView] = useState<AssistantView>("coach");
  const [assistantFocus, setAssistantFocus] = useState<AssistantFocus | null>(
    null,
  );
  const [tailorTask, setTailorTask] = useState<TailorTask>("resume");
  const [tailorRoleId, setTailorRoleId] = useState("");
  const [tailorScreens, setTailorScreens] = useState(() =>
    forEachTask<TailorScreen>("inputs"),
  );
  const [tailorMessages, setTailorMessages] = useState(() =>
    forEachTask<RequestMessage | null>(null),
  );
  const [tailorApplied, setTailorApplied] = useState<{
    task: TailorTask;
    historyId: string;
    undoable: boolean;
  } | null>(null);
  const [summaryChoice, setSummaryChoice] = useState<number | null>(null);
  const [tailorInstructions, setTailorInstructions] = useState("");
  const [suggestion, setSuggestion] = useState<Suggestion | null>(null);
  const [summarySuggestion, setSummarySuggestion] =
    useState<SummarySuggestion | null>(null);
  const [skillGroupsConsent, setSkillGroupsConsent] = useState(false);
  const [skillGroupsSuggestion, setSkillGroupsSuggestion] =
    useState<SkillGroupsSuggestion | null>(null);
  const [roleSuggestion, setRoleSuggestion] = useState<RoleSuggestion | null>(
    null,
  );
  const [cutTarget, setCutTarget] = useState<PageTarget>(2);
  const [cutSuggestions, setCutSuggestions] = useState<CutSuggestions | null>(
    null,
  );
  const recipients = recipientsFor(aiSettings);

  // Consent covers only the providers it named, so a change of recipients voids it.
  const recipientsKey = `${aiSettings.primaryProvider}|${aiSettings.verifierEnabled ? aiSettings.verifierProvider : ""}`;
  const [consentedRecipients, setConsentedRecipients] = useState(recipientsKey);
  if (recipientsKey !== consentedRecipients) {
    setConsentedRecipients(recipientsKey);
    setSkillGroupsConsent(false);
  }

  // Every tailoring request sends the resume, so an edit outdates its message.
  const [seenSnapshot, setSeenSnapshot] = useState(resumeSnapshot);
  if (resumeSnapshot !== seenSnapshot) {
    setSeenSnapshot(resumeSnapshot);
    setTailorMessages((current) => {
      const next = { ...current };
      for (const task of TAILOR_TASKS) next[task] = outdated(next[task]);
      return next;
    });
  }

  const coach = useCoachSessions({
    resume,
    provider: aiSettings.primaryProvider,
    activeSessionId:
      activeOwner?.type === "coach" ? activeOwner.sessionId : null,
    startRequest,
    announce,
    applyResumeDirect,
    recordAiHistory,
    report,
  });

  function setTailorMessage(task: TailorTask, message: RequestMessage | null) {
    setTailorMessages((current) => ({ ...current, [task]: message }));
  }

  function setTailorScreen(task: TailorTask, screen: TailorScreen) {
    setTailorScreens((current) => ({ ...current, [task]: screen }));
  }

  function clearFailures(isCleared: (failure: AiFailure) => boolean) {
    coach.clearFailures(isCleared);
    setTailorMessages((current) => {
      const next = { ...current };
      for (const task of TAILOR_TASKS) {
        const message = next[task];
        if (message?.type === "failed" && isCleared(message.failure)) {
          next[task] = null;
        }
      }
      return next;
    });
  }

  /** Whether Review on a notice about this request would show that request. */
  function canOpenRequest(owner: RequestOwner): boolean {
    return owner.type === "coach"
      ? coach.canShowSession(owner.sessionId)
      : owner.resumeId === resume?.id &&
          (tailorSources[owner.task] !== null ||
            tailorMessages[owner.task] !== null);
  }

  /** Whether this request's failure still stands. Signing in, for one, ends it. */
  function requestHasFailed(owner: RequestOwner): boolean {
    return owner.type === "coach"
      ? coach.hasFailed(owner.sessionId)
      : owner.resumeId === resume?.id &&
          tailorMessages[owner.task]?.type === "failed";
  }

  /** For inputs every task sends, such as the job description. */
  function clearTailorMessages() {
    setTailorMessages(forEachTask<RequestMessage | null>(null));
  }

  function changeTailorInstructions(value: string) {
    setTailorInstructions(value);
    clearTailorMessages();
  }

  function openAssistant(view: AssistantView, focus?: AssistantFocus) {
    setAssistantView(view);
    setAssistantFocus(focus ?? null);
  }

  /** Opens a task where it was left, except that keywords are only on its inputs. */
  function openTailorTask(task: TailorTask, focus: AssistantFocus) {
    setTailorTask(task);
    if (tailorScreens[task] === "done") leaveTailorDone();
    else if (focus === "keywords") setTailorScreen(task, "inputs");
    openAssistant("tailor", focus);
  }

  function openRequestOwner(owner: RequestOwner) {
    if (owner.type === "coach") {
      coach.openSession(owner.sessionId);
      openAssistant("coach", "heading");
      return;
    }
    setTailorTask(owner.task);
    openAssistant("tailor", "heading");
  }

  function resetAiTransientForResumeSwitch(startOver = true) {
    resumeSwitches.current += 1;
    setSuggestion(null);
    setSummarySuggestion(null);
    setSummaryChoice(null);
    setSkillGroupsSuggestion(null);
    setSkillGroupsConsent(false);
    setRoleSuggestion(null);
    setCutSuggestions(null);
    setCutTarget(2);
    setTailorScreens(forEachTask<TailorScreen>("inputs"));
    setTailorMessages(forEachTask<RequestMessage | null>(null));
    setTailorApplied(null);
    // Its answer will be dropped, even after coming back, so stop showing it.
    // Read from the ref: an import can call this from a render before it ended.
    const running = inFlight.current;
    if (running?.owner?.type === "tailor") {
      const abandoned = { ...running.owner, resumeId: "" };
      inFlight.current = { ...running, owner: abandoned };
      setActiveOwner(abandoned);
    }
    coach.handleResumeSwitch(startOver);
    if (startOver) openAssistant("coach");
  }

  const refreshProviderModels = useCallback(
    async (provider: ProviderKind, ollamaBaseUrl?: string) => {
      if (!desktop) return;
      setModelsLoading((current) => ({ ...current, [provider]: true }));
      setModelsError((current) => {
        if (!(provider in current)) return current;
        const next = { ...current };
        delete next[provider];
        return next;
      });
      try {
        const models = await listProviderModels(provider, ollamaBaseUrl);
        setAvailableModelsByProvider((current) => ({
          ...current,
          [provider]: models,
        }));
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : typeof error === "string"
              ? error
              : "Unable to load available models.";
        setModelsError((current) => ({ ...current, [provider]: message }));
      } finally {
        setModelsLoading((current) => ({ ...current, [provider]: false }));
      }
    },
    [],
  );

  function syncModelsForSettings(
    settings: AiSettings,
    providers: ProviderCredentialStatus[],
  ) {
    if (!desktop) return;
    const targets = new Set<ProviderKind>([settings.primaryProvider]);
    if (settings.verifierEnabled) {
      targets.add(settings.verifierProvider);
    }
    for (const provider of targets) {
      const info = providers.find((item) => item.provider === provider);
      const shouldFetch =
        provider === "copilot" ||
        provider === "ollama" ||
        Boolean(info?.configured);
      if (shouldFetch) {
        void refreshProviderModels(
          provider,
          provider === "ollama" ? settings.ollamaBaseUrl : undefined,
        );
      }
    }
  }

  /** Leaves a request that started meanwhile showing as running. */
  function finishBusy(kind: "status" | "settings") {
    setBusy((current) => (current === kind ? null : current));
  }

  /** Import cleanup runs outside the request lock, so one can still be running. */
  function setImportBusy(next: AiBusyKind) {
    setBusy(next ?? inFlight.current?.kind ?? null);
  }

  async function refreshCopilot() {
    setBusy("status");
    try {
      const [status, providerInfo] = await Promise.all([
        copilotStatus(),
        aiProviderStatus(),
      ]);
      setAiSettings(providerInfo.settings);
      setProviderStates(providerInfo.providers);
      setCopilot(
        providerInfo.copilot.version || providerInfo.copilot.available
          ? providerInfo.copilot
          : status,
      );
      syncModelsForSettings(providerInfo.settings, providerInfo.providers);
    } catch (error) {
      report(error);
    } finally {
      finishBusy("status");
    }
  }

  useEffect(() => {
    void Promise.resolve().then(() => refreshCopilot());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleSaveAiSettings(next: AiSettings) {
    setBusy("settings");
    try {
      const saved = await saveAiSettings(next);
      setAiSettings(saved);
      // An earlier failure names the provider that was set then.
      clearFailures(() => true);
      const providerInfo = await aiProviderStatus();
      setProviderStates(providerInfo.providers);
      if (providerInfo.copilot.version || providerInfo.copilot.available) {
        setCopilot(providerInfo.copilot);
      }
      syncModelsForSettings(saved, providerInfo.providers);
      setNotice({
        kind: "success",
        text: `AI settings updated (${PROVIDER_LABELS[saved.primaryProvider]} · ${saved.primaryModel}).`,
      });
    } catch (error) {
      report(error);
    } finally {
      finishBusy("settings");
    }
  }

  async function handleSaveApiKey(provider: ProviderKind, apiKey: string) {
    setBusy("settings");
    try {
      await setProviderApiKey(provider, apiKey);
      clearFailures(() => true);
      const providerInfo = await aiProviderStatus();
      setAiSettings(providerInfo.settings);
      setProviderStates(providerInfo.providers);
      void refreshProviderModels(
        provider,
        provider === "ollama" ? providerInfo.settings.ollamaBaseUrl : undefined,
      );
      setNotice({
        kind: "success",
        text: `${PROVIDER_LABELS[provider]} key stored in your OS credential store.`,
      });
    } catch (error) {
      report(error);
    } finally {
      finishBusy("settings");
    }
  }

  async function handleClearApiKey(provider: ProviderKind) {
    setBusy("settings");
    try {
      await clearProviderApiKey(provider);
      clearFailures(() => true);
      const providerInfo = await aiProviderStatus();
      setAiSettings(providerInfo.settings);
      setProviderStates(providerInfo.providers);
      const info = providerInfo.providers.find(
        (item) => item.provider === provider,
      );
      if (info?.configured || provider === "ollama") {
        void refreshProviderModels(
          provider,
          provider === "ollama"
            ? providerInfo.settings.ollamaBaseUrl
            : undefined,
        );
      } else {
        setAvailableModelsByProvider((current) => {
          const next = { ...current };
          delete next[provider];
          return next;
        });
        setModelsError((current) => {
          const next = { ...current };
          delete next[provider];
          return next;
        });
      }
      setNotice({
        kind: "success",
        text: `Removed saved ${PROVIDER_LABELS[provider]} key from your OS credential store.`,
      });
    } catch (error) {
      report(error);
    } finally {
      finishBusy("settings");
    }
  }

  function handleAiError(error: unknown) {
    if (isAiCancelledError(error)) {
      setNotice({
        kind: "success",
        text: "AI request cancelled. Your resume has not been changed.",
      });
      return;
    }
    report(error);
  }

  /** The shell hides this while the action bar for the same request is on screen. */
  function announce(
    owner: RequestOwner,
    outcome: "ready" | "cancelled" | AiFailure,
  ) {
    if (outcome === "ready") {
      setNotice({
        kind: "success",
        text:
          owner.type === "coach"
            ? "Your highlight is ready to review. Your resume has not been changed."
            : "Your suggestions are ready to review. Your resume has not been changed.",
        owner,
      });
    } else if (outcome === "cancelled") {
      setNotice({
        kind: "success",
        text: "AI request cancelled. Your resume has not been changed.",
        owner,
      });
    } else {
      setNotice({
        kind: "error",
        text: failureText(outcome, recipients.primary, false),
        owner,
      });
    }
  }

  async function cancelActiveRequest() {
    const running = inFlight.current?.owner ?? null;
    // A removed highlight, or tailoring for a resume no longer open, has no
    // screen to return to.
    const hasScreen =
      running?.type === "tailor"
        ? running.resumeId === resume?.id
        : running !== null && coach.canShowSession(running.sessionId);
    const owner = hasScreen ? running : null;
    requestSeq.current += 1;
    inFlight.current = null;
    setBusy(null);
    setActiveOwner(null);
    setSkillGroupsConsent(false);
    if (running?.type === "coach") {
      coach.setMessage(running.sessionId, { type: "cancelled" });
    } else if (owner?.type === "tailor") {
      setTailorMessage(owner.task, { type: "cancelled" });
    }
    if (owner) announce(owner, "cancelled");
    await cancelAiRequest();
    if (!owner) {
      setNotice({
        kind: "success",
        text: "AI request cancelled. Your resume has not been changed.",
      });
    }
  }

  async function login() {
    const request = startRequest("login");
    if (!request) return;
    try {
      await loginToCopilot();
      if (!request.isLatest()) return;
      clearFailures(({ cause }) => cause === "signIn");
      setNotice({
        kind: "success",
        text: "GitHub sign-in completed. You can now send a request.",
      });
      setCopilot(await copilotStatus());
    } catch (error) {
      if (request.isLatest()) handleAiError(error);
    } finally {
      request.finish();
    }
  }

  /** Starts the only AI request allowed at a time, or returns null. */
  function startRequest(
    kind: Exclude<AiBusyKind, null>,
    owner: RequestOwner | null = null,
  ) {
    if (inFlight.current) return null;
    requestSeq.current += 1;
    const seq = requestSeq.current;
    const switches = resumeSwitches.current;
    inFlight.current = { owner, kind };
    setBusy(kind);
    setActiveOwner(owner);
    setActiveKind(kind);
    const isLatest = () => requestSeq.current === seq;
    return {
      /** No newer request has started, and this one was not cancelled. */
      isLatest,
      /**
       * Also requires staying on the same resume. Leaving discards the request,
       * even if the person comes back. Coach results are the exception: they
       * are saved with the highlight that asked for them.
       */
      isWanted: () => isLatest() && resumeSwitches.current === switches,
      finish: () => {
        if (!isLatest()) return;
        inFlight.current = null;
        setBusy((current) => (current === kind ? null : current));
        setActiveOwner(null);
      },
    };
  }

  async function runTailorRequest<T>(
    task: TailorTask,
    kind: Exclude<AiBusyKind, null>,
    call: () => Promise<T>,
    succeed: (value: T) => void,
  ) {
    if (!resume) return;
    const owner: RequestOwner = { type: "tailor", task, resumeId: resume.id };
    const request = startRequest(kind, owner);
    if (!request) return;
    setTailorTask(task);
    setTailorMessage(task, null);
    try {
      const value = await call();
      if (!request.isWanted()) return;
      succeed(value);
      setTailorScreen(task, "result");
      announce(owner, "ready");
    } catch (error) {
      if (!request.isWanted()) return;
      if (isAiCancelledError(error)) {
        setTailorMessage(task, { type: "cancelled" });
        announce(owner, "cancelled");
        return;
      }
      const failure = classifyFailure(
        errorMessage(error),
        aiSettings.primaryProvider,
      );
      setTailorMessage(task, { type: "failed", failure });
      announce(owner, failure);
    } finally {
      request.finish();
    }
  }

  /** Called only from a named send button, whose press is the consent. */
  async function sendTailorRequest(task: TailorTask) {
    if (!resume) return;
    if (task !== "role" && !hasDraftFacts(resume)) {
      report(new Error(MISSING_FACTS_MESSAGE));
      return;
    }
    const source = resumeSnapshot;
    const feedback = tailorInstructions.trim() || undefined;
    switch (task) {
      case "resume":
        return runTailorRequest(
          task,
          "generate",
          async () =>
            validateProposal(
              await generateResume(resume, true, feedback),
              resume,
            ),
          (value) =>
            setSuggestion({
              value,
              source,
              selection: defaultProposalSelection(resume, value),
            }),
        );
      case "summary":
        return runTailorRequest(
          task,
          "summaryOptions",
          () => generateSummaryOptions(resume, true, feedback),
          (value) => {
            setSummarySuggestion({ value, source });
            setSummaryChoice(null);
          },
        );
      case "role": {
        const entryId = selectedTailorRoleId;
        if (!entryId) return;
        return runTailorRequest(
          task,
          "tailorRole",
          () => tailorExperienceRole(resume, entryId, true, feedback),
          (value) =>
            setRoleSuggestion({
              value,
              source,
              selection: value.bullets.map(() => true),
            }),
        );
      }
      case "length":
        return runTailorRequest(
          task,
          "cuts",
          () => suggestBulletCuts(resume, true, feedback),
          (value) =>
            setCutSuggestions({
              value,
              resume,
              source,
              selection: selectCutsForPages(resume, value.cuts, cutTarget),
            }),
        );
    }
  }

  const tailorEntryIds = resume
    ? [...resume.experience, ...resume.projects].map(({ id }) => id)
    : [];
  const selectedTailorRoleId = tailorEntryIds.includes(tailorRoleId)
    ? tailorRoleId
    : (tailorEntryIds[0] ?? "");

  const tailorSources: Record<TailorTask, string | null> = {
    resume: suggestion?.source ?? null,
    summary: summarySuggestion?.source ?? null,
    role: roleSuggestion?.source ?? null,
    length: cutSuggestions?.source ?? null,
  };

  /** Whether the resume changed since a task's suggestions were made. */
  function tailorResultIsStale(task: TailorTask): boolean {
    const source = tailorSources[task];
    return source !== null && source !== resumeSnapshot;
  }

  function discardTailorResult(task: TailorTask) {
    if (task === "resume") setSuggestion(null);
    if (task === "summary") {
      setSummarySuggestion(null);
      setSummaryChoice(null);
    }
    if (task === "role") setRoleSuggestion(null);
    if (task === "length") setCutSuggestions(null);
    setTailorScreen(task, "inputs");
    setTailorMessage(task, null);
  }

  function leaveTailorDone() {
    if (!tailorApplied) return;
    discardTailorResult(tailorApplied.task);
    setTailorApplied(null);
  }

  function applyTailorResult(task: "resume" | "summary" | "role") {
    if (!resume || busyWithRequest()) return;
    if (tailorResultIsStale(task)) {
      report(new Error("Your resume changed. Ask again for new suggestions."));
      return;
    }
    try {
      let updated: Resume | null = null;
      if (task === "resume" && suggestion) {
        updated = applyPartialProposal(
          resume,
          suggestion.value,
          suggestion.selection,
        );
      } else if (task === "role" && roleSuggestion) {
        updated = applyRoleTailorProposal(
          resume,
          roleSuggestion.value,
          roleSuggestion.selection,
        );
      } else if (task === "summary" && summaryChoice !== null) {
        const option = summarySuggestion?.value.options[summaryChoice];
        updated = option ? { ...resume, summary: option.summary.trim() } : null;
      }
      if (!updated) return;
      const historyId = recordAiHistory(resume);
      applyResumeDirect(updated);
      // Only the latest apply has a finished screen to leave.
      if (tailorApplied && tailorApplied.task !== task) {
        discardTailorResult(tailorApplied.task);
      }
      setTailorApplied({ task, historyId, undoable: true });
      setTailorScreen(task, "done");
    } catch (error) {
      report(error);
    }
  }

  function busyWithRequest(): boolean {
    return inFlight.current !== null;
  }

  /** Any undo ends the one offered after applying. Undoing that apply reopens it. */
  function handleUndone(historyId: string) {
    coach.handleUndone(historyId);
    if (!tailorApplied) return;
    if (tailorApplied.historyId === historyId) {
      setTailorScreen(tailorApplied.task, "result");
      setTailorApplied(null);
    } else {
      setTailorApplied({ ...tailorApplied, undoable: false });
    }
  }

  function skillsListKey(skills: string[]): string {
    return JSON.stringify(skills.map((s) => s.trim()).filter(Boolean));
  }

  function skillGroupsSourceIsCurrent(
    currentSuggestion: SkillGroupsSuggestion,
  ): boolean {
    if (!resume) return false;
    return (
      resume.id === currentSuggestion.resumeId &&
      skillsListKey(resume.skills) === currentSuggestion.sourceSkillsKey
    );
  }

  async function generateSkillGroupsForResume() {
    if (!resume) return;
    const nonEmptySkills = resume.skills.map((s) => s.trim()).filter(Boolean);
    if (!nonEmptySkills.length) {
      report(
        new Error(
          "Add at least one skill to your skills list before auto-grouping.",
        ),
      );
      return;
    }
    const resumeId = resume.id;
    const sourceSkillsKey = skillsListKey(resume.skills);
    const request = startRequest("skillGroups");
    if (!request) {
      report(
        new Error(
          "Another AI request is still running. Wait for it or cancel it, then group your skills.",
        ),
      );
      return;
    }
    setSkillGroupsSuggestion(null);
    try {
      const value = await generateSkillGroups(
        resume,
        skillGroupsConsent,
        tailorInstructions.trim() || undefined,
      );
      if (!request.isWanted()) return;
      setSkillGroupsSuggestion({ value, resumeId, sourceSkillsKey });
      setNotice({
        kind: "success",
        text: "AI skill groups are ready to review. Your resume has not been changed.",
      });
    } catch (error) {
      if (request.isWanted()) handleAiError(error);
    } finally {
      if (request.isLatest()) setSkillGroupsConsent(false);
      request.finish();
    }
  }

  function applySkillGroupsSuggestion(options?: SkillGroupsApplyOptions) {
    if (!resume || !skillGroupsSuggestion) return;
    if (!skillGroupsSourceIsCurrent(skillGroupsSuggestion)) {
      report(
        new Error(
          "Your skills list changed. Regenerate skill groups before applying.",
        ),
      );
      return;
    }
    try {
      const updated = applySkillGroupsProposal(
        resume,
        skillGroupsSuggestion.value,
        options,
      );
      recordAiHistory(resume);
      applyResumeDirect(updated);
      setSkillGroupsSuggestion(null);
      setNotice({
        kind: "success",
        text: "Skill groups applied. Your skills list is updated and you can undo anytime.",
        canUndo: true,
      });
    } catch (error) {
      report(error);
    }
  }

  function changeCutTarget(target: PageTarget) {
    setCutTarget(target);
    setTailorMessage("length", null);
    setCutSuggestions((current) =>
      current
        ? {
            ...current,
            selection: selectCutsForPages(
              current.resume,
              current.value.cuts,
              target,
            ),
          }
        : null,
    );
  }

  return {
    aiSettings,
    recipients,
    providerStates,
    availableModelsByProvider,
    modelsLoading,
    modelsError,
    refreshProviderModels,
    copilot,
    busy,
    setImportBusy,
    activeOwner,
    activeKind,
    /** Whether a request holds every bar. Sign-in has its own message there. */
    isRequestRunning:
      activeOwner !== null ||
      busy === "skillGroups" ||
      busy === "importCleanup",
    assistantView,
    assistantFocus,
    openAssistant,
    openTailorTask,
    openRequestOwner,
    canOpenRequest,
    requestHasFailed,
    clearAssistantFocus: () => setAssistantFocus(null),
    coach,
    tailor: {
      task: tailorTask,
      screen: tailorScreens[tailorTask],
      message: barMessage(tailorMessages[tailorTask]),
      stale: tailorResultIsStale(tailorTask),
      hasResult: tailorSources[tailorTask] !== null,
      hasWaitingResult: TAILOR_TASKS.some(
        (task) => tailorSources[task] !== null && tailorApplied?.task !== task,
      ),
      applied: tailorApplied,
      instructions: tailorInstructions,
      roleId: selectedTailorRoleId,
      suggestion,
      summarySuggestion,
      summaryChoice,
      roleSuggestion,
      cutSuggestions,
      cutTarget,
      selectTask: (task: TailorTask) => {
        if (tailorScreens[task] === "done") leaveTailorDone();
        setTailorTask(task);
      },
      showScreen: (screen: TailorScreen) => setTailorScreen(tailorTask, screen),
      clearMessage: () => setTailorMessage(tailorTask, null),
      clearAllMessages: clearTailorMessages,
      changeInstructions: changeTailorInstructions,
      selectRole: (id: string) => {
        setTailorRoleId(id);
        setTailorMessage("role", null);
      },
      changeCutTarget,
      chooseSummary: setSummaryChoice,
      changeSelection: (selection: ProposalSelection) =>
        setSuggestion((current) =>
          current ? { ...current, selection } : null,
        ),
      changeRoleSelection: (selection: boolean[]) =>
        setRoleSuggestion((current) =>
          current ? { ...current, selection } : null,
        ),
      changeCutSelection: (selection: boolean[]) =>
        setCutSuggestions((current) =>
          current ? { ...current, selection } : null,
        ),
      send: () => sendTailorRequest(tailorTask),
      discard: () => discardTailorResult(tailorTask),
      startOver: leaveTailorDone,
      apply: applyTailorResult,
    },
    skillGroupsConsent,
    setSkillGroupsConsent,
    skillGroupsSuggestion,
    setSkillGroupsSuggestion,
    skillGroupsSourceIsCurrent,
    generateSkillGroupsForResume,
    applySkillGroupsSuggestion,
    resetAiTransientForResumeSwitch,
    cancelActiveRequest,
    refreshCopilot,
    handleSaveAiSettings,
    handleSaveApiKey,
    handleClearApiKey,
    login,
    handleUndone,
  };
}

export type StudioAi = ReturnType<typeof useStudioAiWorkflows>;
export type TailorController = StudioAi["tailor"];
