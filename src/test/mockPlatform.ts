/** Stands in for the native side. Import it before anything that loads the app. */
import { vi } from "vitest";

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    onCloseRequested: vi.fn().mockResolvedValue(() => undefined),
    destroy: vi.fn().mockResolvedValue(undefined),
  }),
}));

vi.mock("../platform", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../platform")>();
  return {
    ...actual,
    desktop: true,
    loadWorkspace: vi.fn(),
    saveWorkspace: vi.fn().mockResolvedValue(undefined),
    aiProviderStatus: vi.fn(),
    saveAiSettings: vi.fn(),
    setProviderApiKey: vi.fn(),
    clearProviderApiKey: vi.fn(),
    listProviderModels: vi.fn(),
    copilotStatus: vi.fn().mockResolvedValue({
      available: true,
      version: "test-cli",
      detail: "CLI installed; sign-in not verified.",
    }),
    analyzeAccomplishment: vi.fn(),
    refineAccomplishment: vi.fn(),
    generateResume: vi.fn(),
    generateSummaryOptions: vi.fn(),
    generateSkillGroups: vi.fn(),
    tailorExperienceRole: vi.fn(),
    suggestBulletCuts: vi.fn(),
    structureImportedResume: vi.fn(),
    loginToCopilot: vi.fn(),
    cancelAiRequest: vi.fn().mockResolvedValue(undefined),
    searchPublicJobs: vi.fn(),
    analyzeJobMatches: vi.fn(),
    inferJobSearchProfile: vi.fn(),
    jobAggregatorStatus: vi.fn().mockResolvedValue([
      {
        provider: "adzuna",
        configured: false,
        hasStoredKey: false,
        hasEnvKey: false,
      },
      {
        provider: "jsearch",
        configured: false,
        hasStoredKey: false,
        hasEnvKey: false,
      },
    ]),
    setJobAggregatorCredentials: vi.fn().mockResolvedValue(undefined),
    clearJobAggregatorCredentials: vi.fn().mockResolvedValue(undefined),
    openExternalUrl: vi.fn().mockResolvedValue(undefined),
    exportDocument: vi.fn().mockResolvedValue(true),
    loadJobShortlist: vi.fn(),
    saveJobShortlist: vi.fn(),
  };
});
