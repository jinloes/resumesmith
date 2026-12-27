/**
 * Loads the app over a mocked native side and resets both before each test. The
 * `src/App.*` tests share it: they are separate files because Vitest runs files
 * in parallel but the tests inside one file in order.
 */
// First, so the mocks are in place when the app loads.
import "./mockPlatform";
import { afterEach, beforeEach, expect, vi } from "vitest";
import { fireEvent, screen, waitFor } from "@testing-library/react";
import {
  defaultAiSettings,
  emptyCareerLibrary,
  exampleResume,
  WORKSPACE_VERSION,
  type Workspace,
} from "../model";
import { pressClock } from "../components/copilot/coachModel";
import * as platform from "../platform";
import App from "../App";

export { App, platform };

/** The workspace the app loads. Change it before rendering. */
export let workspace: Workspace;
const realPressClock = pressClock.now;

afterEach(() => {
  pressClock.now = realPressClock;
});

beforeEach(() => {
  // Every reading is a second later, so no press lands inside the guard.
  let reading = 0;
  pressClock.now = () => (reading += 1_000);
  vi.clearAllMocks();
  window.localStorage.clear();
  const resume = exampleResume();
  workspace = {
    version: WORKSPACE_VERSION,
    activeResumeId: resume.id,
    resumes: [resume],
    careerLibrary: emptyCareerLibrary(),
  };
  vi.mocked(platform.loadWorkspace).mockResolvedValue(workspace);
  vi.mocked(platform.saveWorkspace).mockResolvedValue(undefined);
  vi.mocked(platform.loadJobShortlist).mockResolvedValue(null);
  vi.mocked(platform.saveJobShortlist).mockResolvedValue(undefined);
  vi.mocked(platform.listProviderModels).mockResolvedValue([
    "claude-sonnet-5.5",
    "gpt-6.1-terra",
    "gpt-6.2-sol",
    "gpt-6-luna",
    "claude-haiku-5.5",
  ]);
  const copilot = {
    available: true,
    version: "test-cli",
    detail: "CLI installed; sign-in not verified.",
  };
  vi.mocked(platform.copilotStatus).mockResolvedValue(copilot);
  vi.mocked(platform.aiProviderStatus).mockResolvedValue({
    settings: defaultAiSettings(),
    copilot,
    providers: [
      {
        provider: "copilot",
        configured: true,
        hasStoredKey: false,
        hasEnvKey: false,
      },
      {
        provider: "openai",
        configured: false,
        hasStoredKey: false,
        hasEnvKey: false,
      },
      {
        provider: "anthropic",
        configured: false,
        hasStoredKey: false,
        hasEnvKey: false,
      },
      {
        provider: "gemini",
        configured: false,
        hasStoredKey: false,
        hasEnvKey: false,
      },
      {
        provider: "ollama",
        configured: true,
        hasStoredKey: false,
        hasEnvKey: false,
      },
    ],
  });
  vi.mocked(platform.saveAiSettings).mockImplementation(async (next) => next);
  vi.mocked(platform.setProviderApiKey).mockResolvedValue(undefined);
  vi.mocked(platform.clearProviderApiKey).mockResolvedValue(undefined);
});

export const openTab = async (name: string) =>
  fireEvent.click(await screen.findByRole("tab", { name }));
export const press = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole("button", { name }));
export const actionBar = () =>
  document.querySelector<HTMLElement>(".coach-bar") as HTMLElement;
/** What the action bar says, without the hidden copies that hold its height. */
export const barText = () =>
  actionBar().querySelector(".coach-bar-message p:not([aria-hidden])")
    ?.textContent ?? "";
export const mainAction = () =>
  actionBar().querySelector<HTMLButtonElement>(".coach-bar-main button");
export const stage = (name: string | RegExp) =>
  screen.findByRole("heading", { level: 3, name });
export const openCoach = async () => {
  await openTab("Tailor & Coach");
  await screen.findByRole("button", { name: /^Review with/ });
};
export const openTailor = async (task?: string) => {
  await openTab("Tailor & Coach");
  fireEvent.click(
    screen.getByRole("button", { name: /^Tailor( result waiting)?$/ }),
  );
  if (task)
    fireEvent.click(screen.getByRole("radio", { name: new RegExp(task) }));
  await waitFor(() => expect(barText()).not.toContain("Checking"));
};
