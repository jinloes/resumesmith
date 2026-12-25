import { useLayoutEffect, useRef } from "react";
import { jobKeywords, type Resume } from "../model";
import { desktop } from "../platform";
import type { StudioAi } from "../hooks/useStudioAiWorkflows";
import { CoachPanel } from "./copilot/CoachPanel";
import type {
  AssistantView,
  Highlight,
  ProviderSetup,
} from "./copilot/coachModel";
import type { AiBusyKind } from "./copilot/ProposalPrimitives";
import { ProviderConnectionCard } from "./copilot/ProviderConnectionCard";
import { TailorPanel } from "./copilot/TailorPanel";

export type { AiBusyKind };

const VIEWS: { id: AssistantView; label: string }[] = [
  { id: "coach", label: "Coach" },
  { id: "tailor", label: "Tailor" },
  { id: "settings", label: "AI settings" },
];

export function CopilotPanel({
  resume,
  ai,
  providerReady,
  latestHistoryId,
  settingsFooter,
  onChange,
  onCreateTrimmedCopy,
  onUndoApplied,
  onEditHighlight,
  onOpenContent,
}: {
  resume: Resume;
  ai: StudioAi;
  providerReady: boolean;
  /** The newest undo step, which decides whether an applied change offers Undo. */
  latestHistoryId: string | null;
  /** Shown under AI settings, which has no action bar. */
  settingsFooter: React.ReactNode;
  onChange: (resume: Resume) => void;
  onCreateTrimmedCopy: () => void;
  onUndoApplied: () => void;
  onEditHighlight: (highlight: Highlight) => void;
  onOpenContent: () => void;
}) {
  const panelRef = useRef<HTMLDivElement>(null);
  const settingsRef = useRef<HTMLButtonElement>(null);
  const { assistantView, assistantFocus, clearAssistantFocus, busy } = ai;

  useLayoutEffect(() => {
    if (assistantView !== "settings" || !assistantFocus) return;
    settingsRef.current?.focus();
    clearAssistantFocus();
  }, [assistantView, assistantFocus, clearAssistantFocus]);

  const all = jobKeywords(resume);
  const active = all.filter((item) => !item.skipped);
  const keywords = {
    active,
    matched: active.filter((item) => item.matched),
    missing: active.filter((item) => !item.matched),
    skipped: all.filter((item) => item.skipped),
  };

  const setup: ProviderSetup = !desktop
    ? "preview"
    : busy === "status"
      ? "checking"
      : busy === "settings"
        ? "saving"
        : providerReady
          ? "ready"
          : "notReady";
  const waiting: Record<AssistantView, boolean> = {
    coach: ai.coach.hasWaitingResult,
    tailor: ai.tailor.hasWaitingResult,
    settings: false,
  };

  return (
    <div className="coach-root" ref={panelRef}>
      <h2 className="visually-hidden">Tailor &amp; coach</h2>
      <nav className="coach-nav" aria-label="Tailor and coach sections">
        {VIEWS.map(({ id, label }) => (
          <button
            key={id}
            ref={id === "settings" ? settingsRef : undefined}
            type="button"
            aria-current={assistantView === id ? "page" : undefined}
            onClick={() => ai.openAssistant(id)}
          >
            {label}
            {waiting[id] && (
              <>
                <span className="subview-dot" aria-hidden="true" />{" "}
                <span className="visually-hidden">result waiting</span>
              </>
            )}
          </button>
        ))}
      </nav>

      {assistantView === "coach" && (
        <CoachPanel
          resume={resume}
          ai={ai}
          setup={setup}
          panelRef={panelRef}
          missingKeywords={keywords.missing}
          latestHistoryId={latestHistoryId}
          onUndoApplied={onUndoApplied}
          onEditHighlight={onEditHighlight}
          onOpenContent={onOpenContent}
        />
      )}
      {assistantView === "tailor" && (
        <TailorPanel
          resume={resume}
          ai={ai}
          setup={setup}
          panelRef={panelRef}
          keywords={keywords}
          latestHistoryId={latestHistoryId}
          onChangeResume={onChange}
          onCreateTrimmedCopy={onCreateTrimmedCopy}
          onUndoApplied={onUndoApplied}
        />
      )}
      {assistantView === "settings" && (
        <>
          <div className="coach-body">
            <fieldset
              className="assistant-fieldset"
              disabled={ai.activeOwner !== null || busy === "skillGroups"}
            >
              <ProviderConnectionCard
                status={ai.copilot}
                aiSettings={ai.aiSettings}
                providerStates={ai.providerStates}
                availableModelsByProvider={ai.availableModelsByProvider}
                modelsLoading={ai.modelsLoading}
                modelsError={ai.modelsError}
                providerReady={providerReady}
                busy={busy}
                defaultExpanded
                onRefresh={() => void ai.refreshCopilot()}
                onRefreshModels={(provider, ollamaBaseUrl) =>
                  void ai.refreshProviderModels(provider, ollamaBaseUrl)
                }
                onLogin={() => void ai.login()}
                onSaveAiSettings={(next) => void ai.handleSaveAiSettings(next)}
                onSaveApiKey={(provider, apiKey) =>
                  void ai.handleSaveApiKey(provider, apiKey)
                }
                onClearApiKey={(provider) =>
                  void ai.handleClearApiKey(provider)
                }
              />
            </fieldset>
            <div className="setup-note">
              <strong>Provider options</strong>
              <p>
                Use GitHub Copilot CLI (
                <code>npm install -g @github/copilot</code>), save an OpenAI,
                Anthropic, or Gemini API key in your OS credential store, or run
                local models offline via Ollama at <code>127.0.0.1:11434</code>.
              </p>
            </div>
          </div>
          {settingsFooter}
        </>
      )}
    </div>
  );
}
