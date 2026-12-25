import { FileText, LayoutTemplate, LockKeyhole, Sparkles } from "lucide-react";
import {
  exampleResume,
  PROVIDER_LABELS,
  pullExperienceFromLibrary,
  pullProjectFromLibrary,
  saveExperienceToLibrary,
  saveProjectToLibrary,
  type AprTarget,
  type CareerLibrary,
  type Resume,
  type Workspace,
} from "../../model";
import type { StudioAi, StudioNotice } from "../../hooks/useStudioAiWorkflows";
import type { CoachKind, Highlight } from "../copilot/coachModel";
import { CopilotPanel } from "../CopilotPanel";
import { Editor, type ChangeMeta, type EditorFocusRequest } from "../Editor";
import { StylePanel } from "../StylePanel";
import type { StudioTab } from "./StudioPreviewPane";

export function StudioEditPane({
  resume,
  careerLibrary,
  tab,
  focusRequest,
  ai,
  latestHistoryId,
  onUndoApplied,
  onFocusHandled,
  onCoachBullet,
  onEditHighlight,
  onSetTab,
  onChangeResume,
  onAddResume,
  onCreateTrimmedCopy,
  onTriggerResumeImport,
  onUpdateWorkspace,
  onSetNotice,
  onReport,
  onShowLicense,
}: {
  resume: Resume;
  careerLibrary: CareerLibrary;
  tab: StudioTab;
  focusRequest: EditorFocusRequest | null;
  ai: StudioAi;
  latestHistoryId: string | null;
  onUndoApplied: () => void;
  onFocusHandled: (nonce: number) => void;
  onCoachBullet: (target: AprTarget, kind?: CoachKind) => void;
  onEditHighlight: (highlight: Highlight) => void;
  onSetTab: (tab: StudioTab) => void;
  onChangeResume: (next: Resume, meta?: ChangeMeta) => void;
  onAddResume: (next?: Resume) => void;
  onCreateTrimmedCopy: () => void;
  onTriggerResumeImport: () => void;
  onUpdateWorkspace: (
    next: Workspace | ((current: Workspace) => Workspace),
  ) => void;
  onSetNotice: (notice: StudioNotice | null) => void;
  onReport: (error: unknown) => void;
  onShowLicense: () => void;
}) {
  const aiCancellableBusy =
    ai.busy === "generate" ||
    ai.busy === "summaryOptions" ||
    ai.busy === "skillGroups" ||
    ai.busy === "tailorRole" ||
    ai.busy === "cuts" ||
    ai.busy === "analyze" ||
    ai.busy === "refine" ||
    ai.busy === "importCleanup" ||
    ai.busy === "login";

  const activeProviderReady =
    ai.aiSettings.primaryProvider === "copilot"
      ? Boolean(ai.copilot?.available)
      : (ai.providerStates.find(
          (item) => item.provider === ai.aiSettings.primaryProvider,
        )?.configured ?? ai.aiSettings.primaryProvider === "ollama");

  const busyText =
    ai.busy === "login"
      ? "Waiting for GitHub sign-in…"
      : `Working with ${PROVIDER_LABELS[ai.aiSettings.primaryProvider]}…`;

  // Both lines are always laid out, so a request never changes the height.
  const shownOnlyIf = (shown: boolean): React.CSSProperties => ({
    visibility: shown ? "visible" : "hidden",
  });
  const footer = (
    <div className="editor-footer">
      <div style={shownOnlyIf(aiCancellableBusy)}>
        <span role="status">{aiCancellableBusy && busyText}</span>
        {!aiCancellableBusy && <span aria-hidden="true">{busyText}</span>}
        <button
          type="button"
          className="text-button"
          onClick={() => void ai.cancelActiveRequest()}
        >
          Cancel request
        </button>
      </div>
      <div style={shownOnlyIf(!aiCancellableBusy)}>
        <LockKeyhole size={12} />
        <span>No account needed to create, save, or export.</span>
        <button
          type="button"
          className="text-button footer-license-btn"
          onClick={onShowLicense}
        >
          Font licenses
        </button>
      </div>
    </div>
  );

  return (
    <div className="edit-pane">
      <div className="editor-tabs" role="tablist" aria-label="Resume tools">
        {(
          [
            { id: "content", label: "Content", Icon: FileText },
            { id: "copilot", label: "Tailor & Coach", Icon: Sparkles },
            { id: "style", label: "Design", Icon: LayoutTemplate },
          ] as const
        ).map(({ id, label, Icon }) => (
          <button
            key={id}
            id={`tab-${id}`}
            role="tab"
            aria-controls={`panel-${id}`}
            aria-selected={tab === id}
            tabIndex={tab === id ? 0 : -1}
            onClick={() => onSetTab(id)}
            onKeyDown={(event) => {
              const tabs: StudioTab[] = ["content", "copilot", "style"];
              const direction =
                event.key === "ArrowRight"
                  ? 1
                  : event.key === "ArrowLeft"
                    ? -1
                    : 0;
              if (direction) {
                event.preventDefault();
                const next =
                  tabs[
                    (tabs.indexOf(tab) + direction + tabs.length) % tabs.length
                  ];
                onSetTab(next);
                document.getElementById(`tab-${next}`)?.focus();
              }
            }}
          >
            <Icon size={15} />
            {label}
          </button>
        ))}
      </div>
      {tab === "copilot" ? (
        <div
          className="assistant-panel"
          role="tabpanel"
          id="panel-copilot"
          aria-labelledby="tab-copilot"
        >
          <CopilotPanel
            resume={resume}
            ai={ai}
            providerReady={activeProviderReady}
            latestHistoryId={latestHistoryId}
            settingsFooter={footer}
            onChange={onChangeResume}
            onCreateTrimmedCopy={onCreateTrimmedCopy}
            onUndoApplied={onUndoApplied}
            onEditHighlight={onEditHighlight}
            onOpenContent={() => onSetTab("content")}
          />
        </div>
      ) : (
        <>
          <div className="editor-scroll">
            {tab === "content" && (
              <div
                role="tabpanel"
                id="panel-content"
                aria-labelledby="tab-content"
              >
                <Editor
                  resume={resume}
                  onChange={onChangeResume}
                  onAi={() => {
                    ai.openTailorTask("summary", "heading");
                    onSetTab("copilot");
                  }}
                  onExample={() => onAddResume(exampleResume())}
                  onImportResume={onTriggerResumeImport}
                  onCoachBullet={onCoachBullet}
                  careerLibrary={careerLibrary}
                  focusRequest={focusRequest}
                  onFocusHandled={onFocusHandled}
                  skillGrouping={{
                    providerLabel:
                      PROVIDER_LABELS[ai.aiSettings.primaryProvider],
                    providerReady: activeProviderReady,
                    busy: ai.busy === "skillGroups",
                    consent: ai.skillGroupsConsent,
                    onConsent: ai.setSkillGroupsConsent,
                    onGenerate: () => void ai.generateSkillGroupsForResume(),
                    proposal: ai.skillGroupsSuggestion?.value ?? null,
                    stale:
                      ai.skillGroupsSuggestion !== null &&
                      !ai.skillGroupsSourceIsCurrent(ai.skillGroupsSuggestion),
                    onApply: ai.applySkillGroupsSuggestion,
                    onDiscard: () => ai.setSkillGroupsSuggestion(null),
                  }}
                  onSaveExperienceToLibrary={(experienceId) => {
                    try {
                      onUpdateWorkspace((current) =>
                        saveExperienceToLibrary(
                          current,
                          resume.id,
                          experienceId,
                        ),
                      );
                      onSetNotice({
                        kind: "success",
                        text: "Saved role to your Career Library.",
                      });
                    } catch (error) {
                      onReport(error);
                    }
                  }}
                  onPullExperienceFromLibrary={(experienceId) => {
                    onChangeResume(
                      pullExperienceFromLibrary(
                        resume,
                        experienceId,
                        careerLibrary,
                      ),
                    );
                    onSetNotice({
                      kind: "success",
                      text: "Updated role from your Career Library.",
                    });
                  }}
                  onSaveProjectToLibrary={(projectId) => {
                    try {
                      onUpdateWorkspace((current) =>
                        saveProjectToLibrary(current, resume.id, projectId),
                      );
                      onSetNotice({
                        kind: "success",
                        text: "Saved project to your Career Library.",
                      });
                    } catch (error) {
                      onReport(error);
                    }
                  }}
                  onPullProjectFromLibrary={(projectId) => {
                    onChangeResume(
                      pullProjectFromLibrary(resume, projectId, careerLibrary),
                    );
                    onSetNotice({
                      kind: "success",
                      text: "Updated project from your Career Library.",
                    });
                  }}
                />
              </div>
            )}
            {tab === "style" && (
              <div role="tabpanel" id="panel-style" aria-labelledby="tab-style">
                <StylePanel resume={resume} onChange={onChangeResume} />
              </div>
            )}
          </div>
          {footer}
        </>
      )}
    </div>
  );
}
