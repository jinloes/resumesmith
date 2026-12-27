import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  createResume,
  errorMessage,
  PROVIDER_LABELS,
  resumeWithoutCuts,
  syncResumeToCareerLibrary,
  trimmedResumeTitle,
  type AprTarget,
  type JobPosting,
  type Resume,
  type SectionKey,
} from "./model";
import type { AuditItem } from "./audit";
import { desktop } from "./platform";
import { formatLinkedInResumeHighlights } from "./linkedinExport";
import { formatJobPostingForTailoring, tailoredCopyTitle } from "./jobMatcher";
import {
  loadUiPreferences,
  saveUiPreferences,
  type PreviewZoom,
  type StudioTheme,
} from "./uiPreferences";
import { useWorkspace } from "./useWorkspace";
import { useJobMatchesSession } from "./hooks/useJobMatchesSession";
import { previewMark } from "./hooks/useCoachSessions";
import { useResumeDocumentIo } from "./hooks/useResumeDocumentIo";
import {
  useStudioAiWorkflows,
  type StudioNotice,
} from "./hooks/useStudioAiWorkflows";
import { CareerLibraryView } from "./components/CareerLibraryView";
import { JobMatchesView, type TailorMode } from "./components/JobMatchesView";
import type { ChangeMeta, EditorFocusRequest } from "./components/Editor";
import {
  isOwnerOnScreen,
  isSameOwner,
  type CoachKind,
} from "./components/copilot/coachModel";
import { ResumeLibraryView } from "./components/studio/ResumeLibraryView";
import {
  DeleteDialog,
  ImportReviewDialog,
  LicenseDialog,
} from "./components/studio/StudioDialogs";
import { StudioDocumentToolbar } from "./components/studio/StudioDocumentToolbar";
import { StudioEditPane } from "./components/studio/StudioEditPane";
import {
  StudioPreviewPane,
  type StudioTab,
} from "./components/studio/StudioPreviewPane";
import {
  LoadingScreen,
  NoticeBanner,
  SaveErrorBanner,
  StudioSidebar,
  StudioTopbar,
  WorkspaceHeading,
  type WorkspaceView,
} from "./components/studio/StudioShellChrome";
import "./App.css";

type HistoryEntry = {
  id: string;
  resume: Resume;
  source: "ai" | "edit" | "delete";
  timestamp: number;
};

function App() {
  const {
    workspace,
    update,
    loadError,
    saveError,
    saving,
    dirty,
    flush,
    reload,
  } = useWorkspace();
  const [tab, setTab] = useState<StudioTab>("content");
  const [view, setView] = useState<WorkspaceView>("studio");
  /**
   * The newest is shown. An AI request's notice is kept beside any other, so a
   * result opening in place never takes an unrelated notice with it. Each
   * request's notice also stays when a different request ends.
   */
  const [notices, setNotices] = useState<StudioNotice[]>([]);
  const setNotice = useCallback((next: StudioNotice | null) => {
    setNotices((current) => {
      const others = current.filter((item) => {
        if (!item.owner || !next?.owner) {
          return Boolean(item.owner) !== Boolean(next?.owner);
        }
        return !isSameOwner(item.owner, next.owner);
      });
      return next ? [...others, next] : others;
    });
  }, []);
  const [showAudit, setShowAudit] = useState(false);
  const [undoStack, setUndoStack] = useState<HistoryEntry[]>([]);
  const [redoStack, setRedoStack] = useState<HistoryEntry[]>([]);
  const [deleteId, setDeleteId] = useState<string | null>(null);
  const [showLicense, setShowLicense] = useState(false);
  const initialPrefs = useMemo(() => loadUiPreferences(), []);
  const [theme, setTheme] = useState<StudioTheme>(initialPrefs.theme);
  const [editorWidthPct, setEditorWidthPct] = useState<number>(
    initialPrefs.editorWidthPct,
  );
  const [previewZoom, setPreviewZoom] = useState<PreviewZoom>(
    initialPrefs.previewZoom,
  );
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(
    initialPrefs.sidebarCollapsed,
  );
  const [aiPromoDismissed, setAiPromoDismissed] = useState<boolean>(
    initialPrefs.aiPromoDismissed,
  );
  const [focusRequest, setFocusRequest] = useState<EditorFocusRequest | null>(
    null,
  );
  const jobSession = useJobMatchesSession();
  const importInput = useRef<HTMLInputElement>(null);
  const resumeImportInput = useRef<HTMLInputElement>(null);
  const studioGridRef = useRef<HTMLDivElement>(null);

  const resume = workspace?.resumes.find(
    (item) => item.id === workspace.activeResumeId,
  );
  const resumeSnapshot = useMemo(
    // The save time is not content, so undoing an edit makes a result current again.
    () => (resume ? JSON.stringify({ ...resume, updatedAt: "" }) : ""),
    [resume],
  );
  const report = (error: unknown) =>
    setNotice({ kind: "error", text: errorMessage(error) });

  function applyResumeDirect(next: Resume) {
    update((current) => ({
      ...current,
      resumes: current.resumes.map((item) =>
        item.id === next.id
          ? { ...next, updatedAt: new Date().toISOString() }
          : item,
      ),
    }));
  }

  function recordHistory(
    previous: Resume,
    source: HistoryEntry["source"],
    discrete = false,
  ): string {
    const id = crypto.randomUUID();
    const now = Date.now();
    // An Undo in an earlier notice would now undo this change instead.
    setNotices((current) =>
      current.some((item) => item.canUndo)
        ? current.map((item) => ({ ...item, canUndo: false }))
        : current,
    );
    setUndoStack((stack) => {
      const last = stack[stack.length - 1];
      if (
        !discrete &&
        source === "edit" &&
        last?.source === "edit" &&
        last.resume.id === previous.id &&
        now - last.timestamp < 700
      ) {
        return stack;
      }
      return [
        ...stack.slice(-39),
        { id, resume: structuredClone(previous), source, timestamp: now },
      ];
    });
    setRedoStack([]);
    return id;
  }

  function clearHistory() {
    setUndoStack([]);
    setRedoStack([]);
  }

  const ai = useStudioAiWorkflows({
    resume,
    resumeSnapshot,
    applyResumeDirect,
    recordAiHistory: (previous) => recordHistory(previous, "ai", true),
    setNotice,
    report,
  });

  function addResume(next = createResume()): boolean {
    if (!workspace || workspace.resumes.length >= 50) {
      report(
        new Error(
          "You can keep up to 50 resumes. Export a backup before removing any.",
        ),
      );
      return false;
    }
    update((current) => ({
      ...current,
      activeResumeId: next.id,
      resumes: [...current.resumes, next],
    }));
    setView("studio");
    setTab("content");
    ai.resetAiTransientForResumeSwitch(true);
    clearHistory();
    return true;
  }

  function tailorForJob(
    resumeId: string,
    posting: JobPosting,
    mode: TailorMode,
  ) {
    const target =
      workspace?.resumes.find((item) => item.id === resumeId) ?? resume;
    if (!target) return;
    const tailored: Resume = {
      ...structuredClone(target),
      jobDescription: formatJobPostingForTailoring(posting),
      updatedAt: new Date().toISOString(),
    };
    if (mode === "copy") {
      const copy = {
        ...tailored,
        id: crypto.randomUUID(),
        title: tailoredCopyTitle(target.title, posting),
      };
      if (!addResume(copy)) return;
      openAssistantTab(() => ai.openTailorTask("resume", "heading"));
      setNotice({
        kind: "success",
        text: `Created “${copy.title}” for “${posting.title}”. “${target.title}” is unchanged.`,
      });
      return;
    }
    // History only covers the active resume, so start over when switching to another one.
    if (target.id !== resume?.id) clearHistory();
    recordHistory(target, "edit", true);
    update((current) => ({
      ...current,
      activeResumeId: target.id,
      resumes: current.resumes.map((item) =>
        item.id === target.id ? tailored : item,
      ),
    }));
    ai.resetAiTransientForResumeSwitch(false);
    openAssistantTab(() => ai.openTailorTask("resume", "heading"));
    setNotice({
      kind: "success",
      text: `Loaded “${posting.title}” (${posting.company}) into Tailor & Coach.`,
      canUndo: true,
    });
  }

  function createTrimmedCopy() {
    const suggestions = ai.tailor.cutSuggestions;
    if (!suggestions) return;
    if (suggestions.source !== resumeSnapshot) {
      report(new Error("Your resume changed. Ask again for new suggestions."));
      return;
    }
    const cuts = suggestions.value.cuts.filter(
      (_, index) => suggestions.selection[index],
    );
    if (!cuts.length) {
      report(new Error("Tick at least one highlight to leave out."));
      return;
    }
    const original = suggestions.resume;
    const copy: Resume = {
      ...structuredClone(resumeWithoutCuts(original, cuts)),
      id: crypto.randomUUID(),
      title: trimmedResumeTitle(original.title),
      updatedAt: new Date().toISOString(),
    };
    if (!addResume(copy)) return;
    setNotice({
      kind: "success",
      text: `Created “${copy.title}” without ${cuts.length} highlight${cuts.length === 1 ? "" : "s"}. “${original.title}” is unchanged.`,
    });
  }

  const io = useResumeDocumentIo({
    workspace,
    resume,
    update,
    addResume,
    resetAiForImport: () => ai.resetAiTransientForResumeSwitch(true),
    clearHistory,
    setViewStudio: () => setView("studio"),
    setAiBusy: ai.setImportBusy,
    setNotice,
    report,
  });

  const blocked =
    ai.busy === "generate" ||
    ai.busy === "summaryOptions" ||
    ai.busy === "tailorRole" ||
    ai.busy === "cuts" ||
    ai.busy === "importCleanup" ||
    ai.busy === "analyze" ||
    ai.busy === "refine" ||
    ai.busy === "login";
  const topUndo = undoStack[undoStack.length - 1] ?? null;
  const topRedo = redoStack[redoStack.length - 1] ?? null;

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    saveUiPreferences({
      theme,
      editorWidthPct,
      previewZoom,
      sidebarCollapsed,
      aiPromoDismissed,
    });
  }, [theme, editorWidthPct, previewZoom, sidebarCollapsed, aiPromoDismissed]);

  function changeResume(next: Resume, meta?: ChangeMeta) {
    if (resume && resume.id === next.id) {
      recordHistory(
        resume,
        meta?.deletedLabel ? "delete" : "edit",
        Boolean(meta?.discrete || meta?.deletedLabel),
      );
    }
    applyResumeDirect(next);
    if (meta?.deletedLabel) {
      setNotice({
        kind: "success",
        text: `Removed ${meta.deletedLabel}.`,
        canUndo: true,
      });
    }
  }

  function performUndo({ quiet = false } = {}) {
    if (!resume || !topUndo || blocked) return;
    setUndoStack((stack) => stack.slice(0, -1));
    setRedoStack((stack) => [
      ...stack.slice(-39),
      {
        id: crypto.randomUUID(),
        resume: structuredClone(resume),
        source: topUndo.source,
        timestamp: Date.now(),
      },
    ]);
    applyResumeDirect(topUndo.resume);
    ai.handleUndone(topUndo.id);
    if (quiet) return;
    setNotice({
      kind: "success",
      text:
        topUndo.source === "ai"
          ? "Previous wording restored."
          : "Last change undone.",
    });
  }

  function performRedo() {
    if (!resume || !topRedo || blocked) return;
    setRedoStack((stack) => stack.slice(0, -1));
    setUndoStack((stack) => [
      ...stack.slice(-39),
      {
        id: crypto.randomUUID(),
        resume: structuredClone(resume),
        source: topRedo.source,
        timestamp: Date.now(),
      },
    ]);
    applyResumeDirect(topRedo.resume);
    setNotice({
      kind: "success",
      text: "Change restored.",
    });
  }

  useEffect(() => {
    const onGlobalKeyDown = (event: KeyboardEvent) => {
      const mod = event.metaKey || event.ctrlKey;
      if (!mod) return;
      if (event.key === "\\") {
        event.preventDefault();
        setSidebarCollapsed((current) => !current);
        return;
      }
      if (blocked || view !== "studio") return;
      const active = document.activeElement;
      const isTextControl =
        active instanceof HTMLInputElement ||
        active instanceof HTMLTextAreaElement;
      if (isTextControl) return;

      const key = event.key.toLowerCase();
      if (key === "z" && !event.shiftKey) {
        if (topUndo) {
          event.preventDefault();
          performUndo();
        }
      } else if ((key === "z" && event.shiftKey) || key === "y") {
        if (topRedo) {
          event.preventDefault();
          performRedo();
        }
      }
    };
    window.addEventListener("keydown", onGlobalKeyDown);
    return () => window.removeEventListener("keydown", onGlobalKeyDown);
  });

  /** Opens Tailor & Coach where a route points, wherever the person is now. */
  function openAssistantTab(route: () => void) {
    route();
    setView("studio");
    setTab("copilot");
  }

  function selectResume(id: string) {
    if (id === resume?.id) {
      setView("studio");
      return;
    }
    update((current) => ({ ...current, activeResumeId: id }));
    setView("studio");
    ai.resetAiTransientForResumeSwitch(false);
    clearHistory();
  }

  function removeResume() {
    if (!workspace || !deleteId) return;
    const remaining = workspace.resumes.filter((item) => item.id !== deleteId);
    if (!remaining.length) remaining.push(createResume());
    const removesActive = workspace.activeResumeId === deleteId;
    update({
      ...workspace,
      resumes: remaining,
      activeResumeId: removesActive
        ? remaining[0].id
        : workspace.activeResumeId,
    });
    setDeleteId(null);
    ai.coach.forgetResume(deleteId);
    if (removesActive) {
      ai.resetAiTransientForResumeSwitch(true);
      clearHistory();
    }
  }

  if (!workspace || !resume) {
    return (
      <LoadingScreen loadError={loadError} onReload={() => void reload()} />
    );
  }

  const careerLibraryCount =
    workspace.careerLibrary.experiences.length +
    workspace.careerLibrary.projects.length +
    workspace.careerLibrary.education.length +
    workspace.careerLibrary.certifications.length +
    workspace.careerLibrary.skillGroups.length;
  const dropNotice = (dropped: StudioNotice) =>
    setNotices((current) => current.filter((item) => item !== dropped));
  // While a request or sign-in runs, the bar shows that instead of a failure.
  const barShowsFailures = !ai.isRequestRunning && ai.busy !== "login";
  const doneNotices = notices.filter(({ kind, owner }) => {
    if (!owner) return false;
    const isOnScreen = isOwnerOnScreen(owner, {
      panelOpen: view === "studio" && tab === "copilot",
      view: ai.assistantView,
      sessionId: ai.coach.openSessionId,
      task: ai.tailor.task,
      resumeId: resume.id,
    });
    // An error is kept until it is fixed, even when its request can't be shown.
    return kind === "error"
      ? !ai.requestHasFailed(owner) || (isOnScreen && barShowsFailures)
      : !ai.canOpenRequest(owner) || isOnScreen;
  });
  if (doneNotices.length > 0) {
    setNotices((current) =>
      current.filter((item) => !doneNotices.includes(item)),
    );
  }
  const shownNotice = notices[notices.length - 1];

  const allBusy = blocked || Boolean(io.exporting) || io.importingFile;

  const jumpToEditorSection = (
    section: SectionKey | "basics",
    entryId?: string,
    bulletIndex?: number,
  ) => {
    setTab("content");
    setFocusRequest({ section, entryId, bulletIndex, nonce: Date.now() });
  };

  const coachBullet = (target: AprTarget, kind: CoachKind = "review") =>
    openAssistantTab(() => {
      ai.coach.openTarget(target, kind);
      ai.openAssistant("coach", "heading");
    });

  const openAuditItem = (item: AuditItem) => {
    if (item.targetView === "coach" && item.coachTarget) {
      coachBullet(item.coachTarget);
    } else if (item.targetView === "coach") {
      openAssistantTab(() => {
        ai.coach.openDefault();
        ai.openAssistant("coach", "heading");
      });
    } else if (item.targetView === "tailor") {
      openAssistantTab(() => ai.openTailorTask("resume", "keywords"));
    } else {
      setTab(item.targetTab);
    }
  };

  const handleSplitterPointerDown = (
    event: React.PointerEvent<HTMLDivElement>,
  ) => {
    const grid = studioGridRef.current;
    if (!grid) return;
    event.preventDefault();
    const target = event.currentTarget;
    target.setPointerCapture(event.pointerId);

    const onMove = (moveEvent: PointerEvent) => {
      const rect = grid.getBoundingClientRect();
      if (rect.width <= 0) return;
      const pct = ((moveEvent.clientX - rect.left) / rect.width) * 100;
      setEditorWidthPct(Math.min(58, Math.max(28, pct)));
    };
    const onUp = () => {
      target.removeEventListener("pointermove", onMove);
      target.removeEventListener("pointerup", onUp);
      target.removeEventListener("pointercancel", onUp);
    };
    target.addEventListener("pointermove", onMove);
    target.addEventListener("pointerup", onUp);
    target.addEventListener("pointercancel", onUp);
  };

  const duplicateResume = (item: Resume) =>
    addResume({
      ...structuredClone(item),
      id: crypto.randomUUID(),
      title: `${item.title.slice(0, 110)} (copy)`,
      updatedAt: new Date().toISOString(),
    });

  const toggleTheme = () =>
    setTheme((current) => (current === "dark" ? "light" : "dark"));

  return (
    <div
      className={`app-shell ${view === "studio" || view === "jobMatches" ? "app-shell--studio" : ""} ${sidebarCollapsed ? "app-shell--sidebar-collapsed" : ""}`}
    >
      <StudioSidebar
        workspace={workspace}
        resume={resume}
        view={view}
        careerLibraryCount={careerLibraryCount}
        allBusy={allBusy}
        collapsed={sidebarCollapsed}
        aiPromoDismissed={aiPromoDismissed}
        onSetView={setView}
        onAddResume={() => addResume()}
        onSelectResume={selectResume}
        onOpenCopilotTab={() => {
          setTab("copilot");
          setView("studio");
        }}
        onToggleCollapsed={() => setSidebarCollapsed((current) => !current)}
        onDismissAiPromo={() => setAiPromoDismissed(true)}
      />
      <main className="main-content">
        {view !== "studio" && view !== "jobMatches" && (
          <StudioTopbar
            view={view}
            theme={theme}
            candidateInitial={
              resume.basics.name.slice(0, 1).toUpperCase() || "H"
            }
            onToggleTheme={toggleTheme}
          />
        )}
        {shownNotice && (
          <NoticeBanner
            notice={shownNotice}
            canUndo={Boolean(topUndo)}
            onUndo={() => performUndo()}
            onReview={
              shownNotice.owner && ai.canOpenRequest(shownNotice.owner)
                ? () => {
                    const { owner } = shownNotice;
                    if (owner)
                      openAssistantTab(() => ai.openRequestOwner(owner));
                  }
                : undefined
            }
            onDismiss={() => dropNotice(shownNotice)}
          />
        )}
        {saveError && (
          <SaveErrorBanner
            saveError={saveError}
            onRetrySave={() => void flush().catch(report)}
            onExportBackup={() => void io.exportBackup()}
          />
        )}
        {view !== "studio" && view !== "jobMatches" && (
          <WorkspaceHeading view={view} />
        )}
        {view === "jobMatches" ? (
          <JobMatchesView
            session={jobSession}
            resumes={workspace.resumes}
            activeResume={resume}
            theme={theme}
            onToggleTheme={toggleTheme}
            onTailorForJob={tailorForJob}
            onNotice={setNotice}
            onError={report}
          />
        ) : view === "careerLibrary" ? (
          <CareerLibraryView
            library={workspace.careerLibrary}
            activeResume={resume}
            resumeCount={workspace.resumes.length}
            onUpdateLibrary={(careerLibrary) =>
              update((current) => ({ ...current, careerLibrary }))
            }
            onSyncFromActiveResume={() => {
              try {
                update((current) =>
                  syncResumeToCareerLibrary(current, resume.id),
                );
                setNotice({
                  kind: "success",
                  text: "Saved roles, projects, education, certifications, and skill groups to your Career Library.",
                });
              } catch (error) {
                report(error);
              }
            }}
            onCreateTailoredResume={(variant) => {
              addResume(variant);
              setNotice({
                kind: "success",
                text: `Created tailored resume “${variant.title}” from your Career Library.`,
              });
            }}
          />
        ) : view === "resumes" ? (
          <ResumeLibraryView
            resumes={workspace.resumes}
            allBusy={allBusy}
            onSelectResume={selectResume}
            onAddResume={() => addResume()}
            onDuplicateResume={duplicateResume}
            onRequestDeleteResume={setDeleteId}
            onTriggerResumeImport={() => resumeImportInput.current?.click()}
            onTriggerBackupImport={() => importInput.current?.click()}
            onExportBackup={() => void io.exportBackup()}
          />
        ) : (
          <section className="studio-frame" aria-label="Resume studio">
            <StudioDocumentToolbar
              resume={resume}
              theme={theme}
              blocked={blocked}
              allBusy={allBusy}
              saving={saving}
              dirty={dirty}
              saveError={saveError}
              exporting={io.exporting}
              topUndoSource={topUndo?.source ?? null}
              hasRedo={Boolean(topRedo)}
              onToggleTheme={toggleTheme}
              onChangeResume={changeResume}
              onUndo={() => performUndo()}
              onRedo={performRedo}
              onDuplicateResume={() => duplicateResume(resume)}
              onTriggerResumeImport={() => resumeImportInput.current?.click()}
              onSaveToCareerLibrary={() => {
                try {
                  update((current) =>
                    syncResumeToCareerLibrary(current, resume.id),
                  );
                  setNotice({
                    kind: "success",
                    text: "Synced current resume items to your Career Library.",
                  });
                } catch (error) {
                  report(error);
                }
              }}
              onCopyLinkedIn={() => {
                const out = formatLinkedInResumeHighlights(resume);
                if (!out.text) {
                  setNotice({
                    kind: "error",
                    text: "Add a summary or at least one highlight before copying for LinkedIn.",
                  });
                  return;
                }
                void navigator.clipboard
                  .writeText(out.text)
                  .then(() => {
                    const overNote = out.overLimitEntries.length
                      ? ` Over LinkedIn limit: ${out.overLimitEntries.join(", ")}.`
                      : "";
                    setNotice({
                      kind: "success",
                      text: `Copied LinkedIn-ready highlights (${out.roleCount} role${out.roleCount === 1 ? "" : "s"}${out.projectCount ? `, ${out.projectCount} project${out.projectCount === 1 ? "" : "s"}` : ""}).${overNote}`,
                    });
                  })
                  .catch(() => {
                    report(
                      new Error(
                        "Unable to access the clipboard. Copy highlights directly from each role.",
                      ),
                    );
                  });
              }}
              onExportBackup={() => void io.exportBackup()}
              onTriggerBackupImport={() => importInput.current?.click()}
              onRequestDeleteResume={() => setDeleteId(resume.id)}
              onExportDocx={() => void io.exportDocx()}
              onExportPdf={() => void io.exportPdf()}
            />
            <div
              className="studio"
              ref={studioGridRef}
              style={
                {
                  "--editor-pane-width": `${editorWidthPct}%`,
                } as React.CSSProperties
              }
            >
              <StudioEditPane
                resume={resume}
                careerLibrary={workspace.careerLibrary}
                tab={tab}
                focusRequest={focusRequest}
                ai={ai}
                latestHistoryId={topUndo?.id ?? null}
                onUndoApplied={() => performUndo({ quiet: true })}
                onFocusHandled={(nonce) =>
                  setFocusRequest((current) =>
                    current?.nonce === nonce ? null : current,
                  )
                }
                onCoachBullet={coachBullet}
                onEditHighlight={(highlight) =>
                  jumpToEditorSection(
                    highlight.section,
                    highlight.entryId,
                    highlight.bulletIndex,
                  )
                }
                onSetTab={setTab}
                onChangeResume={changeResume}
                onAddResume={addResume}
                onCreateTrimmedCopy={createTrimmedCopy}
                onTriggerResumeImport={() => resumeImportInput.current?.click()}
                onUpdateWorkspace={update}
                onSetNotice={setNotice}
                onReport={report}
                onShowLicense={() => setShowLicense(true)}
              />
              <div
                className="pane-resizer"
                role="separator"
                aria-label="Resize editor and preview panes"
                aria-orientation="vertical"
                aria-valuemin={28}
                aria-valuemax={58}
                aria-valuenow={Math.round(editorWidthPct)}
                tabIndex={0}
                onPointerDown={handleSplitterPointerDown}
                onKeyDown={(event) => {
                  if (event.key === "ArrowLeft") {
                    event.preventDefault();
                    setEditorWidthPct((w) => Math.max(28, w - 3));
                  } else if (event.key === "ArrowRight") {
                    event.preventDefault();
                    setEditorWidthPct((w) => Math.min(58, w + 3));
                  }
                }}
              />
              <StudioPreviewPane
                resume={resume}
                resumes={workspace.resumes}
                careerLibrary={workspace.careerLibrary}
                previewZoom={previewZoom}
                showAudit={showAudit}
                onSetPreviewZoom={setPreviewZoom}
                onSetShowAudit={setShowAudit}
                onSetTab={setTab}
                mark={
                  tab === "copilot" && ai.assistantView === "coach"
                    ? previewMark(ai.coach.view, ai.activeOwner)
                    : null
                }
                onOpenAuditItem={openAuditItem}
                onSelectSection={jumpToEditorSection}
                onCoachBullet={coachBullet}
              />
            </div>
          </section>
        )}
        {view !== "studio" && (
          <footer className="page-footer">
            <span>Thoughtfully crafted. Authentically you.</span>
            <button
              className="text-button"
              onClick={() => setShowLicense(true)}
            >
              Font licenses
            </button>
            <span>HIRING IS HUMAN. YOUR RESUME SHOULD BE, TOO.</span>
          </footer>
        )}
      </main>
      <input
        className="visually-hidden"
        ref={importInput}
        type="file"
        accept=".json,application/json"
        aria-label="Import ResumeSmith backup"
        onChange={(event) => void io.importBackup(event)}
        tabIndex={-1}
      />
      <input
        className="visually-hidden"
        ref={resumeImportInput}
        type="file"
        accept=".pdf,.docx,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document"
        aria-label="Import PDF or DOCX resume"
        onChange={(event) => void io.importResumeDocument(event)}
        tabIndex={-1}
      />
      {io.importDraft && (
        <ImportReviewDialog
          draft={io.importDraft}
          providerLabel={PROVIDER_LABELS[ai.aiSettings.primaryProvider]}
          providerReady={
            desktop &&
            (ai.aiSettings.primaryProvider === "copilot"
              ? Boolean(ai.copilot?.available)
              : (ai.providerStates.find(
                  (item) => item.provider === ai.aiSettings.primaryProvider,
                )?.configured ?? ai.aiSettings.primaryProvider === "ollama"))
          }
          cleaningUp={ai.busy === "importCleanup"}
          onCleanUpWithAi={(importConsent) =>
            void io.cleanUpImportWithAi(importConsent)
          }
          onCancelAiCleanup={() => void io.cancelImportCleanup()}
          onCancel={() => io.setImportDraft(null)}
          onConfirm={io.confirmImportedResume}
        />
      )}
      {deleteId && (
        <DeleteDialog
          title={
            workspace.resumes.find((item) => item.id === deleteId)?.title ??
            "this resume"
          }
          onCancel={() => setDeleteId(null)}
          onDelete={removeResume}
        />
      )}
      {showLicense && <LicenseDialog onClose={() => setShowLicense(false)} />}
    </div>
  );
}

export default App;
