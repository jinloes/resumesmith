import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from "vitest";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import {
  defaultAiSettings,
  emptyCareerLibrary,
  exampleResume,
  estimatePageCount,
  WORKSPACE_VERSION,
  type CutProposal,
  type JobPosting,
  type Resume,
  type Workspace,
} from "./model";
import { auditResume } from "./audit";
import { pressClock } from "./components/copilot/coachModel";
import * as platform from "./platform";
import App from "./App";

vi.mock("@tauri-apps/api/window", () => ({
  getCurrentWindow: () => ({
    onCloseRequested: vi.fn().mockResolvedValue(() => undefined),
    destroy: vi.fn().mockResolvedValue(undefined),
  }),
}));

vi.mock("./platform", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./platform")>();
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

let workspace: Workspace;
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

const openTab = async (name: string) =>
  fireEvent.click(await screen.findByRole("tab", { name }));
const press = (name: string | RegExp) =>
  fireEvent.click(screen.getByRole("button", { name }));
const actionBar = () =>
  document.querySelector<HTMLElement>(".coach-bar") as HTMLElement;
/** What the action bar says, without the hidden copies that hold its height. */
const barText = () =>
  actionBar().querySelector(".coach-bar-message p:not([aria-hidden])")
    ?.textContent ?? "";
const mainAction = () =>
  actionBar().querySelector<HTMLButtonElement>(".coach-bar-main button");
const stage = (name: string | RegExp) =>
  screen.findByRole("heading", { level: 3, name });
const openCoach = async () => {
  await openTab("Tailor & Coach");
  await screen.findByRole("button", { name: /^Review with/ });
};
const openTailor = async (task?: string) => {
  await openTab("Tailor & Coach");
  fireEvent.click(
    screen.getByRole("button", { name: /^Tailor( result waiting)?$/ }),
  );
  if (task)
    fireEvent.click(screen.getByRole("radio", { name: new RegExp(task) }));
  await waitFor(() => expect(barText()).not.toContain("Checking"));
};

describe("resume studio", () => {
  it("does not overwrite a failed load", async () => {
    vi.mocked(platform.loadWorkspace).mockRejectedValue(
      new Error("Corrupt workspace"),
    );
    render(<App />);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Corrupt workspace",
    );
    expect(platform.saveWorkspace).not.toHaveBeenCalled();
  });

  it("persists edits and surfaces failed saves with recovery actions", async () => {
    vi.mocked(platform.saveWorkspace).mockRejectedValue(new Error("Disk full"));
    render(<App />);
    fireEvent.change(await screen.findByLabelText("Full name"), {
      target: { value: "Taylor Example" },
    });
    expect(
      await screen.findByText("Your latest changes are not saved."),
    ).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent("Disk full");
    expect(
      screen.getByRole("button", { name: "Export recovery backup" }),
    ).toBeVisible();
    vi.mocked(platform.saveWorkspace).mockResolvedValue(undefined);
    fireEvent.click(screen.getByRole("button", { name: "Retry save" }));
    await waitFor(() =>
      expect(
        screen.queryByText("Your latest changes are not saved."),
      ).not.toBeInTheDocument(),
    );
  });

  it("finishes the newest save after an older write is delayed", async () => {
    let finishFirstSave: (() => void) | undefined;
    vi.mocked(platform.saveWorkspace)
      .mockImplementationOnce(
        () =>
          new Promise<void>((resolve) => {
            finishFirstSave = resolve;
          }),
      )
      .mockResolvedValue(undefined);
    render(<App />);
    fireEvent.change(await screen.findByLabelText("Full name"), {
      target: { value: "First revision" },
    });
    await waitFor(() =>
      expect(platform.saveWorkspace).toHaveBeenCalledTimes(1),
    );
    fireEvent.change(screen.getByLabelText("Full name"), {
      target: { value: "Latest revision" },
    });
    expect(
      screen.queryByText("Autosaved on this device"),
    ).not.toBeInTheDocument();
    finishFirstSave?.();
    await waitFor(() =>
      expect(platform.saveWorkspace).toHaveBeenCalledTimes(2),
    );
    expect(
      vi.mocked(platform.saveWorkspace).mock.calls[1][0].resumes[0].basics.name,
    ).toBe("Latest revision");
    expect(await screen.findByText("Autosaved on this device")).toBeVisible();
  });

  it("supports coaching from Content, selective proposal items, keyword triage, quality checks, and career library", async () => {
    const original = workspace.resumes[0];
    const proposal = {
      summary: "Selective summary rewrite.",
      experience: original.experience.map((entry, idx) => ({
        id: entry.id,
        bullets: entry.bullets.map((_, bIdx) => `Proposed ${idx}.${bIdx}`),
      })),
      notes: [],
    };
    vi.mocked(platform.generateResume).mockResolvedValue(proposal);

    render(<App />);
    // Open Coach directly from a highlight in Content
    fireEvent.click(
      await screen.findByRole("button", { name: "Coach this highlight, 1.1" }),
    );
    expect(await stage(/what would make this stronger/)).toHaveFocus();
    expect(screen.getByRole("tab", { name: "Tailor & Coach" })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    // Interactive JD keyword triage
    press("Tailor");
    fireEvent.change(screen.getByLabelText("Job description"), {
      target: { value: "Experience with FastAPI, Kubernetes, and Figma." },
    });
    fireEvent.click(screen.getByLabelText("Skip kubernetes"));
    expect(screen.getByLabelText("Restore kubernetes")).toBeVisible();
    fireEvent.click(screen.getByLabelText("Add skill fastapi"));
    expect(screen.getByTestId("resume-preview")).toHaveTextContent("fastapi");

    await waitFor(() => expect(mainAction()).toBeEnabled());
    press("Tailor with GitHub Copilot");
    await screen.findByRole("region", { name: "Suggested rewrite" });

    // Exclude summary rewrite, keep bullet rewrites
    const total = original.experience.flatMap(({ bullets }) => bullets).length;
    expect(barText()).toBe(`${total + 1} of ${total + 1} selected`);
    fireEvent.click(screen.getByLabelText("Include summary suggestion"));
    expect(screen.getByText("Keeping original")).toBeVisible();
    expect(barText()).toBe(`${total} of ${total + 1} selected`);
    press("Use selected changes");
    expect(screen.getByTestId("resume-preview")).toHaveTextContent(
      original.summary,
    );
    expect(screen.getByTestId("resume-preview")).toHaveTextContent(
      "Proposed 0.0",
    );

    // Quality checks drawer
    fireEvent.click(screen.getByRole("button", { name: /Quality checks/ }));
    expect(
      screen.getByRole("region", { name: "Resume quality checks" }),
    ).toBeVisible();

    // Career library sync & variant creation
    fireEvent.click(screen.getByRole("button", { name: /Career library/ }));
    fireEvent.click(
      screen.getByRole("button", { name: /Import from current resume/ }),
    );
    fireEvent.click(screen.getByRole("button", { name: /Select all/ }));
    fireEvent.change(screen.getByLabelText("Variant resume title"), {
      target: { value: "Staff Design Variant" },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Create tailored resume" }),
    );
    expect(screen.getByLabelText("Resume title")).toHaveValue(
      "Staff Design Variant",
    );
  });

  it("supports undo/redo for destructive entry deletion, collapsible cards, skill chips, zoom, dark theme, and Escape menu dismissal", async () => {
    render(<App />);
    const roleTitle = workspace.resumes[0].experience[0].role;
    expect(await screen.findByTestId("resume-preview")).toHaveTextContent(
      roleTitle,
    );

    // Collapsible experience card
    fireEvent.click(screen.getByLabelText("Collapse position 1"));
    expect(screen.queryByLabelText("Job title 1")).not.toBeInTheDocument();
    fireEvent.click(screen.getByLabelText("Expand position 1"));
    expect(screen.getByLabelText("Job title 1")).toBeVisible();

    // Destructive entry deletion + Undo + Redo
    fireEvent.click(screen.getByLabelText("Remove position 1"));
    expect(screen.getByRole("status")).toHaveTextContent(/Removed/);
    expect(screen.getByTestId("resume-preview")).not.toHaveTextContent(
      roleTitle,
    );
    fireEvent.click(screen.getByLabelText("Undo last change"));
    expect(screen.getByTestId("resume-preview")).toHaveTextContent(roleTitle);
    fireEvent.click(screen.getByLabelText("Redo change"));
    expect(screen.getByTestId("resume-preview")).not.toHaveTextContent(
      roleTitle,
    );
    fireEvent.click(screen.getByLabelText("Undo last change"));
    expect(screen.getByTestId("resume-preview")).toHaveTextContent(roleTitle);

    // Interactive skill chips
    const chipInput = screen.getByLabelText("Add skill tag");
    fireEvent.change(chipInput, { target: { value: "Design Tokens" } });
    fireEvent.keyDown(chipInput, { key: "Enter" });
    expect(screen.getByTestId("resume-preview")).toHaveTextContent(
      "Design Tokens",
    );
    fireEvent.click(screen.getByLabelText("Remove skill Design Tokens"));
    expect(screen.getByTestId("resume-preview")).not.toHaveTextContent(
      "Design Tokens",
    );

    // Document actions Escape dismissal
    const menuTrigger = screen.getByLabelText("Document actions");
    fireEvent.click(menuTrigger);
    expect(
      screen.getByRole("group", { name: "Document actions" }),
    ).toBeVisible();
    fireEvent.keyDown(document, { key: "Escape" });
    expect(
      screen.queryByRole("group", { name: "Document actions" }),
    ).not.toBeInTheDocument();

    // Preview zoom & Dark theme toggle
    fireEvent.click(screen.getByLabelText("Zoom in preview"));
    expect(screen.getByText("125%")).toBeVisible();
    fireEvent.click(screen.getByLabelText("Switch to dark studio theme"));
    expect(document.documentElement.dataset.theme).toBe("dark");
  });

  it("supports multi-provider switching, OS keychain keys, 2-model grounding badges, summary options, role tailoring, and keyword-aware coaching", async () => {
    const original = workspace.resumes[0];
    render(<App />);
    await openCoach();
    press("AI settings");

    // Switch primary provider to OpenAI API and save an API key to OS credential store
    vi.mocked(platform.aiProviderStatus).mockResolvedValue({
      settings: {
        ...defaultAiSettings(),
        primaryProvider: "openai",
        primaryModel: "gpt-4.1",
        verifierEnabled: true,
        verifierProvider: "anthropic",
        verifierModel: "claude-sonnet-4-5",
      },
      copilot: {
        available: true,
        version: "test-cli",
        detail: "CLI installed; sign-in not verified.",
      },
      providers: [
        {
          provider: "copilot",
          configured: true,
          hasStoredKey: false,
          hasEnvKey: false,
        },
        {
          provider: "openai",
          configured: true,
          hasStoredKey: true,
          hasEnvKey: false,
        },
        {
          provider: "anthropic",
          configured: true,
          hasStoredKey: true,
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

    fireEvent.change(screen.getByLabelText("Primary AI provider"), {
      target: { value: "openai" },
    });
    await waitFor(() =>
      expect(platform.saveAiSettings).toHaveBeenCalledWith(
        expect.objectContaining({
          primaryProvider: "openai",
          primaryModel: "gpt-4.1",
        }),
      ),
    );

    fireEvent.change(screen.getByLabelText("OpenAI API key"), {
      target: { value: "sk-test-openai-key" },
    });
    fireEvent.click(screen.getByRole("button", { name: /Save key/ }));
    await waitFor(() =>
      expect(platform.setProviderApiKey).toHaveBeenCalledWith(
        "openai",
        "sk-test-openai-key",
      ),
    );
    press("Tailor");
    fireEvent.click(screen.getByRole("radio", { name: /Summary only/ }));

    // Suggest 3 summary angles & apply one
    vi.mocked(platform.generateSummaryOptions).mockResolvedValue({
      options: [
        { label: "Impact-focused", summary: "Impact-driven design leader." },
        { label: "Systems-focused", summary: "Design systems architect." },
        { label: "Leadership-focused", summary: "Cross-functional mentor." },
      ],
      verification: {
        provider: "copilot",
        model: "gpt-6.1-terra",
        items: [
          {
            key: "option:1",
            status: "unsupported",
            note: "No architect title in the resume.",
          },
        ],
      },
      verificationWarning: "Two summary angles could not be checked.",
    });
    fireEvent.change(screen.getByLabelText("How should the wording read?"), {
      target: { value: " Plainer. " },
    });
    expect(barText()).toContain("internal entry IDs and your feedback.");
    press("Write 3 summaries with OpenAI and Anthropic");
    expect(platform.generateSummaryOptions).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id: original.id }),
      true,
      "Plainer.",
    );
    const summaryRegion = await screen.findByRole("region", {
      name: "Summary options",
    });
    expect(summaryRegion).toHaveTextContent(
      "Two summary angles could not be checked.",
    );
    const optionItems = summaryRegion.querySelectorAll(".coach-choice");
    expect(optionItems[1]).toHaveTextContent("Unsupported claim");
    expect(optionItems[0].querySelector(".grounding-note")).toBeNull();
    expect(barText()).toBe("Choose one");
    expect(mainAction()).toBeDisabled();
    fireEvent.click(screen.getByRole("radio", { name: /Impact-focused/ }));
    press("Use this summary");
    expect(screen.getByTestId("resume-preview")).toHaveTextContent(
      "Impact-driven design leader.",
    );
    expect(await stage("Your resume is updated")).toBeVisible();
    press("Tailor something else");

    // With the second-model check off, summaries show neither a badge nor a warning
    vi.mocked(platform.generateSummaryOptions).mockResolvedValue({
      options: [{ label: "Concise", summary: "Unchecked summary." }],
    });
    press("Write 3 summaries with OpenAI and Anthropic");
    const uncheckedRegion = await screen.findByRole("region", {
      name: "Summary options",
    });
    expect(uncheckedRegion).toHaveTextContent("Unchecked summary.");
    expect(uncheckedRegion.querySelector(".grounding-note")).toBeNull();
    expect(uncheckedRegion.querySelector(".inline-error")).toBeNull();
    press("Discard");
    fireEvent.click(screen.getByRole("radio", { name: /One role or project/ }));

    // Single-role tailoring with 2-model factual grounding badges
    vi.mocked(platform.tailorExperienceRole).mockResolvedValue({
      entryId: original.experience[0].id,
      bullets: original.experience[0].bullets.map(
        (_, idx) => `Role tailored bullet ${idx}`,
      ),
      notes: [],
      verification: {
        provider: "anthropic",
        model: "claude-sonnet-4-5",
        items: [
          {
            key: "bullet:0",
            status: "supported",
            note: "Directly grounded in source bullet.",
          },
          {
            key: "bullet:1",
            status: "inferred",
            note: "Scope phrasing inferred; verify before applying.",
          },
        ],
      },
    });
    const roleMenu = screen.getByLabelText("Role or project to reword");
    fireEvent.change(roleMenu, {
      target: { value: original.experience[1].id },
    });
    fireEvent.change(roleMenu, {
      target: { value: original.experience[0].id },
    });
    expect(barText()).toContain("an internal entry ID and your feedback.");
    press("Rewrite this role with OpenAI and Anthropic");
    expect(platform.tailorExperienceRole).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ id: original.id }),
      original.experience[0].id,
      true,
      "Plainer.",
    );
    await screen.findByRole("region", { name: "Role suggestions" });
    expect(screen.getByText("Supported")).toBeVisible();
    expect(screen.getByText("Inferred — check")).toBeVisible();
    press("Use selected changes");
    expect(screen.getByTestId("resume-preview")).toHaveTextContent(
      "Role tailored bullet 0",
    );

    // A missing job keyword opens Coach on the menu, to pick where it was used
    press("Tailor something else");
    fireEvent.click(screen.getByRole("radio", { name: /Whole resume/ }));
    fireEvent.change(screen.getByLabelText("Job description"), {
      target: { value: "Requires GraphQL and design systems expertise." },
    });
    fireEvent.click(screen.getByLabelText("Coach a highlight for graphql"));
    const menu = screen.getByLabelText("Highlight to coach");
    expect(menu).toHaveFocus();
    expect(
      screen.getByText("Choose a highlight where you used graphql."),
    ).toBeVisible();
    fireEvent.change(menu, {
      target: { value: `${original.experience[0].id}::0` },
    });
    expect(screen.queryByText(/Choose a highlight where/)).toBeNull();
    expect(barText()).toContain("and your target keyword.");
    vi.mocked(platform.analyzeAccomplishment).mockResolvedValue({
      target: {
        resumeId: original.id,
        experienceId: original.experience[0].id,
        bulletIndex: 0,
        role: original.experience[0].role,
        bullet: "Role tailored bullet 0",
        focusKeyword: "graphql",
      },
      action: { status: "clear", feedback: "Clear verb." },
      project: { status: "clear", feedback: "Named system." },
      result: { status: "partial", feedback: "Add metric." },
      rewrite: "Delivered GraphQL-backed UI components.",
      questions: ["Did this role involve GraphQL schema design?"],
    });
    press("Review with OpenAI and Anthropic");
    await stage("Your result needs more detail");
    expect(platform.analyzeAccomplishment).toHaveBeenCalledWith(
      expect.objectContaining({ focusKeyword: "graphql" }),
      true,
    );
  });

  it("supports collapsible sidebar, persisted UI prefs, preview hyperlinks, and variant diff compare", async () => {
    const baseResume = workspace.resumes[0];
    const tailoredResume = {
      ...exampleResume(),
      id: "resume-tailored",
      title: "Staff Role Variant",
      summary: "Tailored summary highlighting distributed architecture.",
      skills: [...baseResume.skills, "Rust"],
    };
    workspace = {
      ...workspace,
      activeResumeId: tailoredResume.id,
      resumes: [baseResume, tailoredResume],
    };
    vi.mocked(platform.loadWorkspace).mockResolvedValue(workspace);

    render(<App />);
    await screen.findByDisplayValue("Staff Role Variant");

    // External URLs in basics render clickable normalized anchors
    const githubLink = screen
      .getByTestId("resume-preview")
      .querySelector('a[href="https://github.com/alexmorgan"]');
    expect(githubLink).not.toBeNull();

    // Ctrl+\ toggles collapsed sidebar and persists preference
    fireEvent.keyDown(window, { key: "\\", ctrlKey: true });
    expect(
      screen.getByRole("button", { name: /Expand workspace sidebar/ }),
    ).toBeVisible();
    expect(
      JSON.parse(
        window.localStorage.getItem("resumesmith.ui-prefs.v1") ?? "{}",
      ),
    ).toMatchObject({ sidebarCollapsed: true });

    // Compare mode shows word-level diffs against another variant
    fireEvent.click(screen.getByRole("button", { name: "Compare" }));
    const compareSheet = await screen.findByTestId("variant-compare-view");
    fireEvent.change(screen.getByLabelText("Baseline"), {
      target: { value: baseResume.id },
    });
    expect(compareSheet).toHaveTextContent("2 tailored sections differ");
    expect(compareSheet).toHaveTextContent("Rust");
    expect(compareSheet).toHaveTextContent("distributed");
  });

  it("refreshes available provider models on provider switch and manual refresh", async () => {
    vi.mocked(platform.saveAiSettings).mockImplementation(async (s) => s);
    vi.mocked(platform.listProviderModels).mockImplementation(
      async (provider) => {
        if (provider === "ollama") {
          return ["llama3.3:latest", "qwen2.5:14b"];
        }
        return ["claude-sonnet-5.5", "gpt-6.1-terra"];
      },
    );

    render(<App />);
    await openCoach();

    // Switch to Ollama and verify available models populate the dropdown
    press("AI settings");
    fireEvent.change(screen.getByLabelText("Primary AI provider"), {
      target: { value: "ollama" },
    });
    await waitFor(() =>
      expect(platform.listProviderModels).toHaveBeenCalledWith(
        "ollama",
        "http://127.0.0.1:11434/v1",
      ),
    );
    const modelSelect = await screen.findByLabelText("Primary AI model");
    expect(modelSelect.tagName).toBe("SELECT");
    expect(modelSelect).toHaveTextContent("qwen2.5:14b");

    // Manual refresh picks up newly added models
    vi.mocked(platform.listProviderModels).mockResolvedValueOnce([
      "llama3.3:latest",
      "mistral-small:24b",
      "qwen2.5:14b",
    ]);
    fireEvent.click(screen.getByRole("button", { name: /Refresh models/ }));
    await waitFor(() =>
      expect(screen.getByLabelText("Primary AI model")).toHaveTextContent(
        "mistral-small:24b",
      ),
    );
  });

  it("filters sections via sticky section pills, collapses 2nd+ experience entries by default, and supports expand/collapse all", async () => {
    const resume = exampleResume();
    resume.experience.push({
      id: "experience-2",
      role: "Staff Engineer",
      company: "Acme Corp",
      location: "Remote",
      startDate: "2020-01",
      endDate: "2022-01",
      bullets: ["Scaled distributed ingestion pipeline by 4x."],
    });
    vi.mocked(platform.loadWorkspace).mockResolvedValue({
      ...workspace,
      activeResumeId: resume.id,
      resumes: [resume],
    });

    render(<App />);
    expect(await screen.findByLabelText("Job title 1")).toBeVisible();
    // 2nd position starts collapsed to reduce scrolling
    expect(screen.queryByLabelText("Job title 2")).not.toBeInTheDocument();

    // Clicking "Expand all" opens position 2
    fireEvent.click(screen.getByRole("button", { name: "Collapse all" }));
    expect(screen.queryByLabelText("Job title 1")).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Expand all" }));
    expect(screen.getByLabelText("Job title 1")).toBeVisible();
    expect(screen.getByLabelText("Job title 2")).toBeVisible();

    // Clicking a section pill focuses just that section
    const sectionNav = screen.getByRole("navigation", {
      name: "Resume sections",
    });
    fireEvent.click(
      within(sectionNav).getByRole("button", { name: /^Experience/ }),
    );
    expect(screen.queryByLabelText("Full name")).not.toBeInTheDocument();
    expect(screen.getByLabelText("Job title 1")).toBeVisible();

    fireEvent.click(within(sectionNav).getByRole("button", { name: "All" }));
    expect(screen.getByLabelText("Full name")).toBeVisible();
  });

  it("formats the phone number on the sheet right away and in its field on leaving it", async () => {
    render(<App />);
    const phone = await screen.findByLabelText("Phone");
    fireEvent.change(phone, { target: { value: "6505550123" } });
    expect(phone).toHaveValue("6505550123");
    expect(screen.getByTestId("resume-preview")).toHaveTextContent(
      "(650) 555-0123",
    );
    fireEvent.blur(phone);
    expect(phone).toHaveValue("(650) 555-0123");

    fireEvent.change(phone, { target: { value: "+44 20 7946 0958" } });
    fireEvent.blur(phone);
    expect(phone).toHaveValue("+44 20 7946 0958");
  });

  it("shows inline and Quality Checks warnings for ATS-unfriendly highlight bullets", async () => {
    render(<App />);
    const firstHighlight = await screen.findByLabelText("Highlight 1.1");
    expect(screen.queryByText(/ATS check:/)).not.toBeInTheDocument();

    fireEvent.change(firstHighlight, {
      target: { value: "• Built **distributed** API 🚀" },
    });
    expect(
      screen.getByText(
        /ATS check: remove manual bullet prefix, Markdown syntax, emojis, arrows, or decorative symbols/i,
      ),
    ).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: /Quality checks/ }));
    const drawer = screen.getByRole("region", {
      name: "Resume quality checks",
    });
    expect(drawer).toHaveTextContent("ATS-friendly highlight bullets");
    expect(drawer).toHaveTextContent(
      "1 highlight has ATS-unfriendly formatting",
    );
    expect(drawer).toHaveTextContent("Highlight 1.1");
    expect(drawer).toHaveTextContent("• Built **distributed** API 🚀");
  });

  it("moves highlights up and down within an experience role", async () => {
    render(<App />);
    const first = (await screen.findByLabelText(
      "Highlight 1.1",
    )) as HTMLTextAreaElement;
    const second = screen.getByLabelText(
      "Highlight 1.2",
    ) as HTMLTextAreaElement;
    const initialFirst = first.value;
    const initialSecond = second.value;

    expect(
      screen.getByRole("button", { name: "Move highlight 1.1 up" }),
    ).toBeDisabled();
    fireEvent.click(
      screen.getByRole("button", { name: "Move highlight 1.1 down" }),
    );
    expect(screen.getByLabelText("Highlight 1.1")).toHaveValue(initialSecond);
    expect(screen.getByLabelText("Highlight 1.2")).toHaveValue(initialFirst);

    fireEvent.click(
      screen.getByRole("button", { name: "Move highlight 1.2 up" }),
    );
    expect(screen.getByLabelText("Highlight 1.1")).toHaveValue(initialFirst);
    expect(screen.getByLabelText("Highlight 1.2")).toHaveValue(initialSecond);
  });

  it("copies role highlights and full profile highlights in LinkedIn-friendly format", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });

    render(<App />);
    const copyRoleButton = await screen.findByRole("button", {
      name: "Copy highlights for role 1 for LinkedIn",
    });
    fireEvent.click(copyRoleButton);
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(writeText.mock.calls[0][0]).toMatch(/^• /);
    expect(
      screen.getByText(/Copied \d+ highlights? for LinkedIn/),
    ).toBeVisible();

    fireEvent.click(screen.getByRole("button", { name: "Document actions" }));
    fireEvent.click(
      screen.getByRole("button", { name: "Copy highlights for LinkedIn" }),
    );
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(2));
    expect(writeText.mock.calls[1][0]).toContain("ABOUT\n");
    expect(writeText.mock.calls[1][0]).toContain(
      "Senior Product Designer — Morrow Studio",
    );
  });

  it("shows live character counts on long highlights and opens Shorten", async () => {
    render(<App />);
    const firstHighlight = await screen.findByLabelText("Highlight 1.1");
    const longBullet =
      "Architected and delivered 15+ Java gRPC APIs across 9 partner teams powering internal AI support automation workflows, reducing manual ticket routing across billing and identity systems while improving first-response resolution accuracy.";
    fireEvent.change(firstHighlight, { target: { value: longBullet } });

    expect(
      screen.getByText(
        new RegExp(`${longBullet.length} / 220 chars — trim to 1–2 lines`),
      ),
    ).toBeVisible();

    press("Shorten (≤220), highlight 1.1");
    expect(await stage("Shorten to 220 characters or less")).toHaveFocus();
    expect(
      screen.getByText(`${longBullet.length} characters now.`),
    ).toBeVisible();
  });

  it("auto-groups skills with AI using consent and review, renders groups instead of flat list, and tracks ungrouped additions", async () => {
    vi.mocked(platform.generateSkillGroups).mockResolvedValue({
      groups: [
        {
          category: "Product & Strategy",
          items: ["Product design", "User research"],
        },
        {
          category: "Design Craft & Tools",
          items: ["Figma", "Prototyping", "Design systems", "Accessibility"],
        },
      ],
      formattingSuggestions: [
        {
          skill: "Accessibility",
          suggested: "Accessibility (WCAG)",
          reason: "Clarifies compliance standard for ATS parsers.",
        },
      ],
      relevanceFeedback: [
        {
          skill: "Prototyping",
          relevance: "low",
          reason: "Overlaps with Product design and Figma.",
        },
      ],
      notes: ["Grouped by core hiring-manager scan categories."],
    });

    render(<App />);
    const preview = await screen.findByLabelText("Live resume preview");
    expect(within(preview).getByText(/Product design.*Figma/)).toBeVisible();

    const groupButton = screen.getByRole("button", {
      name: "Auto-group skills with AI",
    });
    expect(groupButton).toBeDisabled();

    const consentBox = screen.getByLabelText(
      /Send my skills list.*to GitHub Copilot CLI to propose skill categories/i,
    );
    fireEvent.click(consentBox);
    expect(groupButton).toBeEnabled();
    fireEvent.click(groupButton);

    const proposalRegion = await screen.findByRole("region", {
      name: "Proposed skill groups",
    });
    expect(
      within(proposalRegion).getByText("Product & Strategy:"),
    ).toBeVisible();
    expect(
      within(proposalRegion).getByText(
        "Grouped by core hiring-manager scan categories.",
      ),
    ).toBeVisible();

    // Preview is unchanged until user applies
    expect(
      within(preview).queryByText("Product & Strategy:"),
    ).not.toBeInTheDocument();

    // Opt into formatting suggestion and remove low-relevance skill
    fireEvent.click(
      within(proposalRegion).getByLabelText(/Accessibility.*WCAG/i),
    );
    fireEvent.click(
      within(proposalRegion).getByLabelText(/Remove “Prototyping”/i),
    );

    fireEvent.click(
      within(proposalRegion).getByRole("button", { name: "Apply groups" }),
    );

    // Preview now renders the generated groups with the accepted rename and removal
    expect(within(preview).getByText("Product & Strategy:")).toBeVisible();
    expect(within(preview).getByText("Design Craft & Tools:")).toBeVisible();
    expect(within(preview).getByText(/Accessibility \(WCAG\)/)).toBeVisible();
    expect(within(preview).queryByText(/Prototyping/)).not.toBeInTheDocument();
    expect(within(preview).queryByText("Additional:")).not.toBeInTheDocument();

    // Source-of-truth skills list is preserved; adding a new skill flags it as ungrouped
    const skillInput = screen.getByLabelText("Add skill tag");
    fireEvent.change(skillInput, { target: { value: "Design tokens" } });
    fireEvent.keyDown(skillInput, { key: "Enter" });
    expect(
      screen.getByText(/1 skill in your list isn't in the groups below yet/i),
    ).toBeVisible();

    // Clearing groups restores the flat list rendering in preview
    fireEvent.click(
      screen.getByRole("button", { name: "Clear groups (show flat list)" }),
    );
    expect(
      within(preview).queryByText("Product & Strategy:"),
    ).not.toBeInTheDocument();
    expect(within(preview).getByText(/Design tokens/)).toBeVisible();
  });

  it("searches public ATS boards, scores matches locally, runs consented AI deep fit, exports Markdown, and hands off to Tailor & Coach", async () => {
    vi.mocked(platform.searchPublicJobs).mockResolvedValue({
      postings: [
        {
          id: "greenhouse:figma:101",
          source: "greenhouse",
          sourceLabel: "Greenhouse · Figma",
          title: "Senior Product Designer, Design Systems",
          company: "Figma",
          location: "Remote - US",
          remote: true,
          url: "https://boards.greenhouse.io/figma/jobs/101",
          publishedAt: "2026-04-12",
          description:
            "Lead product design, design systems, Figma prototyping, user research, and WCAG accessibility.",
          tags: ["Design"],
        },
        {
          id: "lever:salesco:202",
          source: "lever",
          sourceLabel: "Lever · SalesCo",
          title: "Enterprise Account Executive",
          company: "SalesCo",
          location: "New York, NY",
          remote: false,
          url: "https://jobs.lever.co/salesco/202",
          publishedAt: "2026-04-11",
          description: "Enterprise sales using Salesforce and HubSpot.",
          tags: ["Sales"],
        },
      ],
      sources: [
        {
          source: "greenhouse",
          label: "Greenhouse · Figma",
          fetchedCount: 12,
          matchedCount: 1,
          error: null,
        },
        {
          source: "lever",
          label: "Lever · SalesCo",
          fetchedCount: 5,
          matchedCount: 1,
          error: null,
        },
      ],
      truncated: false,
    });

    vi.mocked(platform.analyzeJobMatches).mockResolvedValue({
      items: [
        {
          jobId: "greenhouse:figma:101",
          verdict: "strong",
          fitSummary: "Direct overlap across design systems and accessibility.",
          strengths: ["Design systems leadership", "WCAG accessibility craft"],
          gaps: [],
          tailoringAngle:
            "Lead with your Morrow Studio component library impact.",
        },
        {
          jobId: "lever:salesco:202",
          verdict: "stretch",
          fitSummary: "Unrelated enterprise sales track.",
          strengths: ["Cross-functional communication"],
          gaps: ["No Salesforce quota history"],
          tailoringAngle: "Focus on product design roles instead.",
        },
      ],
    });
    vi.mocked(platform.inferJobSearchProfile).mockResolvedValue({
      targetLevel: "senior",
      levelLabel: "Senior Product Designer (L5 equivalent)",
      levelRationale: "Led end-to-end redesigns and Figma design systems.",
      suggestedQueries: ["Senior Product Designer", "Staff Product Designer"],
      coreSkills: ["Figma", "Design systems", "Accessibility"],
      companyLevels: [
        {
          company: "Stripe",
          level: "L3 (Senior)",
          titleEquivalent: "Senior Product Designer",
          rationale: "Stripe L3 aligns with Senior IC ownership.",
        },
      ],
    });

    render(<App />);
    await screen.findByLabelText("Live resume preview");

    fireEvent.click(screen.getByRole("button", { name: /Job matches/i }));
    expect(await screen.findByLabelText("Job matches workbench")).toBeVisible();

    // Open Level & Ladders drawer and run consented AI level & query deduction
    fireEvent.click(screen.getByRole("button", { name: /^Level:/i }));
    const deduceButton = screen.getByRole("button", {
      name: /Deduce level & queries with AI/i,
    });
    expect(deduceButton).toBeDisabled();
    fireEvent.click(
      screen.getByRole("checkbox", {
        name: /deduce my target level, company ladder equivalents/i,
      }),
    );
    expect(deduceButton).toBeEnabled();
    fireEvent.click(deduceButton);
    await screen.findByText("Senior Product Designer (L5 equivalent)");
    expect(screen.getByText("L3 (Senior)")).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", { name: /Apply level & queries to search/i }),
    );
    expect(screen.getByLabelText(/Role or skill query/i)).toHaveValue(
      "Senior Product Designer, Staff Product Designer",
    );

    fireEvent.click(screen.getByRole("button", { name: "Search public jobs" }));
    const reader = await screen.findByLabelText(
      /Job details: Senior Product Designer, Design Systems at Figma/i,
    );
    expect(platform.searchPublicJobs).toHaveBeenCalledTimes(1);

    // Unrelated Sales track is hidden by default for a Product Designer resume
    expect(
      screen.queryByText("Enterprise Account Executive"),
    ).not.toBeInTheDocument();
    expect(
      screen.getByText(/Hide unrelated tracks & mismatched levels \(1\)/),
    ).toBeVisible();

    // Unchecking the filter reveals it ranked below the design role in the master list
    fireEvent.click(
      screen.getByRole("checkbox", {
        name: /Hide unrelated tracks & mismatched levels \(1\)/,
      }),
    );
    const rows = screen.getAllByRole("article");
    expect(rows[0]).toHaveTextContent(
      "Senior Product Designer, Design Systems",
    );
    expect(rows[1]).toHaveTextContent("Enterprise Account Executive");

    // Consented AI deep-fit analysis inside the detail reader
    const aiButton = within(reader).getByRole("button", {
      name: /Analyze top 2 with AI/i,
    });
    expect(aiButton).toBeDisabled();
    fireEvent.click(
      within(reader).getByRole("checkbox", {
        name: /top 2 job descriptions/i,
      }),
    );
    expect(aiButton).toBeEnabled();
    fireEvent.click(aiButton);
    await screen.findByText(
      "Direct overlap across design systems and accessibility.",
    );
    expect(platform.analyzeJobMatches).toHaveBeenCalledWith(
      expect.objectContaining({ id: workspace.activeResumeId }),
      expect.arrayContaining([
        expect.objectContaining({ jobId: "greenhouse:figma:101" }),
      ]),
      true,
    );

    // Save to shortlist & verify Saved tab count updates
    fireEvent.click(within(reader).getByRole("button", { name: "Save" }));
    expect(screen.getByRole("button", { name: "Saved (1)" })).toBeVisible();

    // Export Markdown report
    fireEvent.click(
      screen.getByRole("button", { name: "Export Markdown report" }),
    );
    await waitFor(() =>
      expect(platform.exportDocument).toHaveBeenCalledWith(
        expect.any(Blob),
        expect.stringMatching(/-job-matches\.md$/),
        "md",
      ),
    );

    // Open listing invokes desktop external opener
    fireEvent.click(within(reader).getByRole("link", { name: "Open listing" }));
    expect(platform.openExternalUrl).toHaveBeenCalledWith(
      "https://boards.greenhouse.io/figma/jobs/101",
    );

    // Hand off top job to Tailor & Coach
    fireEvent.click(
      within(reader).getByRole("button", {
        name: "Tailor this resume",
      }),
    );
    await waitFor(() =>
      expect(
        screen.getByRole("tab", { name: "Tailor & Coach" }),
      ).toHaveAttribute("aria-selected", "true"),
    );
    expect(
      (screen.getByLabelText("Job description") as HTMLTextAreaElement).value,
    ).toContain("Senior Product Designer, Design Systems — Figma");
  });

  const designJob: JobPosting = {
    id: "greenhouse:figma:101",
    source: "greenhouse",
    sourceLabel: "Greenhouse · Figma",
    title: "Senior Product Designer",
    company: "Figma",
    location: "Remote - US",
    remote: true,
    url: "https://boards.greenhouse.io/figma/jobs/101",
    publishedAt: "2026-04-12",
    description: "Lead product design, design systems, and Figma prototyping.",
    tags: [],
  };
  const openJobMatches = async () => {
    fireEvent.click(screen.getByRole("button", { name: /Job matches/i }));
    await screen.findByLabelText("Job matches workbench");
  };
  const jobReader = () =>
    screen.findByLabelText(/Job details: Senior Product Designer at Figma/i);

  it("keeps job results across views, saves the shortlist, and warns about truncated searches", async () => {
    vi.mocked(platform.searchPublicJobs).mockResolvedValue({
      postings: [designJob],
      sources: [],
      truncated: true,
    });
    render(<App />);
    await screen.findByLabelText("Live resume preview");
    await openJobMatches();
    fireEvent.click(screen.getByRole("button", { name: "Search public jobs" }));
    const reader = await jobReader();
    expect(screen.getByText(/Search stopped at its 1-job limit/)).toBeVisible();

    fireEvent.click(within(reader).getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(platform.saveJobShortlist).toHaveBeenLastCalledWith({
        version: 1,
        postings: [designJob],
        savedIds: [designJob.id],
      }),
    );

    fireEvent.click(screen.getByRole("button", { name: /My resumes/i }));
    expect(
      screen.queryByLabelText("Job matches workbench"),
    ).not.toBeInTheDocument();
    await openJobMatches();
    expect(await jobReader()).toBeVisible();
    expect(screen.getByRole("button", { name: "Saved (1)" })).toBeVisible();

    // Clearing results never discards saved jobs.
    fireEvent.click(screen.getByRole("button", { name: "Clear results" }));
    expect(await jobReader()).toBeVisible();
    expect(screen.queryByText(/Search stopped at its/)).toBeNull();

    // Unsaving removes it from disk but keeps it listed so it can be re-saved.
    fireEvent.click(
      within(await jobReader()).getByRole("button", { name: "Saved" }),
    );
    await waitFor(() =>
      expect(platform.saveJobShortlist).toHaveBeenLastCalledWith({
        version: 1,
        postings: [],
        savedIds: [],
      }),
    );
    expect(await jobReader()).toBeVisible();
  });

  it("restores saved jobs and never overwrites an unreadable shortlist", async () => {
    vi.mocked(platform.loadJobShortlist)
      .mockRejectedValueOnce(new Error("job-shortlist.json is malformed"))
      .mockResolvedValue({
        version: 1,
        postings: [designJob],
        savedIds: [designJob.id],
      });
    render(<App />);
    await screen.findByLabelText("Live resume preview");
    await openJobMatches();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "job-shortlist.json is malformed",
    );

    fireEvent.click(screen.getByRole("button", { name: "Paste JD" }));
    fireEvent.change(screen.getByLabelText("Job title *"), {
      target: { value: "Design Lead" },
    });
    fireEvent.change(screen.getByLabelText("Job description *"), {
      target: { value: "Lead product design and design systems." },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Add & score locally" }),
    );
    expect(platform.saveJobShortlist).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("button", { name: "Retry loading" }));
    await waitFor(() =>
      expect(platform.saveJobShortlist).toHaveBeenCalledWith({
        version: 1,
        postings: [
          expect.objectContaining({ title: "Design Lead", source: "manual" }),
          designJob,
        ],
        savedIds: [designJob.id],
      }),
    );
    expect(screen.queryByText(/malformed/)).toBeNull();
  });

  it("clears a failed shortlist save once there is nothing left to write", async () => {
    vi.mocked(platform.searchPublicJobs).mockResolvedValue({
      postings: [designJob],
      sources: [],
      truncated: false,
    });
    vi.mocked(platform.saveJobShortlist).mockRejectedValueOnce(
      new Error("disk full"),
    );
    render(<App />);
    await screen.findByLabelText("Live resume preview");
    await openJobMatches();
    fireEvent.click(screen.getByRole("button", { name: "Search public jobs" }));
    fireEvent.click(
      within(await jobReader()).getByRole("button", { name: "Save" }),
    );
    expect(await screen.findByText(/disk full/)).toBeVisible();
    fireEvent.click(
      within(await jobReader()).getByRole("button", { name: "Saved" }),
    );
    await waitFor(() => expect(screen.queryByText(/disk full/)).toBeNull());
  });

  it("keeps unsaved additions when a retried load would exceed the shortlist limit", async () => {
    vi.mocked(platform.loadJobShortlist)
      .mockRejectedValueOnce(new Error("temporary read error"))
      .mockResolvedValue({
        version: 1,
        postings: Array.from({ length: 100 }, (_, index) => ({
          ...designJob,
          id: `manual:${index}`,
          source: "manual" as const,
        })),
        savedIds: [],
      });
    render(<App />);
    await screen.findByLabelText("Live resume preview");
    await openJobMatches();
    await screen.findByText(/temporary read error/);
    fireEvent.click(screen.getByRole("button", { name: "Paste JD" }));
    fireEvent.change(screen.getByLabelText("Job title *"), {
      target: { value: "Design Lead" },
    });
    fireEvent.change(screen.getByLabelText("Job description *"), {
      target: { value: "Lead product design and design systems." },
    });
    fireEvent.click(
      screen.getByRole("button", { name: "Add & score locally" }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Retry loading" }));
    expect(await screen.findByText(/over its 100-job limit/)).toBeVisible();
    expect(screen.getByLabelText(/Job details: Design Lead/)).toBeVisible();
    expect(platform.saveJobShortlist).not.toHaveBeenCalled();
  });

  it("keeps coaching answers with the original when a job is tailored on a copy", async () => {
    vi.mocked(platform.analyzeAccomplishment).mockImplementationOnce(
      async (target) => ({
        target,
        action: { status: "clear", feedback: "Clear." },
        project: { status: "clear", feedback: "Clear." },
        result: { status: "missing", feedback: "Say what changed." },
        rewrite: "",
        questions: ["What changed?"],
      }),
    );
    vi.mocked(platform.loadJobShortlist).mockResolvedValue({
      version: 1,
      postings: [designJob],
      savedIds: [designJob.id],
    });
    render(<App />);
    await openCoach();
    press(/^Review with/);
    fireEvent.change(await screen.findByLabelText("What changed?"), {
      target: { value: "Setup time halved." },
    });
    await openJobMatches();
    fireEvent.click(
      within(await jobReader()).getByRole("button", { name: "Tailor a copy" }),
    );
    expect(await stage("What should change?")).toBeVisible();
    press(workspace.resumes[0].title);
    await openTab("Tailor & Coach");
    press(/^Coach/);
    expect(screen.getByLabelText("What changed?")).toHaveValue(
      "Setup time halved.",
    );
  });

  it("tailors a copy without touching the original, and can undo tailoring an inactive resume", async () => {
    const other = {
      ...exampleResume(),
      id: "resume-other",
      title: "Other resume",
      jobDescription: "Original job description",
    };
    workspace.resumes.push(other);
    vi.mocked(platform.loadJobShortlist).mockResolvedValue({
      version: 1,
      postings: [designJob],
      savedIds: [designJob.id],
    });
    render(<App />);
    await screen.findByLabelText("Live resume preview");
    await openJobMatches();
    fireEvent.change(screen.getByLabelText("Score against resume"), {
      target: { value: other.id },
    });

    fireEvent.click(
      within(await jobReader()).getByRole("button", { name: "Tailor a copy" }),
    );
    const description = () =>
      screen.getByLabelText("Job description") as HTMLTextAreaElement;
    expect(description().value).toContain("Senior Product Designer — Figma");
    expect(await stage("What should change?")).toHaveFocus();
    expect(screen.getByRole("radio", { name: /Whole resume/ })).toBeChecked();
    await waitFor(() => {
      const saved = vi.mocked(platform.saveWorkspace).mock.lastCall?.[0];
      expect(saved?.resumes).toHaveLength(3);
      expect(saved?.resumes[1].jobDescription).toBe("Original job description");
      expect(saved?.resumes[2].title).toBe("Other resume — Figma");
      expect(saved?.activeResumeId).toBe(saved?.resumes[2].id);
    });

    // Job matches still scores against the source resume, not the new copy.
    await openJobMatches();
    expect(screen.getByLabelText("Score against resume")).toHaveValue(other.id);
    fireEvent.click(
      within(await jobReader()).getByRole("button", {
        name: "Tailor this resume",
      }),
    );
    expect(description().value).toContain("Senior Product Designer — Figma");
    expect(await stage("What should change?")).toHaveFocus();
    expect(screen.getByRole("radio", { name: /Whole resume/ })).toBeChecked();
    fireEvent.click(
      within(
        screen
          .getByText(/into Tailor & Coach/)
          .closest("[role]") as HTMLElement,
      ).getByRole("button", { name: /Undo/ }),
    );
    expect(description().value).toBe("Original job description");
  });
});

describe("cut suggestions", () => {
  const LONG_TITLE = "Everything I have done";

  function longResume(): Resume {
    const base = exampleResume();
    return {
      ...base,
      title: LONG_TITLE,
      experience: Array.from({ length: 8 }, (_, job) => ({
        ...base.experience[0],
        id: `job-${job}`,
        role: `Role ${job}`,
        company: `Company ${job}`,
        bullets: Array.from(
          { length: 7 },
          (_, index) =>
            `Job ${job} item ${index} replaced a manual process, documented the approach, and trained the people who rely on it every day across several regions.`,
        ),
      })),
    };
  }

  /** Ranks the oldest job's highlights first, leaving the newest job alone. */
  function rankOldestFirst(resume: Resume): CutProposal {
    return {
      cuts: [...resume.experience]
        .slice(1)
        .reverse()
        .flatMap((entry) =>
          entry.bullets.map((_, bulletIndex) => ({
            section: "experience" as const,
            entryId: entry.id,
            bulletIndex,
            reason: `Older work from ${entry.company}.`,
          })),
        ),
    };
  }

  let long: Resume;

  beforeEach(() => {
    long = longResume();
    workspace.resumes = [long, { ...exampleResume(), title: "Short resume" }];
    workspace.activeResumeId = long.id;
    vi.mocked(platform.suggestBulletCuts).mockResolvedValue(
      rankOldestFirst(long),
    );
  });

  const suggestButton = () =>
    screen.getByRole("button", { name: "Suggest cuts with GitHub Copilot" });
  async function requestCuts() {
    await waitFor(() => expect(suggestButton()).toBeEnabled());
    fireEvent.click(suggestButton());
  }
  const review = () => screen.findByRole("region", { name: "Cut suggestions" });
  const tickCount = (region: HTMLElement) =>
    within(region)
      .getAllByRole("checkbox")
      .filter((box) => (box as HTMLInputElement).checked).length;
  const lastSaved = () =>
    vi.mocked(platform.saveWorkspace).mock.lastCall?.[0] as Workspace;

  it("needs a resume that is over the chosen length, and one press to send", async () => {
    render(<App />);
    await openTailor("Length");
    expect(screen.getByLabelText("Shorten to")).toHaveValue("2");
    expect(barText()).toContain("certifications and skills.");
    await waitFor(() => expect(suggestButton()).toBeEnabled());
    expect(platform.suggestBulletCuts).not.toHaveBeenCalled();

    press(/Short resume/);
    await openTailor("Length");
    expect(barText()).toBe("This resume already fits: about 1 page.");
    expect(suggestButton()).toBeDisabled();
    expect(platform.suggestBulletCuts).not.toHaveBeenCalled();
  });

  it("creates a shorter copy from the ticked highlights and keeps the original", async () => {
    render(<App />);
    await openTailor("Length");
    fireEvent.change(screen.getByLabelText("How should the wording read?"), {
      target: { value: "Keep leadership work." },
    });
    await requestCuts();
    const region = await review();
    expect(platform.suggestBulletCuts).toHaveBeenCalledWith(
      expect.objectContaining({ id: long.id }),
      true,
      "Keep leadership work.",
    );

    const first = within(region).getByRole("checkbox", {
      name: `Leave out: ${long.experience[7].bullets[0]}`,
    });
    expect(first).toBeChecked();
    expect(first).toHaveAccessibleDescription(
      "Role 7 · Company 7 — Older work from Company 7.",
    );
    expect(barText()).toContain("The copy would be about 2 pages.");
    expect(barText()).not.toContain("still over");
    const forTwoPages = tickCount(region);

    // Another page target ranks the same suggestions again, without a request.
    const ticksFor = async (pages: string) => {
      press("Back");
      fireEvent.change(screen.getByLabelText("Shorten to"), {
        target: { value: pages },
      });
      press("See suggestions");
      return tickCount(await review());
    };
    expect(await ticksFor("1")).toBeGreaterThan(forTwoPages);
    expect(await ticksFor("2")).toBe(forTwoPages);
    expect(platform.suggestBulletCuts).toHaveBeenCalledTimes(1);

    const leaveOutFirst = () =>
      fireEvent.click(
        screen.getByRole("checkbox", {
          name: `Leave out: ${long.experience[7].bullets[0]}`,
        }),
      );
    leaveOutFirst();
    expect(barText()).toContain(`${forTwoPages - 1} of 49 ticked`);
    expect(barText()).toContain("still over two pages");
    leaveOutFirst();

    const before = structuredClone(long);
    press("Create shorter copy");
    expect(
      screen.getByText(new RegExp(`“${LONG_TITLE}” is unchanged`)),
    ).toBeVisible();
    await waitFor(() => expect(lastSaved().resumes).toHaveLength(3));
    const [original, , copy] = lastSaved().resumes;
    expect(original).toEqual(before);
    expect(lastSaved().activeResumeId).toBe(copy.id);
    expect(copy.title).toBe(`${LONG_TITLE} (trimmed)`);
    expect(estimatePageCount(copy).pages).toBe(2);
    expect(copy.experience[0]).toEqual(before.experience[0]);
    expect(copy.experience.flatMap((entry) => entry.bullets)).toHaveLength(
      56 - forTwoPages,
    );
    expect({
      ...copy,
      id: before.id,
      title: before.title,
      updatedAt: before.updatedAt,
      experience: before.experience,
    }).toEqual(before);
  });

  it("keeps coaching answers with the original when a shorter copy is made", async () => {
    vi.mocked(platform.analyzeAccomplishment).mockImplementationOnce(
      async (target) => ({
        target,
        action: { status: "clear", feedback: "Clear." },
        project: { status: "clear", feedback: "Clear." },
        result: { status: "missing", feedback: "Say what changed." },
        rewrite: "",
        questions: ["What changed?"],
      }),
    );
    render(<App />);
    await openCoach();
    press(/^Review with/);
    fireEvent.change(await screen.findByLabelText("What changed?"), {
      target: { value: "Setup time halved." },
    });
    await openTailor("Length");
    await requestCuts();
    await review();
    press("Create shorter copy");
    press(LONG_TITLE);
    await openTab("Tailor & Coach");
    press(/^Coach/);
    expect(screen.getByLabelText("What changed?")).toHaveValue(
      "Setup time halved.",
    );
  });

  it("says what length remains when every suggestion is not enough", async () => {
    vi.mocked(platform.suggestBulletCuts).mockResolvedValue({
      cuts: rankOldestFirst(long).cuts.slice(0, 7),
    });
    render(<App />);
    await openTailor("Length");
    await requestCuts();
    const region = await review();
    expect(tickCount(region)).toBe(6);
    expect(barText()).toMatch(
      /about [3-9] pages\. That is still over two pages/,
    );
  });

  it("will not create a copy with nothing ticked or after an edit", async () => {
    vi.mocked(platform.suggestBulletCuts).mockResolvedValue({
      cuts: rankOldestFirst(long).cuts.slice(0, 1),
    });
    render(<App />);
    await openTailor("Length");
    await requestCuts();
    const region = await review();
    const create = () =>
      screen.getByRole("button", { name: "Create shorter copy" });
    const box = within(region).getByRole("checkbox");
    fireEvent.click(box);
    expect(create()).toBeDisabled();
    fireEvent.click(box);
    expect(create()).toBeEnabled();

    press("Back");
    fireEvent.change(screen.getByLabelText("Job description"), {
      target: { value: "A new role." },
    });
    press("See suggestions");
    expect(barText()).toBe(
      "Your resume changed. Ask again for new suggestions.",
    );
    expect(
      screen.queryByRole("button", { name: "Create shorter copy" }),
    ).toBeNull();
    expect(within(await review()).getByRole("checkbox")).toBeDisabled();
    // With nothing left to Tab to, the list itself takes focus for scrolling.
    expect(screen.getByRole("group", { name: "This step" })).toHaveAttribute(
      "tabindex",
      "0",
    );
    expect(
      screen.queryByText(new RegExp(`“${LONG_TITLE}” is unchanged`)),
    ).not.toBeInTheDocument();
  });

  it("reports the resume limit instead of creating a copy", async () => {
    workspace.resumes = [
      long,
      ...Array.from({ length: 49 }, () => exampleResume()),
    ];
    render(<App />);
    await openTailor("Length");
    await requestCuts();
    await review();
    press("Create shorter copy");
    expect(screen.getByText(/You can keep up to 50 resumes/)).toBeVisible();
    expect(await review()).toBeVisible();
  });

  it("drops suggestions when another resume is opened, even while waiting", async () => {
    let answer: (value: CutProposal) => void = () => undefined;
    vi.mocked(platform.suggestBulletCuts).mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    render(<App />);
    await openTailor("Length");
    await requestCuts();
    expect(await stage("Ranking your highlights")).toBeVisible();
    expect(mainAction()).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /My resumes/ }));
    const card = screen
      .getAllByRole("button", { name: /Short resume/ })
      .find((button) => button.classList.contains("library-card-open"));
    fireEvent.click(card as HTMLElement);
    await openTailor("Length");
    answer(rankOldestFirst(long));
    await waitFor(() => expect(suggestButton()).toBeInTheDocument());
    expect(
      screen.queryByRole("region", { name: "Cut suggestions" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/ready to review/)).not.toBeInTheDocument();

    const openFromSidebar = (name: RegExp) =>
      fireEvent.click(screen.getByRole("button", { name }));
    openFromSidebar(new RegExp(LONG_TITLE));
    await openTailor("Length");
    await requestCuts();
    await review();
    openFromSidebar(/Short resume/);
    await openTailor("Length");
    expect(
      screen.queryByRole("region", { name: "Cut suggestions" }),
    ).not.toBeInTheDocument();
  });

  it.each(["answer", "error"])(
    "ignores a late %s after leaving a resume and coming back",
    async (outcome) => {
      let settle: () => void = () => undefined;
      vi.mocked(platform.suggestBulletCuts).mockReturnValueOnce(
        new Promise((resolve, reject) => {
          settle = () =>
            outcome === "answer"
              ? resolve(rankOldestFirst(long))
              : reject(new Error("Late failure"));
        }),
      );
      render(<App />);
      await openTailor("Length");
      await requestCuts();
      for (const title of [/Short resume/, new RegExp(LONG_TITLE)]) {
        fireEvent.click(screen.getByRole("button", { name: /My resumes/ }));
        const card = screen
          .getAllByRole("button", { name: title })
          .find((button) => button.classList.contains("library-card-open"));
        fireEvent.click(card as HTMLElement);
      }
      await openTailor("Length");
      await act(async () => settle());

      expect(suggestButton()).toBeInTheDocument();
      expect(
        screen.queryByRole("region", { name: "Cut suggestions" }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByText(/ready to review|couldn't finish/),
      ).not.toBeInTheDocument();
      expect(suggestButton()).toBeEnabled();
    },
  );

  it("can be cancelled and shows a failed request without changing anything", async () => {
    let answer: (value: CutProposal) => void = () => undefined;
    vi.mocked(platform.suggestBulletCuts).mockReturnValueOnce(
      new Promise((resolve) => {
        answer = resolve;
      }),
    );
    render(<App />);
    await openTailor("Length");
    await requestCuts();
    press("Cancel");
    await waitFor(() => expect(suggestButton()).toBeEnabled());
    expect(barText()).toMatch(/^Cancelled\. Sends your headline/);
    expect(platform.cancelAiRequest).toHaveBeenCalled();
    await act(async () => answer(rankOldestFirst(long)));
    expect(
      screen.queryByRole("region", { name: "Cut suggestions" }),
    ).not.toBeInTheDocument();
    expect(screen.queryByText(/ready to review/)).not.toBeInTheDocument();

    vi.mocked(platform.suggestBulletCuts).mockRejectedValueOnce(
      new Error("AI suggested cutting the same highlight twice"),
    );
    await requestCuts();
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "GitHub Copilot couldn't finish this. Nothing was changed.",
    );
    press("Details");
    expect(screen.getByText(/cutting the same highlight twice/)).toBeVisible();
    expect(
      screen.queryByRole("region", { name: "Cut suggestions" }),
    ).not.toBeInTheDocument();
  });

  it("mentions cut suggestions in the page-length check", () => {
    const check = auditResume(long).items.find(
      (item) => item.id === "resume-length",
    );
    expect(check?.status).toBe("warn");
    expect(check?.targetTab).toBe("content");
    expect(check?.detail).toMatch(/desktop app, Tailor & Coach can suggest/);
  });
});

describe("AI request consent and late answers", () => {
  let first: Resume;

  beforeEach(() => {
    first = { ...exampleResume(), title: "First resume" };
    workspace.resumes = [first, { ...exampleResume(), title: "Second resume" }];
    workspace.activeResumeId = first.id;
  });

  function deferred<T>() {
    let resolve: (value: T) => void = () => undefined;
    const promise = new Promise<T>((settle) => {
      resolve = settle;
    });
    return { promise, resolve };
  }
  const openFromLibrary = (title: string) => {
    fireEvent.click(screen.getByRole("button", { name: /My resumes/ }));
    const card = screen
      .getAllByRole("button", { name: new RegExp(title) })
      .find((button) => button.classList.contains("library-card-open"));
    fireEvent.click(card as HTMLElement);
  };
  const actions = [
    {
      name: "whole-resume rewrite",
      open: () => openTailor("Whole resume"),
      button: "Polish with GitHub Copilot",
      region: "Suggested rewrite",
      start: () => {
        const request =
          deferred<Awaited<ReturnType<typeof platform.generateResume>>>();
        vi.mocked(platform.generateResume).mockReturnValue(request.promise);
        return () =>
          request.resolve({
            summary: "Late summary.",
            experience: first.experience.map(({ id, bullets }) => ({
              id,
              bullets,
            })),
            projects: [],
            notes: [],
          });
      },
    },
    {
      name: "summary angles",
      open: () => openTailor("Summary only"),
      button: "Write 3 summaries with GitHub Copilot",
      region: "Summary options",
      start: () => {
        const request =
          deferred<
            Awaited<ReturnType<typeof platform.generateSummaryOptions>>
          >();
        vi.mocked(platform.generateSummaryOptions).mockReturnValue(
          request.promise,
        );
        return () =>
          request.resolve({
            options: [{ label: "Concise", summary: "Late summary." }],
          });
      },
    },
    {
      name: "role tailoring",
      open: () => openTailor("One role or project"),
      button: "Rewrite this role with GitHub Copilot",
      region: "Role suggestions",
      start: () => {
        const request =
          deferred<Awaited<ReturnType<typeof platform.tailorExperienceRole>>>();
        vi.mocked(platform.tailorExperienceRole).mockReturnValue(
          request.promise,
        );
        return () =>
          request.resolve({
            entryId: first.experience[0].id,
            bullets: first.experience[0].bullets,
            notes: [],
          });
      },
    },
    {
      name: "skill grouping",
      open: () => openTab("Content"),
      consent: /Send my skills list/,
      button: "Auto-group skills with AI",
      region: "Proposed skill groups",
      start: () => {
        const request =
          deferred<Awaited<ReturnType<typeof platform.generateSkillGroups>>>();
        vi.mocked(platform.generateSkillGroups).mockReturnValue(
          request.promise,
        );
        return () =>
          request.resolve({
            groups: [{ category: "Late group", items: [...first.skills] }],
            formattingSuggestions: [],
            relevanceFeedback: [],
            notes: [],
          });
      },
    },
  ];

  type Action = {
    name: string;
    open: () => Promise<unknown>;
    consent?: RegExp;
    button: string;
    region: string;
    start: () => () => void;
  };

  async function begin(action: Action) {
    const answer = action.start();
    render(<App />);
    await openCoach();
    await action.open();
    if (action.consent) {
      fireEvent.click(screen.getByRole("checkbox", { name: action.consent }));
    }
    fireEvent.click(await screen.findByRole("button", { name: action.button }));
    await screen.findByRole("button", { name: /^Cancel/ });
    return answer;
  }

  it.each(actions)(
    "drops a late $name answer after another resume is opened",
    async (action) => {
      const answer = await begin(action);
      openFromLibrary("Second resume");
      await action.open();
      await act(async () => answer());
      expect(screen.queryByText(/ready to review/)).not.toBeInTheDocument();
      expect(
        screen.queryByRole("region", { name: action.region }),
      ).not.toBeInTheDocument();
      openFromLibrary("First resume");
      await action.open();
      expect(screen.queryByText(/Late summary|Late group/)).toBeNull();
      expect(
        screen.queryByRole("region", { name: action.region }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: /^Cancel/ }),
      ).not.toBeInTheDocument();
    },
  );

  it.each(actions)(
    "keeps a pending $name answer when the same resume is reopened",
    async (action) => {
      const answer = await begin(action);
      openFromLibrary("First resume");
      await act(async () => answer());
      expect(screen.getByRole("region", { name: action.region })).toBeVisible();
    },
  );

  it.each(actions)("cancels $name and changes nothing", async (action) => {
    const answer = await begin(action);
    press(/^Cancel/);
    await screen.findByRole("button", { name: action.button });
    await act(async () => answer());
    expect(platform.cancelAiRequest).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("region", { name: action.region })).toBeNull();
    if (action.consent) {
      expect(
        screen.getByRole("checkbox", { name: action.consent }),
      ).not.toBeChecked();
      expect(
        screen.getByRole("button", { name: action.button }),
      ).toBeDisabled();
    } else {
      expect(barText()).toMatch(/^Cancelled\. Sends /);
      expect(screen.queryByText(/AI request cancelled/)).toBeNull();
    }
  });

  it("keeps a pending answer when a different resume is deleted", async () => {
    // jsdom does not implement modal dialogs.
    HTMLDialogElement.prototype.showModal ??= () => undefined;
    const answer = await begin(actions[0]);
    fireEvent.click(screen.getByRole("button", { name: /My resumes/ }));
    fireEvent.click(
      screen.getByRole("button", { name: "Delete Second resume" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Delete resume", hidden: true }),
    );
    await act(async () => answer());
    expect(screen.getByText(/ready to review/)).toBeVisible();
    press("Review");
    expect(
      screen.getByRole("region", { name: "Suggested rewrite" }),
    ).toBeVisible();
    expect(await stage("Does this say what you did?")).toHaveFocus();
    expect(screen.queryByText(/ready to review/)).toBeNull();
  });

  const withFactChecker = async () => {
    const status = await platform.aiProviderStatus();
    vi.mocked(platform.aiProviderStatus).mockResolvedValue({
      ...status,
      settings: {
        ...status.settings,
        verifierEnabled: true,
        verifierProvider: "gemini",
        verifierModel: "gemini-2.5-pro",
      },
    });
  };

  it("names every recipient on the button and says what each one gets", async () => {
    await withFactChecker();
    render(<App />);
    await openTab("Tailor & Coach");
    await screen.findByRole("button", {
      name: "Review with GitHub Copilot and Google Gemini",
    });
    expect(barText()).toContain(
      "Google Gemini gets the highlight, role and new wording to check facts.",
    );
    press("Tailor");
    expect(mainAction()).toHaveAccessibleName(
      "Polish with GitHub Copilot and Google Gemini",
    );
    fireEvent.click(screen.getByRole("radio", { name: /Length/ }));
    expect(mainAction()).toHaveAccessibleName(
      "Suggest cuts with GitHub Copilot",
    );
    expect(barText()).not.toContain("Gemini");

    await openTab("Content");
    expect(
      screen.getByRole("checkbox", { name: /Send my skills list/ }),
    ).toHaveAccessibleName(expect.not.stringContaining("Gemini"));
  });

  it("updates the button and line at once when the recipients change", async () => {
    render(<App />);
    await openCoach();
    expect(barText()).not.toContain(" gets ");
    press("AI settings");
    await act(async () =>
      fireEvent.change(screen.getByLabelText("Primary AI provider"), {
        target: { value: "ollama" },
      }),
    );
    press("Coach");
    expect(mainAction()).toHaveAccessibleName(
      "Review with your Ollama endpoint",
    );
    press("AI settings");
    const changeFactCheck = (change: () => void) => act(async () => change());
    await changeFactCheck(() => press("Second-model factual grounding check"));
    await changeFactCheck(() =>
      fireEvent.change(screen.getByLabelText("Verifier provider"), {
        target: { value: "gemini" },
      }),
    );
    press("Coach");
    expect(mainAction()).toHaveAccessibleName(
      "Review with your Ollama endpoint and Google Gemini",
    );
    expect(barText()).toContain(
      "Google Gemini gets the highlight, role and new wording to check facts.",
    );
    press("AI settings");
    await changeFactCheck(() => press("Second-model factual grounding check"));
    press("Coach");
    expect(mainAction()).toHaveAccessibleName(
      "Review with your Ollama endpoint",
    );
    expect(barText()).not.toContain(" gets ");
    expect(platform.analyzeAccomplishment).not.toHaveBeenCalled();
  });

  it("clears skill grouping consent when the recipients change", async () => {
    render(<App />);
    await openCoach();
    await openTab("Content");
    const box = () =>
      screen.getByRole("checkbox", { name: /Send my skills list/ });
    fireEvent.click(box());
    expect(box()).toBeChecked();
    await openTab("Tailor & Coach");
    press("AI settings");
    await act(async () =>
      fireEvent.change(screen.getByLabelText("Primary AI provider"), {
        target: { value: "ollama" },
      }),
    );
    await openTab("Content");
    expect(box()).not.toBeChecked();
  });
});

describe("coaching one highlight at a time", () => {
  const FIRST = "Built the onboarding flow with the research team.";
  const SECOND = "Maintained the design system for product teams.";
  const MEASURED = "Cut support tickets by 40% with clearer setup steps.";
  const WORDING = "Led the onboarding flow with the research team.";
  const REWRITE = "Built an onboarding flow that cut setup time by half.";
  const QUESTIONS = ["What changed for customers?", "What was your part?"];

  let resume: Resume;

  beforeEach(() => {
    const base = exampleResume();
    resume = {
      ...base,
      title: "First resume",
      jobDescription: "",
      experience: [
        {
          ...base.experience[0],
          role: "Designer",
          bullets: [FIRST, MEASURED, SECOND],
        },
      ],
      projects: [],
    };
    workspace.resumes = [resume];
    workspace.activeResumeId = resume.id;
    vi.mocked(platform.analyzeAccomplishment).mockImplementation(
      async (target) => ({
        target,
        action: { status: "clear", feedback: "Your action is specific." },
        project: { status: "clear", feedback: "The project is specific." },
        result: { status: "missing", feedback: "Say what changed." },
        rewrite: WORDING,
        questions: QUESTIONS,
      }),
    );
    vi.mocked(platform.refineAccomplishment).mockImplementation(
      async (target, _questions, answers) => ({
        target,
        answers,
        rewrite: REWRITE,
      }),
    );
  });

  const preview = () => screen.getByTestId("resume-preview");
  const menu = () => screen.getByLabelText("Highlight to coach");
  const choose = (bulletIndex: number) =>
    fireEvent.change(menu(), {
      target: { value: `${resume.experience[0].id}::${bulletIndex}` },
    });
  const place = () => (menu() as HTMLSelectElement).value.split("::")[1];
  const typeAnswer = (value: string, question = QUESTIONS[0]) =>
    fireEvent.change(screen.getByLabelText(question), { target: { value } });
  const answerField = () => screen.getByLabelText(QUESTIONS[0]);
  const reviewNow = async () => {
    press(/^Review (again )?with/);
    await stage("This has no result yet");
  };
  const rewriteNow = async (answer = "Setup time halved.") => {
    typeAnswer(answer);
    press(/^Rewrite with/);
    await stage("Does this say what you did?");
  };
  const wording = () =>
    screen.getByRole("region", { name: "Suggested rewrite" });
  const editHighlight = async (label: string, value: string) => {
    await openTab("Content");
    fireEvent.change(screen.getByLabelText(label), { target: { value } });
    await openTab("Tailor & Coach");
  };
  const aiCallCount = () =>
    vi.mocked(platform.analyzeAccomplishment).mock.calls.length +
    vi.mocked(platform.refineAccomplishment).mock.calls.length;
  function hold<T>() {
    let resolve: (value: T) => void = () => undefined;
    let reject: (reason: unknown) => void = () => undefined;
    const promise = new Promise<T>((yes, no) => {
      resolve = yes;
      reject = no;
    });
    return { promise, resolve, reject };
  }
  const target = (bullet: string, bulletIndex: number) => ({
    resumeId: resume.id,
    experienceId: resume.experience[0].id,
    bulletIndex,
    role: "Designer",
    bullet,
  });

  it("goes from review to rewrite to applied, with one press for each request", async () => {
    render(<App />);
    await openCoach();
    expect(place()).toBe("0");
    expect(barText()).toBe(
      "Sends this highlight and its role. What stays private",
    );
    expect(aiCallCount()).toBe(0);

    await reviewNow();
    expect(platform.analyzeAccomplishment).toHaveBeenCalledExactlyOnceWith(
      target(FIRST, 0),
      true,
    );
    expect(await stage("This has no result yet")).toHaveFocus();
    expect(screen.getByText("Result missing")).toBeVisible();
    expect(mainAction()).toBeDisabled();
    expect(barText()).toBe("Answer a question or set the tone first.");

    typeAnswer("  Setup time halved.  ");
    expect(barText()).toBe(
      "Sends this highlight, its role, your answers and their questions and the AI's current wording. What stays private",
    );
    press("Rewrite with GitHub Copilot");
    expect(await stage("Does this say what you did?")).toHaveFocus();
    expect(platform.refineAccomplishment).toHaveBeenCalledExactlyOnceWith(
      target(FIRST, 0),
      QUESTIONS,
      [{ question: QUESTIONS[0], answer: "Setup time halved." }],
      true,
      undefined,
      WORDING,
    );
    expect(wording()).toHaveTextContent(REWRITE);
    expect(
      screen.getAllByText("Not fact-checked. Read it closely.")[0],
    ).toBeVisible();
    fireEvent.click(screen.getByText("See the AI's first wording"));
    expect(
      document.querySelectorAll("#panel-copilot .button.primary:not(span)"),
    ).toHaveLength(1);
    // Marked on the live sheet, without changing the resume.
    expect(preview().querySelector(".sheet-mark del")).not.toBeNull();
    expect(preview().querySelector(".sheet-mark ins")).not.toBeNull();

    press("Use this rewrite");
    expect(await stage("Your resume is updated")).toHaveFocus();
    expect(preview()).toHaveTextContent(REWRITE);
    expect(preview()).toHaveTextContent(SECOND);
    expect(preview().querySelector("del, ins")).toBeNull();
    expect(document.querySelector(".notice")).toBeNull();
    expect(barText()).toBe("1 highlight still needs a result.");
  });

  it("moves to the next highlight without a result, and sends nothing", async () => {
    render(<App />);
    await openCoach();
    await reviewNow();
    await rewriteNow();
    press("Use this rewrite");
    const calls = aiCallCount();
    press("Go to next highlight");
    expect(place()).toBe("2");
    expect(await stage(/what would make this stronger/)).toHaveFocus();
    expect(aiCallCount()).toBe(calls);

    // The first highlight has no number, but it was handled in this session.
    await reviewNow();
    await rewriteNow();
    press("Use this rewrite");
    expect(barText()).toBe("No other highlights need a result.");
    press("Back to Content");
    await waitFor(() =>
      expect(screen.getByLabelText("Highlight 1.3")).toHaveFocus(),
    );

    // A handled jump is not repeated when Content is opened again.
    await openTab("Tailor & Coach");
    await openTab("Content");
    await act(() => new Promise((resolve) => setTimeout(resolve, 60)));
    expect(screen.getByLabelText("Highlight 1.3")).not.toHaveFocus();
  });

  it("does not offer an applied highlight again after a later edit", async () => {
    render(<App />);
    await openCoach();
    await reviewNow();
    await rewriteNow();
    press("Use this rewrite");
    await editHighlight("Highlight 1.1", "Built a much quicker setup.");
    expect(barText()).toBe("1 highlight still needs a result.");
    press("Go to next highlight");
    await reviewNow();
    await rewriteNow();
    press("Use this rewrite");
    expect(barText()).toBe("No other highlights need a result.");
    // However often it is used and undone, its first wording still needs a result.
    press("Undo");
    press("Use this rewrite");
    press("Undo");
    await openTab("Content");
    press("Undo last change");
    await openTab("Tailor & Coach");
    choose(1);
    await reviewNow();
    await rewriteNow();
    press("Use this rewrite");
    expect(barText()).toBe("1 highlight still needs a result.");
    // A double click stops at the next highlight.
    const next = screen.getByRole("button", { name: "Go to next highlight" });
    const calls = aiCallCount();
    fireEvent.click(next, { detail: 1 });
    fireEvent.click(next, { detail: 2 });
    expect(place()).toBe("2");
    expect(aiCallCount()).toBe(calls);
  });

  it("offers Undo only while the applied change is the latest one", async () => {
    render(<App />);
    await openCoach();
    await reviewNow();
    await rewriteNow();
    press("Use this rewrite");
    press("Undo");
    expect(await stage("Does this say what you did?")).toHaveFocus();
    expect(preview().querySelector(".sheet-mark")).toHaveTextContent(
      /onboarding/,
    );
    expect(screen.queryByText(/wording restored/)).toBeNull();

    press("Use this rewrite");
    press("Undo AI changes");
    expect(await stage("Does this say what you did?")).toBeVisible();
    expect(screen.getByText("Previous wording restored.")).toBeVisible();

    press("Use this rewrite");
    await editHighlight("Highlight 1.3", "Maintained tokens.");
    expect(await stage("Your resume is updated")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    // Undoing that later edit does not bring the coach's own Undo back.
    press("Undo last change");
    expect(preview()).toHaveTextContent(SECOND);
    expect(await stage("Your resume is updated")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Undo" })).toBeNull();
    expect(preview()).toHaveTextContent(REWRITE);
  });

  it("keeps answers when moving between highlights and changing the keyword", async () => {
    resume.jobDescription = "Requires GraphQL and Kubernetes.";
    render(<App />);
    await openCoach();
    await reviewNow();
    typeAnswer("Setup time halved.");
    press("Next highlight");
    expect(place()).toBe("1");
    press("Next highlight");
    expect(
      screen.getByRole("button", { name: "Next highlight" }),
    ).toHaveAttribute("aria-disabled", "true");
    press("Next highlight");
    expect(place()).toBe("2");
    fireEvent.change(
      screen.getByLabelText("Keyword from the job description"),
      { target: { value: "graphql" } },
    );
    choose(0);
    expect(answerField()).toHaveValue("Setup time halved.");
    expect(screen.getByText(/Used in your next review/)).toBeVisible();
    press("Remove target keyword graphql");
    expect(answerField()).toHaveValue("Setup time halved.");
    expect(screen.queryByText(/Target keyword/)).toBeNull();
    expect(aiCallCount()).toBe(1);
  });

  it("saves a result with the highlight that asked for it", async () => {
    const pending =
      hold<Awaited<ReturnType<typeof platform.analyzeAccomplishment>>>();
    vi.mocked(platform.analyzeAccomplishment).mockReturnValueOnce(
      pending.promise,
    );
    render(<App />);
    await openCoach();
    press(/^Review with/);
    expect(await stage("Reading your highlight")).toHaveFocus();
    expect(barText()).toBe(
      "Sent to GitHub Copilot. Nothing changes until you decide.",
    );
    expect(mainAction()).toBeNull();

    choose(2);
    expect(barText()).toBe("Still working on highlight 1 in Designer.");
    expect(mainAction()).toBeNull();
    await act(async () =>
      pending.resolve({
        target: target(FIRST, 0),
        action: { status: "clear", feedback: "Clear." },
        project: { status: "clear", feedback: "Clear." },
        result: { status: "missing", feedback: "Say what changed." },
        questions: QUESTIONS,
      }),
    );
    expect(screen.queryByText(/This has no result yet/)).toBeNull();
    const notice = screen.getByText(/ready to review/).closest(".notice");
    expect(notice).toBeVisible();
    press("Review");
    expect(place()).toBe("0");
    expect(await stage("This has no result yet")).toHaveFocus();
    expect(screen.queryByText(/ready to review/)).toBeNull();
  });

  it("cancels from another highlight and keeps earlier work", async () => {
    render(<App />);
    await openCoach();
    await reviewNow();
    typeAnswer("Setup time halved.");
    vi.mocked(platform.refineAccomplishment).mockReturnValueOnce(
      new Promise(() => undefined),
    );
    press(/^Rewrite with/);
    await stage("Writing with your answers");
    choose(2);
    press("Cancel");
    expect(platform.cancelAiRequest).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/AI request cancelled/)).toBeVisible();
    expect(barText()).toMatch(/^Sends this highlight/);
    choose(0);
    expect(answerField()).toHaveValue("Setup time halved.");
    expect(barText()).toMatch(/^Cancelled\. Sends this highlight/);
    // The message goes once its input changes.
    typeAnswer("Setup time fell by half.");
    expect(barText()).toMatch(/^Sends this highlight/);
  });

  it("keeps the review and answers when a repeat review is cancelled, even if it answers late", async () => {
    render(<App />);
    await openCoach();
    await reviewNow();
    typeAnswer("Setup time halved.");
    await editHighlight("Highlight 1.1", `${FIRST} It shipped.`);
    const late =
      hold<Awaited<ReturnType<typeof platform.analyzeAccomplishment>>>();
    vi.mocked(platform.analyzeAccomplishment).mockReturnValueOnce(late.promise);
    press(/^Review again with/);
    press("Cancel");
    await act(async () =>
      late.resolve({
        target: target(`${FIRST} It shipped.`, 0),
        action: { status: "clear", feedback: "Clear." },
        project: { status: "clear", feedback: "Clear." },
        result: { status: "missing", feedback: "Say what changed." },
        rewrite: "A late wording.",
        questions: QUESTIONS,
      }),
    );
    expect(screen.queryByText(/ready to review/)).toBeNull();
    expect(
      await stage("This highlight changed after the review"),
    ).toBeVisible();
    await editHighlight("Highlight 1.1", FIRST);
    expect(answerField()).toHaveValue("Setup time halved.");
  });

  it("finds the answers again after an edited highlight is cleared, removed and restored", async () => {
    let time = 0;
    const now = vi.spyOn(Date, "now").mockImplementation(() => (time += 5_000));
    onTestFinished(() => now.mockRestore());
    render(<App />);
    await openCoach();
    await reviewNow();
    typeAnswer("Setup time halved.");
    await editHighlight("Highlight 1.1", `${FIRST} It shipped.`);
    await editHighlight("Highlight 1.1", "");
    await openTab("Content");
    press("Remove highlight 1.1");
    const undo = () =>
      fireEvent.keyDown(document.body, { key: "z", ctrlKey: true });
    undo();
    undo();
    await openTab("Tailor & Coach");
    choose(2);
    choose(0);
    expect(
      await stage("This highlight changed after the review"),
    ).toBeVisible();
    await editHighlight("Highlight 1.1", FIRST);
    expect(answerField()).toHaveValue("Setup time halved.");
  });

  it("finds a review made after a failed one, even when the edit between them is undone", async () => {
    render(<App />);
    await openCoach();
    vi.mocked(platform.analyzeAccomplishment).mockRejectedValueOnce(
      new Error("Unexpected reply"),
    );
    press(/^Review with/);
    await screen.findByRole("alert");
    await editHighlight("Highlight 1.1", `${FIRST} It shipped.`);
    await reviewNow();
    typeAnswer("Setup time halved.");
    await editHighlight("Highlight 1.1", FIRST);
    choose(2);
    choose(0);
    expect(
      await stage("This highlight changed after the review"),
    ).toBeVisible();
    expect(
      screen.getByText("Setup time halved.", { exact: false }),
    ).toBeInTheDocument();
  });

  it("skips the questions without sending anything", async () => {
    render(<App />);
    await openCoach();
    await reviewNow();
    press("Skip questions");
    expect(await stage("Does this say what you did?")).toHaveFocus();
    expect(wording()).toHaveTextContent(WORDING);
    expect(aiCallCount()).toBe(1);
  });

  it("keeps the review and answers when a repeat review fails, and replaces them when it works", async () => {
    render(<App />);
    await openCoach();
    await reviewNow();
    typeAnswer("Setup time halved.");
    await editHighlight("Highlight 1.1", `${FIRST} It shipped.`);
    expect(
      await stage("This highlight changed after the review"),
    ).toBeVisible();
    expect(
      screen.queryByRole("button", { name: "Use this rewrite" }),
    ).toBeNull();
    expect(
      screen.getByText("Setup time halved.", { exact: false }),
    ).toBeInTheDocument();

    vi.mocked(platform.analyzeAccomplishment).mockRejectedValueOnce(
      new Error("Malformed response"),
    );
    press("Review again with GitHub Copilot");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "GitHub Copilot couldn't finish this. Nothing was changed. Your answers are kept.",
    );
    expect(
      screen.getByText("Setup time halved.", { exact: false }),
    ).toBeInTheDocument();

    const calls = aiCallCount();
    press("Try again");
    expect(aiCallCount()).toBe(calls);
    expect(mainAction()).toHaveFocus();
    await reviewNow();
    expect(answerField()).toHaveValue("");
    expect(platform.analyzeAccomplishment).toHaveBeenLastCalledWith(
      target(`${FIRST} It shipped.`, 0),
      true,
    );
  });

  it("marks a rewrite out of date when its answers change, and restores it with them", async () => {
    render(<App />);
    await openCoach();
    await reviewNow();
    await rewriteNow("Setup time halved.");
    press("Change answers");
    typeAnswer("Support calls fell.");
    press("Back to the rewrite");
    expect(
      await stage("Your answers changed after this rewrite"),
    ).toHaveFocus();
    expect(
      screen.queryByRole("button", { name: "Use this rewrite" }),
    ).toBeNull();
    expect(preview().querySelector(".sheet-mark del")).toBeNull();
    // The AI's first wording was not based on the answers, so it stays usable.
    fireEvent.click(screen.getByText("See the AI's first wording"));
    expect(
      screen.getByRole("button", { name: "Use first wording" }),
    ).toBeEnabled();
    press("Change answers");
    typeAnswer("Setup time halved.");
    press("Back to the rewrite");
    expect(
      screen.getByRole("button", { name: "Use this rewrite" }),
    ).toBeEnabled();
  });

  it("asks for a different version without putting the current one at risk", async () => {
    render(<App />);
    await openCoach();
    await reviewNow();
    await rewriteNow();
    fireEvent.click(screen.getByText("Ask for a different version"));
    expect(mainAction()).toHaveAccessibleName("Rewrite with GitHub Copilot");
    fireEvent.change(screen.getByLabelText("What should be different?"), {
      target: { value: "Shorter, please." },
    });
    expect(barText()).toContain("your feedback and the AI's current wording");
    press("Keep this rewrite");
    expect(
      screen.getByRole("button", { name: "Use this rewrite" }),
    ).toBeEnabled();

    fireEvent.click(screen.getByText("Ask for a different version"));
    expect(screen.getByLabelText("What should be different?")).toHaveValue("");
    press("Less jargon");
    vi.mocked(platform.refineAccomplishment).mockRejectedValueOnce(
      new Error("Malformed response"),
    );
    press(/^Rewrite with/);
    await screen.findByRole("alert");
    expect(wording()).toHaveTextContent(REWRITE);

    vi.mocked(platform.refineAccomplishment).mockImplementationOnce(
      async (to, _questions, answers) => ({
        target: to,
        answers,
        rewrite: "Built a shorter flow.",
      }),
    );
    press("Try again");
    press(/^Rewrite with/);
    await waitFor(() =>
      expect(wording()).toHaveTextContent("Built a shorter flow."),
    );
    expect(platform.refineAccomplishment).toHaveBeenLastCalledWith(
      target(FIRST, 0),
      QUESTIONS,
      [{ question: QUESTIONS[0], answer: "Setup time halved." }],
      true,
      "Make it less jargony and more accessible for hiring managers and recruiters.",
      REWRITE,
    );
    press("Use this rewrite");
    expect(preview()).toHaveTextContent("Built a shorter flow.");
  });

  it("goes straight to the wording when there is nothing to ask", async () => {
    vi.mocked(platform.analyzeAccomplishment).mockImplementationOnce(
      async (to) => ({
        target: to,
        action: { status: "clear", feedback: "Clear." },
        project: { status: "clear", feedback: "Clear." },
        result: { status: "clear", feedback: "Clear." },
        rewrite: WORDING,
        questions: [],
      }),
    );
    render(<App />);
    await openCoach();
    press(/^Review with/);
    await stage("Does this say what you did?");
    press("Use this rewrite");
    expect(preview()).toHaveTextContent(WORDING);
  });

  it("asks for tone when there is neither a question nor usable wording", async () => {
    vi.mocked(platform.analyzeAccomplishment).mockImplementationOnce(
      async (to) => ({
        target: to,
        action: { status: "clear", feedback: "Clear." },
        project: { status: "clear", feedback: "Clear." },
        result: { status: "clear", feedback: "Clear." },
        rewrite: FIRST,
        questions: [],
      }),
    );
    render(<App />);
    await openCoach();
    press(/^Review with/);
    await stage("This highlight is clear");
    expect(screen.queryByRole("button", { name: "Skip questions" })).toBeNull();
    expect(screen.getByLabelText("How should the rewrite read?")).toBeVisible();
    fireEvent.change(screen.getByLabelText("How should the rewrite read?"), {
      target: { value: "Plainer." },
    });
    press(/^Rewrite with/);
    await stage("Does this say what you did?");
    expect(platform.refineAccomplishment).toHaveBeenCalledWith(
      target(FIRST, 0),
      [],
      [],
      true,
      "Plainer.",
      FIRST,
    );
  });

  it("follows a highlight that moves, and never shows its review on a neighbor", async () => {
    render(<App />);
    await openCoach();
    await reviewNow();
    typeAnswer("Setup time halved.");
    await openTab("Content");
    press("Move highlight 1.1 down");
    await openTab("Tailor & Coach");
    expect(place()).toBe("1");
    expect(answerField()).toHaveValue("Setup time halved.");
    choose(0);
    expect(await stage(/what would make this stronger/)).toBeVisible();
    choose(1);
    press(/^Rewrite with/);
    await stage("Does this say what you did?");
    press("Use this rewrite");
    expect(
      [...preview().querySelectorAll("li")].map((item) => item.textContent),
    ).toEqual([MEASURED, REWRITE, SECOND]);
  });

  it("starts clean when a highlight is removed, and finds its review after Undo", async () => {
    render(<App />);
    await openCoach();
    await reviewNow();
    typeAnswer("Setup time halved.");
    await openTab("Content");
    press("Remove highlight 1.1");
    await openTab("Tailor & Coach");
    expect(await stage(/what would make this stronger/)).toBeVisible();
    press("Undo last change");
    choose(0);
    expect(answerField()).toHaveValue("Setup time halved.");
  });

  it("keeps an open review out of date in another resume, and current on return", async () => {
    const other: Resume = {
      ...exampleResume(),
      title: "Second resume",
      jobDescription: "",
    };
    workspace.resumes = [resume, other];
    render(<App />);
    await openCoach();
    await reviewNow();
    await rewriteNow();
    press("Second resume");
    expect(await stage("This review is for “First resume”")).toBeVisible();
    expect(screen.getByText(REWRITE)).toBeVisible();
    expect(preview()).not.toHaveTextContent(REWRITE);
    expect(screen.queryByRole("button", { name: /^(Use|Rewrite)/ })).toBeNull();
    press("First resume");
    expect(
      screen.getByRole("button", { name: "Use this rewrite" }),
    ).toBeEnabled();

    press("Second resume");
    const calls = aiCallCount();
    press("Coach the open resume");
    expect(await stage(/what would make this stronger/)).toHaveFocus();
    expect(aiCallCount()).toBe(calls);
    press("First resume");
    choose(0);
    expect(
      screen.getByRole("button", { name: "Use this rewrite" }),
    ).toBeEnabled();
  });

  it("keeps reviews when a copy is made, and forgets them with their resume", async () => {
    // jsdom does not implement modal dialogs.
    HTMLDialogElement.prototype.showModal ??= () => undefined;
    render(<App />);
    await openCoach();
    await reviewNow();
    typeAnswer("Setup time halved.");
    press("Document actions");
    fireEvent.click(screen.getByText(/Duplicate/));
    await openTab("Tailor & Coach");
    expect(await stage(/what would make this stronger/)).toBeVisible();
    press("First resume");
    expect(place()).toBe("0");
    expect(answerField()).toHaveValue("Setup time halved.");

    const pending =
      hold<Awaited<ReturnType<typeof platform.refineAccomplishment>>>();
    vi.mocked(platform.refineAccomplishment).mockReturnValueOnce(
      pending.promise,
    );
    press(/^Rewrite with/);
    press(/My resumes/);
    fireEvent.click(
      screen.getByRole("button", { name: "Delete First resume" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Delete resume", hidden: true }),
    );
    await act(async () =>
      pending.resolve({ target: target(FIRST, 0), answers: [], rewrite: "x" }),
    );
    expect(screen.queryByText(/ready to review/)).toBeNull();
    await openFirstCard();
    expect(await stage(/what would make this stronger/)).toBeVisible();

    async function openFirstCard() {
      const card = screen
        .getAllByRole("button", { name: /First resume \(copy\)/ })
        .find((button) => button.classList.contains("library-card-open"));
      fireEvent.click(card as HTMLElement);
      await openTab("Tailor & Coach");
    }
  });

  it("drops an answer for a resume deleted after switching away from it", async () => {
    // jsdom does not implement modal dialogs.
    HTMLDialogElement.prototype.showModal ??= () => undefined;
    workspace.resumes = [
      resume,
      { ...exampleResume(), title: "Second resume", jobDescription: "" },
    ];
    const pending =
      hold<Awaited<ReturnType<typeof platform.refineAccomplishment>>>();
    vi.mocked(platform.refineAccomplishment).mockReturnValueOnce(
      pending.promise,
    );
    render(<App />);
    await openCoach();
    await reviewNow();
    typeAnswer("Setup time halved.");
    press(/^Rewrite with/);
    press("Second resume");
    press(/My resumes/);
    fireEvent.click(
      screen.getByRole("button", { name: "Delete First resume" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Delete resume", hidden: true }),
    );
    await act(async () =>
      pending.resolve({ target: target(FIRST, 0), answers: [], rewrite: "x" }),
    );
    expect(screen.queryByText(/ready to review/)).toBeNull();
    press("Second resume");
    await openTab("Tailor & Coach");
    expect(await stage(/what would make this stronger/)).toBeVisible();
    expect(screen.queryByText(/First resume/)).toBeNull();
  });

  it("shortens in one request, apart from any review of the same highlight", async () => {
    const long =
      `${FIRST} ${"It covered every step of account setup. ".repeat(6)}`.trim();
    resume.experience[0].bullets[0] = long;
    vi.mocked(platform.refineAccomplishment).mockImplementation(
      async (to, _questions, answers) => ({
        target: to,
        answers,
        rewrite: long.slice(0, 240),
      }),
    );
    render(<App />);
    await openCoach();
    await reviewNow();
    typeAnswer("Setup time halved.");
    const tone = () => screen.getByLabelText("How should the rewrite read?");
    fireEvent.change(tone(), { target: { value: "Plain words." } });
    await openTab("Content");
    press("Shorten (≤220), highlight 1.1");
    expect(await stage("Shorten to 220 characters or less")).toHaveFocus();
    expect(barText()).toMatch(/a request to shorten it\. What stays private$/);
    press("Shorten with GitHub Copilot");
    await stage("Does this say what you did?");
    expect(platform.refineAccomplishment).toHaveBeenCalledExactlyOnceWith(
      target(long, 0),
      [],
      [],
      true,
      "Shorten to under 220 characters (1–2 lines) while keeping the core action and metrics.",
      undefined,
    );
    expect(platform.analyzeAccomplishment).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/^Still \d+ characters\.$/)).toBeVisible();

    press("Shorten again");
    expect(barText()).toContain("plus the current short version");
    expect(platform.refineAccomplishment).toHaveBeenCalledTimes(1);
    vi.mocked(platform.refineAccomplishment).mockImplementationOnce(
      async (to, _questions, answers) => ({
        target: to,
        answers,
        rewrite: "Built onboarding.",
      }),
    );
    press("Shorten again with GitHub Copilot");
    await screen.findByText("17 of 220 characters");
    expect(platform.refineAccomplishment).toHaveBeenLastCalledWith(
      target(long, 0),
      [],
      [],
      true,
      expect.any(String),
      long.slice(0, 240).trim(),
    );

    press("Get a full review instead");
    expect(answerField()).toHaveValue("Setup time halved.");
    expect(tone()).toHaveValue("Plain words.");
    typeAnswer("Changed meanwhile.");
    await openTab("Content");
    press("Shorten (≤220), highlight 1.1");
    await editHighlight("Highlight 1.1", `${long} Later edit.`);
    expect(
      await stage("This highlight changed after it was shortened"),
    ).toBeVisible();
    // Plain text has nothing to Tab to, so the step takes focus for scrolling.
    expect(screen.getByRole("group", { name: "This step" })).toHaveAttribute(
      "tabindex",
      "0",
    );
    expect(screen.queryByRole("button", { name: /^Use/ })).toBeNull();
    await editHighlight("Highlight 1.1", long);
    press("Use this rewrite");
    expect(preview()).toHaveTextContent("Built onboarding.");
    expect(aiCallCount()).toBe(3);
  });

  it.each([
    {
      error: "GitHub Copilot is not logged in. Run /login.",
      message: "GitHub Copilot isn't signed in. Nothing was changed.",
      main: "Sign in to GitHub",
      others: ["Try again", "Details"],
    },
    {
      error: "GitHub Copilot request timed out after 180 seconds",
      message: "GitHub Copilot took too long. Nothing was changed.",
      main: "Try again",
      others: ["Details"],
    },
    {
      error: `Unexpected reply: ${"x".repeat(600)}`,
      message: "GitHub Copilot couldn't finish this. Nothing was changed.",
      main: "Try again",
      others: ["AI settings", "Details"],
    },
  ])("explains a failure and offers a next step: $main", async (row) => {
    vi.mocked(platform.analyzeAccomplishment).mockRejectedValueOnce(row.error);
    render(<App />);
    await openCoach();
    press(/^Review with/);
    expect(await screen.findByRole("alert")).toHaveTextContent(row.message);
    expect(mainAction()).toHaveAccessibleName(row.main);
    expect(
      [...actionBar().querySelectorAll(".coach-bar-others button")].map(
        (button) => button.textContent,
      ),
    ).toEqual(row.others);
    press("Details");
    const details = screen.getByRole("region", { name: "Details" });
    expect(details).toHaveTextContent(row.error);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(screen.queryByRole("region", { name: "Details" })).toBeNull();
    expect(screen.getByRole("button", { name: "Details" })).toHaveFocus();
    press("Try again");
    expect(mainAction()).toHaveAccessibleName(/^Review with/);
    expect(platform.analyzeAccomplishment).toHaveBeenCalledTimes(1);
  });

  it("signs in from the failure, then waits for another press to send", async () => {
    const signIn = [hold<void>(), hold<void>()];
    vi.mocked(platform.loginToCopilot)
      .mockReturnValueOnce(signIn[0].promise)
      .mockReturnValueOnce(signIn[1].promise);
    vi.mocked(platform.analyzeAccomplishment).mockRejectedValueOnce(
      new Error("Copilot is not signed in"),
    );
    render(<App />);
    await openCoach();
    press(/^Review with/);
    await screen.findByRole("alert");
    press("Sign in to GitHub");
    expect(barText()).toBe("Waiting for GitHub sign-in…");
    press("Cancel");
    await waitFor(() =>
      expect(barText()).toMatch(/isn't signed in\. Nothing was changed\.$/),
    );
    press("Sign in to GitHub");
    await act(async () => signIn[1].resolve());
    expect(barText()).toMatch(/^Sends this highlight/);
    expect(platform.analyzeAccomplishment).toHaveBeenCalledTimes(1);
  });

  it("does not blame a newly chosen provider for an earlier failure", async () => {
    vi.mocked(platform.analyzeAccomplishment).mockRejectedValueOnce(
      new Error("Unexpected reply"),
    );
    render(<App />);
    await openCoach();
    press(/^Review with/);
    await screen.findByRole("alert");
    // The failure offers it as a next step, beside the one in the header.
    fireEvent.click(screen.getAllByRole("button", { name: "AI settings" })[1]);
    await act(async () =>
      fireEvent.change(screen.getByLabelText("Primary AI provider"), {
        target: { value: "ollama" },
      }),
    );
    press("Coach");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(mainAction()).toHaveAccessibleName(
      "Review with your Ollama endpoint",
    );
    expect(aiCallCount()).toBe(1);
  });

  it("keeps an unrelated notice when a result opens in place, and drops one with nothing to open", async () => {
    // jsdom does not implement modal dialogs.
    HTMLDialogElement.prototype.showModal ??= () => undefined;
    workspace.resumes = [
      resume,
      { ...exampleResume(), title: "Second resume", jobDescription: "" },
    ];
    render(<App />);
    await openCoach();
    press("Document actions");
    fireEvent.click(screen.getByText(/to Career Library/i));
    const saved = () => screen.queryByText(/Synced current resume items/);
    expect(saved()).toBeVisible();
    await reviewNow();
    expect(saved()).toBeVisible();

    typeAnswer("Setup time halved.");
    press(/^Rewrite with/);
    choose(2);
    expect(await screen.findByText(/ready to review/)).toBeVisible();
    press(/My resumes/);
    fireEvent.click(
      screen.getByRole("button", { name: "Delete First resume" }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Delete resume", hidden: true }),
    );
    expect(screen.queryByText(/ready to review/)).toBeNull();
  });

  it("keeps one result's notice when a different request works", async () => {
    vi.mocked(platform.generateResume).mockImplementationOnce(
      async (source) => ({
        summary: "A stronger summary.",
        experience: source.experience.map(({ id, bullets }) => ({
          id,
          bullets,
        })),
        notes: [],
      }),
    );
    render(<App />);
    await openCoach();
    press(/^Review with/);
    choose(2);
    const ready = () => screen.queryByText(/Your highlight is ready to review/);
    await waitFor(() => expect(ready()).toBeVisible());
    await openTailor("Whole resume");
    press("Polish with GitHub Copilot");
    await stage("Does this say what you did?");
    expect(ready()).toBeVisible();
    press("Review");
    expect(await stage("This has no result yet")).toHaveFocus();
    expect(ready()).toBeNull();
  });

  describe("a failure whose request would now differ", () => {
    const failed = () => within(actionBar()).queryByRole("alert");

    it("leaves every highlight's bar when the keyword changes", async () => {
      workspace.resumes[0].jobDescription = "Kubernetes and Terraform.";
      vi.mocked(platform.analyzeAccomplishment).mockRejectedValueOnce(
        new Error("The model is busy"),
      );
      render(<App />);
      await openCoach();
      press(/^Review with/);
      await waitFor(() => expect(failed()).toBeVisible());
      choose(2);
      await openTailor();
      fireEvent.click(
        screen.getAllByRole("button", { name: /^Coach a highlight for/ })[0],
      );
      choose(0);
      expect(failed()).toBeNull();
      expect(barText()).toContain("your target keyword");
      expect(mainAction()).toHaveAccessibleName(/^Review with/);
    });

    it("leaves the bar when switching resumes clears the keyword", async () => {
      workspace.resumes = [
        { ...resume, jobDescription: "Kubernetes and Terraform." },
        { ...exampleResume(), title: "Second resume", jobDescription: "" },
      ];
      render(<App />);
      await openCoach();
      await openTailor();
      fireEvent.click(
        screen.getAllByRole("button", { name: /^Coach a highlight for/ })[0],
      );
      choose(0);
      vi.mocked(platform.analyzeAccomplishment).mockRejectedValueOnce(
        new Error("The model is busy"),
      );
      press(/^Review with/);
      await waitFor(() => expect(failed()).toBeVisible());
      press("Second resume");
      press(resume.title);
      await openTab("Tailor & Coach");
      choose(0);
      expect(failed()).toBeNull();
      expect(barText()).not.toContain("your target keyword");
    });

    it("gives way to a new review once the highlight is edited", async () => {
      render(<App />);
      await openCoach();
      await reviewNow();
      typeAnswer("Setup time halved.");
      vi.mocked(platform.refineAccomplishment).mockRejectedValueOnce(
        new Error("The model is busy"),
      );
      press(/^Rewrite with/);
      await waitFor(() => expect(failed()).toBeVisible());
      await editHighlight("Highlight 1.2", "Another highlight, edited.");
      expect(failed()).toBeVisible();
      await editHighlight("Highlight 1.1", "Edited in Content.");
      expect(failed()).toBeNull();
      expect(mainAction()).toHaveAccessibleName(/^Review again with/);
    });

    it("gives way to a new request once the resume is edited", async () => {
      vi.mocked(platform.generateResume).mockRejectedValueOnce(
        new Error("The model is busy"),
      );
      render(<App />);
      await openTailor("Whole resume");
      await waitFor(() => expect(mainAction()).toBeEnabled());
      press("Polish with GitHub Copilot");
      await waitFor(() => expect(failed()).toBeVisible());
      await editHighlight("Highlight 1.1", "Edited in Content.");
      expect(failed()).toBeNull();
      expect(mainAction()).toHaveAccessibleName("Polish with GitHub Copilot");
    });

    it("keeps its notice while the person types", async () => {
      const review =
        hold<Awaited<ReturnType<typeof platform.analyzeAccomplishment>>>();
      vi.mocked(platform.analyzeAccomplishment).mockReturnValueOnce(
        review.promise,
      );
      render(<App />);
      await openCoach();
      press(/^Review with/);
      await openTab("Content");
      await act(async () => review.reject(new Error("The model is busy")));
      expect(screen.getByRole("alert")).toBeVisible();
      fireEvent.change(screen.getByLabelText("Highlight 1.1"), {
        target: { value: "Typing on." },
      });
      expect(screen.getByRole("alert")).toBeVisible();
    });
  });

  it("does not go back again on the second half of a double click", async () => {
    render(<App />);
    await openCoach();
    await reviewNow();
    const link = screen.getByRole("button", { name: "Skip questions" });
    fireEvent.click(link, { detail: 1 });
    await stage("Does this say what you did?");
    fireEvent.click(screen.getByRole("button", { name: "Change answers" }), {
      detail: 2,
    });
    expect(await stage("Does this say what you did?")).toBeVisible();
  });

  it("says it is checking the provider until its status arrives", async () => {
    const status = await platform.aiProviderStatus();
    const loading = hold<typeof status>();
    vi.mocked(platform.aiProviderStatus).mockReturnValueOnce(loading.promise);
    render(<App />);
    await openTab("Tailor & Coach");
    await waitFor(() => expect(barText()).toBe("Checking GitHub Copilot…"));
    expect(screen.queryByRole("button", { name: /^Review with/ })).toBeNull();
    await act(async () => loading.resolve(status));
    expect(mainAction()).toHaveAccessibleName("Review with GitHub Copilot");
    expect(mainAction()).toBeEnabled();
  });

  describe("a failed request on another screen", () => {
    const alert = () => screen.queryByRole("alert");
    /** Leaves a failed Tailor request behind, with Coach open. */
    const failTailoring = async () => {
      const tailoring =
        hold<Awaited<ReturnType<typeof platform.generateResume>>>();
      vi.mocked(platform.generateResume).mockReturnValueOnce(tailoring.promise);
      render(<App />);
      await openTailor("Whole resume");
      await waitFor(() => expect(mainAction()).toBeEnabled());
      press("Polish with GitHub Copilot");
      press("Coach");
      await act(async () => tailoring.reject(new Error("The model is busy")));
      expect(alert()).toHaveTextContent("Nothing was changed.");
    };

    it("stays reported when a different request works", async () => {
      await failTailoring();
      await reviewNow();
      expect(alert()).toHaveTextContent("Nothing was changed.");
      press("Review");
      expect(document.querySelector(".notice")).toBeNull();
      expect(actionBar()).toContainElement(alert());
    });

    it("stays reported while another request takes its place on the bar", async () => {
      await failTailoring();
      const review =
        hold<Awaited<ReturnType<typeof platform.analyzeAccomplishment>>>();
      vi.mocked(platform.analyzeAccomplishment).mockReturnValueOnce(
        review.promise,
      );
      press(/^Review with/);
      press("Tailor");
      expect(barText()).toContain("Still working on");
      expect(alert()).toHaveTextContent("Nothing was changed.");
      await act(async () => review.reject(new Error("The model is busy")));
      // The bar shows Tailor's failure now, so only Coach's needs a notice.
      expect(actionBar()).toHaveTextContent("Nothing was changed.");
      expect(document.querySelectorAll(".notice")).toHaveLength(1);
      press("Review");
      expect(document.querySelector(".notice")).toBeNull();
      expect(actionBar()).toHaveTextContent("Nothing was changed.");
    });
  });

  it("shows the fact check of the first wording beside its own button", async () => {
    vi.mocked(platform.analyzeAccomplishment).mockImplementationOnce(
      async (to) => ({
        target: to,
        action: { status: "clear", feedback: "Clear." },
        project: { status: "clear", feedback: "Clear." },
        result: { status: "missing", feedback: "Say what changed." },
        rewrite: WORDING,
        questions: QUESTIONS,
        verification: {
          provider: "copilot",
          model: "checker",
          items: [
            {
              key: "rewrite",
              status: "unsupported",
              note: "You never said you led it.",
            },
          ],
        },
      }),
    );
    vi.mocked(platform.refineAccomplishment).mockImplementationOnce(
      async (to, _questions, answers) => ({
        target: to,
        answers,
        rewrite: REWRITE,
        verificationWarning: "The rewrite could not be checked.",
      }),
    );
    render(<App />);
    await openCoach();
    await reviewNow();
    await rewriteNow();
    expect(screen.getByText("The rewrite could not be checked.")).toBeVisible();
    const summary = screen.getByText("See the AI's first wording");
    fireEvent.click(summary);
    const first = summary.closest("details") as HTMLDetailsElement;
    expect(within(first).getByText("Not in your facts")).toBeVisible();
    expect(first).toHaveTextContent("You never said you led it.");
  });

  it("says what to do for a keyword, whatever stage is open", async () => {
    resume.jobDescription = "Requires GraphQL.";
    render(<App />);
    await openCoach();
    await reviewNow();
    await rewriteNow();
    await openTailor("Whole resume");
    fireEvent.click(screen.getByLabelText("Coach a highlight for graphql"));
    expect(menu()).toHaveFocus();
    expect(
      screen.getByText("Choose a highlight where you used graphql."),
    ).toBeVisible();
    choose(2);
    expect(screen.queryByText(/Choose a highlight where/)).toBeNull();
    expect(barText()).toContain("and your target keyword");
  });

  it("does not let a second press on Cancel undo or discard anything", async () => {
    let now = 0;
    pressClock.now = () => now;
    const later = () => (now += 1_000);
    render(<App />);
    await openCoach();
    later();
    await reviewNow();
    typeAnswer("Setup time halved.");
    later();
    press(/^Rewrite with/);
    await stage("Does this say what you did?");
    later();
    press("Use this rewrite");
    await stage("Your resume is updated");

    vi.mocked(platform.generateResume).mockReturnValueOnce(
      new Promise(() => undefined),
    );
    await openTailor("Whole resume");
    later();
    press("Polish with GitHub Copilot");
    press("Coach");
    press("Cancel");
    press("Undo");
    expect(preview()).toHaveTextContent(REWRITE);
    later();
    press("Undo");
    expect(preview()).toHaveTextContent(FIRST.slice(-24));
    expect(await stage("Does this say what you did?")).toBeVisible();
  });

  it("does not let a second press on Cancel delete a typed request", async () => {
    let now = 0;
    pressClock.now = () => now;
    const later = () => (now += 1_000);
    render(<App />);
    await openCoach();
    later();
    await reviewNow();
    typeAnswer("Setup time halved.");
    later();
    press(/^Rewrite with/);
    await stage("Does this say what you did?");
    fireEvent.click(screen.getByText("Ask for a different version"));
    const request = () => screen.getByLabelText("What should be different?");
    fireEvent.change(request(), { target: { value: "Shorter, please." } });
    vi.mocked(platform.refineAccomplishment).mockReturnValueOnce(
      new Promise(() => undefined),
    );
    later();
    press(/^Rewrite with/);
    press("Cancel");
    press("Keep this rewrite");
    expect(request()).toHaveValue("Shorter, please.");
    later();
    press("Keep this rewrite");
    expect(screen.queryByLabelText("What should be different?")).toBeNull();
  });

  it("starts the first wording's guard when its section opens", async () => {
    let now = 0;
    pressClock.now = () => now;
    const later = () => (now += 1_000);
    render(<App />);
    await openCoach();
    later();
    await reviewNow();
    typeAnswer("Setup time halved.");
    later();
    press(/^Rewrite with/);
    await stage("Does this say what you did?");
    later();
    fireEvent.click(screen.getByText("See the AI's first wording"));
    press("Use first wording");
    expect(await stage("Does this say what you did?")).toBeVisible();
    later();
    press("Use first wording");
    expect(await stage("Your resume is updated")).toBeVisible();
    expect(preview()).toHaveTextContent(WORDING);
  });

  it("keeps a typed request when the first wording is used and undone", async () => {
    render(<App />);
    await openCoach();
    await reviewNow();
    await rewriteNow();
    fireEvent.click(screen.getByText("Ask for a different version"));
    const request = () => screen.getByLabelText("What should be different?");
    fireEvent.change(request(), { target: { value: "Shorter, please." } });
    fireEvent.click(screen.getByText("See the AI's first wording"));
    press("Use first wording");
    await stage("Your resume is updated");
    press("Undo");
    await stage("Does this say what you did?");
    expect(request()).toHaveValue("Shorter, please.");
  });

  it("offers Review only when there is something to open", async () => {
    const pending =
      hold<Awaited<ReturnType<typeof platform.analyzeAccomplishment>>>();
    vi.mocked(platform.analyzeAccomplishment).mockReturnValueOnce(
      pending.promise,
    );
    render(<App />);
    await openCoach();
    press(/^Review with/);
    await openTab("Content");
    press("Remove highlight 1.1");
    await act(async () =>
      pending.resolve({
        target: target(FIRST, 0),
        action: { status: "clear", feedback: "Clear." },
        project: { status: "clear", feedback: "Clear." },
        result: { status: "missing", feedback: "Say what changed." },
        rewrite: WORDING,
        questions: QUESTIONS,
      }),
    );
    expect(screen.queryByText(/ready to review/)).toBeNull();
    // The review is kept, in case the highlight comes back.
    press("Undo last change");
    await openTab("Tailor & Coach");
    choose(0);
    expect(await stage("This has no result yet")).toBeVisible();
  });

  it("keeps an error about a highlight edited meanwhile, without a Review that leads elsewhere", async () => {
    const pending =
      hold<Awaited<ReturnType<typeof platform.analyzeAccomplishment>>>();
    vi.mocked(platform.analyzeAccomplishment).mockReturnValueOnce(
      pending.promise,
    );
    render(<App />);
    await openCoach();
    press(/^Review with/);
    await openTab("Content");
    fireEvent.change(screen.getByLabelText("Highlight 1.1"), {
      target: { value: "Built something else." },
    });
    await act(async () => pending.reject(new Error("Unexpected reply")));
    expect(screen.getByRole("alert")).toHaveTextContent(/couldn't finish/);
    expect(screen.queryByRole("button", { name: "Review" })).toBeNull();
    press("Dismiss notification");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says a request was cancelled after its highlight was removed", async () => {
    vi.mocked(platform.analyzeAccomplishment).mockReturnValueOnce(
      new Promise(() => undefined),
    );
    render(<App />);
    await openCoach();
    press(/^Review with/);
    await openTab("Content");
    press("Remove highlight 1.1");
    await act(async () => press("Cancel request"));
    expect(screen.getByText(/AI request cancelled/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Review" })).toBeNull();
  });

  it("drops an old sign-in error once sign-in works", async () => {
    const pending =
      hold<Awaited<ReturnType<typeof platform.analyzeAccomplishment>>>();
    vi.mocked(platform.analyzeAccomplishment).mockReturnValueOnce(
      pending.promise,
    );
    vi.mocked(platform.loginToCopilot).mockResolvedValueOnce(undefined);
    render(<App />);
    await openCoach();
    press(/^Review with/);
    press("AI settings");
    await act(async () =>
      pending.reject(new Error("Copilot is not signed in")),
    );
    expect(screen.getByRole("alert")).toHaveTextContent(/isn't signed in/);
    await act(async () => press("Sign in with GitHub"));
    expect(screen.getByText(/sign-in completed/)).toBeVisible();
    press("Dismiss notification");
    expect(screen.queryByText(/isn't signed in/)).toBeNull();
  });

  it("says why skills cannot be grouped while another request runs", async () => {
    vi.mocked(platform.analyzeAccomplishment).mockReturnValueOnce(
      new Promise(() => undefined),
    );
    render(<App />);
    await openCoach();
    press(/^Review with/);
    await openTab("Content");
    fireEvent.click(screen.getByLabelText(/Send my skills list/));
    press("Auto-group skills with AI");
    expect(screen.getByRole("alert")).toHaveTextContent(
      /Another AI request is still running/,
    );
    expect(platform.generateSkillGroups).not.toHaveBeenCalled();
  });

  /** Imports a file and starts its AI cleanup, leaving the dialog open. */
  const startImportCleanup = async () => {
    // jsdom does not implement modal dialogs.
    HTMLDialogElement.prototype.showModal ??= () => undefined;
    const actual =
      await vi.importActual<typeof import("./resumeImport")>("./resumeImport");
    onTestFinished(() => {
      vi.doUnmock("./resumeImport");
    });
    vi.doMock("./resumeImport", () => ({
      ...actual,
      importResumeFile: async () =>
        actual.parseResumeLinesToDraft(
          ["Sam Sample", "Skills"],
          "a.docx",
          "docx",
        ),
    }));
    fireEvent.change(screen.getByLabelText("Import PDF or DOCX resume"), {
      target: { files: [new File(["x"], "a.docx")] },
    });
    const dialog = (await screen.findByText("Review imported resume")).closest(
      "dialog",
    ) as HTMLElement;
    fireEvent.click(within(dialog).getByRole("checkbox", { hidden: true }));
    fireEvent.click(
      within(dialog).getByRole("button", {
        name: "Clean up structure with AI",
        hidden: true,
      }),
    );
    return dialog;
  };

  it("offers Cancel, not Undo or Send, while an import is cleaned up", async () => {
    vi.mocked(platform.structureImportedResume).mockReturnValueOnce(
      new Promise(() => undefined),
    );
    render(<App />);
    await openCoach();
    await reviewNow();
    press("Skip questions");
    press("Use this rewrite");
    const inBar = (name: string) =>
      within(actionBar()).queryByRole("button", { name });
    await waitFor(() => expect(inBar("Undo")).toBeVisible());
    // Escape closes the dialog while the cleanup goes on.
    fireEvent(await startImportCleanup(), new Event("cancel"));
    await waitFor(() =>
      expect(barText()).toBe("Still cleaning up your imported resume."),
    );
    expect(inBar("Undo")).toBeNull();
    openTailor();
    await waitFor(() =>
      expect(barText()).toBe("Still cleaning up your imported resume."),
    );
    press("Cancel");
    expect(platform.cancelAiRequest).toHaveBeenCalledTimes(1);
    expect(barText()).toMatch(/^Sends /);
  });

  it("names a running review correctly while an import is cleaned up", async () => {
    vi.mocked(platform.analyzeAccomplishment).mockReturnValueOnce(
      new Promise(() => undefined),
    );
    vi.mocked(platform.structureImportedResume).mockReturnValueOnce(
      new Promise(() => undefined),
    );
    render(<App />);
    await openCoach();
    press(/^Review with/);
    await stage("Reading your highlight");
    await startImportCleanup();
    expect(await stage("Reading your highlight")).toBeInTheDocument();
  });

  it("keeps Cancel, not Send, when import cleanup ends before skill grouping", async () => {
    const grouping =
      hold<Awaited<ReturnType<typeof platform.generateSkillGroups>>>();
    vi.mocked(platform.generateSkillGroups).mockReturnValueOnce(
      grouping.promise,
    );
    vi.mocked(platform.structureImportedResume).mockRejectedValueOnce(
      new Error("Too long to clean up"),
    );
    render(<App />);
    await screen.findByLabelText("Full name");
    fireEvent.click(screen.getByLabelText(/Send my skills list/));
    press("Auto-group skills with AI");
    const dialog = await startImportCleanup();
    await screen.findByText(/Too long to clean up/);
    fireEvent.click(
      within(dialog).getByRole("button", { name: "Cancel", hidden: true }),
    );
    await openTab("Tailor & Coach");
    expect(barText()).toBe("Still grouping your skills.");
    expect(
      within(actionBar()).getByRole("button", { name: "Cancel" }),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Review with/ })).toBeNull();
    await act(async () =>
      grouping.resolve({
        groups: [{ category: "Craft", items: ["Figma"] }],
        formattingSuggestions: [],
        relevanceFeedback: [],
        notes: [],
      }),
    );
    expect(mainAction()).toHaveAccessibleName("Review with GitHub Copilot");
  });

  it("does not scroll the stage when sign-in starts or ends", async () => {
    const signIn = hold<void>();
    vi.mocked(platform.loginToCopilot).mockReturnValueOnce(signIn.promise);
    render(<App />);
    await openCoach();
    await reviewNow();
    typeAnswer("Setup time halved.");
    vi.mocked(platform.refineAccomplishment).mockRejectedValueOnce(
      new Error("Copilot is not signed in"),
    );
    press(/^Rewrite with/);
    await screen.findByRole("alert");
    const body = document.querySelector(".coach-body") as HTMLElement;
    body.scrollTop = 120;
    press("Sign in to GitHub");
    expect(body.scrollTop).toBe(120);
    screen.getByLabelText(QUESTIONS[1]).focus();
    await act(async () => signIn.resolve());
    expect(body.scrollTop).toBe(120);
    expect(screen.getByLabelText(QUESTIONS[1])).toHaveFocus();
  });

  it("keeps a review with its highlight through edits made while it runs", async () => {
    const pending =
      hold<Awaited<ReturnType<typeof platform.analyzeAccomplishment>>>();
    vi.mocked(platform.analyzeAccomplishment).mockReturnValueOnce(
      pending.promise,
    );
    render(<App />);
    await openCoach();
    press(/^Review with/);
    await openTab("Content");
    press("Move highlight 1.1 down");
    await act(async () =>
      pending.resolve({
        target: target(FIRST, 0),
        action: { status: "clear", feedback: "Clear." },
        project: { status: "clear", feedback: "Clear." },
        result: { status: "missing", feedback: "Say what changed." },
        rewrite: WORDING,
        questions: QUESTIONS,
      }),
    );
    await editHighlight("Highlight 1.2", `${FIRST} It shipped.`);
    expect(place()).toBe("1");
    expect(
      await stage("This highlight changed after the review"),
    ).toBeVisible();
    choose(0);
    expect(await stage(/what would make this stronger/)).toBeVisible();
  });

  it("does not give a removed highlight's review to its neighbor", async () => {
    render(<App />);
    await openCoach();
    await reviewNow();
    typeAnswer("Setup time halved.");
    await openTab("Content");
    // The two presses count as one change only when they are close together.
    const now = vi.spyOn(Date, "now").mockReturnValue(Date.now());
    onTestFinished(() => now.mockRestore());
    press("Remove highlight 1.1");
    press("Add highlight");
    now.mockRestore();
    await openTab("Tailor & Coach");
    choose(0);
    expect(await stage(/what would make this stronger/)).toBeVisible();
    // Removing and adding straight after is one step to undo.
    press("Undo last change");
    choose(0);
    expect(answerField()).toHaveValue("Setup time halved.");
  });

  it("does not send when Enter is pressed in a text field", async () => {
    render(<App />);
    await openCoach();
    await reviewNow();
    typeAnswer("Setup time halved.");
    const tone = screen.getByLabelText("How should the rewrite read?");
    fireEvent.change(tone, { target: { value: "Plainer." } });
    for (const field of [answerField(), tone]) {
      fireEvent.keyDown(field, { key: "Enter" });
      fireEvent.keyUp(field, { key: "Enter" });
    }
    expect(aiCallCount()).toBe(1);
  });

  it("keeps showing a sign-in when an earlier status check finishes", async () => {
    vi.mocked(platform.analyzeAccomplishment).mockRejectedValueOnce(
      new Error("Copilot is not signed in"),
    );
    vi.mocked(platform.loginToCopilot).mockReturnValueOnce(
      new Promise(() => undefined),
    );
    render(<App />);
    await openCoach();
    press(/^Review with/);
    await screen.findByRole("alert");
    const status = await platform.aiProviderStatus();
    const check = hold<typeof status>();
    vi.mocked(platform.aiProviderStatus).mockReturnValueOnce(check.promise);
    press("AI settings");
    press(/^Refresh$|Check status|Refresh status/);
    press("Coach");
    press("Sign in to GitHub");
    await act(async () => check.resolve(status));
    expect(barText()).toBe("Waiting for GitHub sign-in…");
    expect(screen.getByRole("button", { name: "Cancel" })).toBeVisible();
  });

  it("ignores held keys, early presses and a second press", async () => {
    let now = 0;
    pressClock.now = () => now;
    render(<App />);
    await openCoach();
    now = 499;
    press(/^Review with/);
    expect(aiCallCount()).toBe(0);
    now = 500;
    const send = mainAction() as HTMLButtonElement;
    expect(fireEvent.keyDown(send, { key: "Enter", repeat: true })).toBe(false);
    expect(fireEvent.keyDown(send, { key: "Enter" })).toBe(true);
    // Holding Tab still moves past the button.
    expect(fireEvent.keyDown(send, { key: "Tab", repeat: true })).toBe(true);
    fireEvent.click(send);
    fireEvent.click(send);
    await stage("This has no result yet");
    expect(aiCallCount()).toBe(1);

    // Appearing starts the wait.
    typeAnswer("Setup time halved.");
    press(/^Rewrite with/);
    expect(aiCallCount()).toBe(1);
    now = 1_000;
    press(/^Rewrite with/);
    await stage("Does this say what you did?");
    press("Use this rewrite");
    expect(await stage("Does this say what you did?")).toBeVisible();
    now = 1_500;
    press("Use this rewrite");
    expect(await stage("Your resume is updated")).toBeVisible();
  });

  it("restarts the wait when a button changes its label or is enabled", async () => {
    let now = 0;
    pressClock.now = () => now;
    const later = () => (now += 1_000);
    vi.mocked(platform.generateResume).mockImplementationOnce(
      async (source) => ({
        summary: "A stronger summary.",
        experience: source.experience.map(({ id, bullets }) => ({
          id,
          bullets: bullets.map((_, index) => `Better ${index}.`),
        })),
        notes: [],
      }),
    );
    render(<App />);
    await openTailor("Whole resume");
    await waitFor(() => expect(mainAction()).toBeEnabled());
    later();
    fireEvent.change(screen.getByLabelText("Job description"), {
      target: { value: "A new role" },
    });
    press("Tailor with GitHub Copilot");
    expect(platform.generateResume).not.toHaveBeenCalled();
    later();
    press("Tailor with GitHub Copilot");
    await stage("Does this say what you did?");

    press("Keep all original");
    later();
    press("Select all");
    press("Use selected changes");
    expect(await stage("Does this say what you did?")).toBeVisible();
    later();
    press("Use selected changes");
    expect(await stage("Your resume is updated")).toBeVisible();
  });

  it("does not let a second press on Cancel discard suggestions", async () => {
    let now = 0;
    pressClock.now = () => now;
    const later = () => (now += 1_000);
    vi.mocked(platform.generateSummaryOptions).mockResolvedValueOnce({
      options: [{ label: "Concise", summary: "A short summary." }],
    });
    render(<App />);
    await openTailor("Summary only");
    await waitFor(() => expect(mainAction()).toBeEnabled());
    later();
    press("Write 3 summaries with GitHub Copilot");
    await stage("Which summary fits best?");
    press("Coach");
    later();
    vi.mocked(platform.analyzeAccomplishment).mockReturnValueOnce(
      new Promise(() => undefined),
    );
    press(/^Review with/);
    press("Tailor result waiting");
    press("Cancel");
    press("Discard");
    expect(screen.getByRole("radio", { name: /Concise/ })).toBeVisible();
    later();
    press("Discard");
    expect(screen.queryByRole("radio", { name: /Concise/ })).toBeNull();
  });

  it("says why nothing can be sent", async () => {
    const status = await platform.aiProviderStatus();
    vi.mocked(platform.aiProviderStatus).mockResolvedValue({
      ...status,
      settings: { ...status.settings, primaryProvider: "openai" },
    });
    render(<App />);
    await openTab("Tailor & Coach");
    await waitFor(() => expect(barText()).toBe("OpenAI isn't set up yet."));
    press("Tailor");
    expect(barText()).toBe("OpenAI isn't set up yet.");
    press("Open AI settings");
    expect(screen.getByRole("button", { name: "AI settings" })).toHaveFocus();
    expect(screen.getByLabelText("Primary AI provider")).toBeVisible();
    expect(aiCallCount()).toBe(0);
  });

  it("checks facts beside the rewrite", async () => {
    const verified = (status: "supported" | "inferred" | "unsupported") =>
      vi
        .mocked(platform.refineAccomplishment)
        .mockImplementationOnce(async (to, _questions, answers) => ({
          target: to,
          answers,
          rewrite: `${REWRITE} ${status}`,
          verification: {
            provider: "copilot",
            model: "checker",
            items: [{ key: "rewrite", status, note: `Note for ${status}.` }],
          },
        }));
    render(<App />);
    await openCoach();
    await reviewNow();
    for (const [status, label, note] of [
      [
        "supported",
        "Facts match",
        "Every claim is in your highlight or answers.",
      ],
      ["inferred", "Check this", "Note for inferred."],
      ["unsupported", "Not in your facts", "Note for unsupported."],
    ] as const) {
      verified(status);
      await rewriteNow(`Answer for ${status}`);
      await waitFor(() => expect(wording()).toHaveTextContent(status));
      expect(screen.getByText(label)).toBeVisible();
      expect(screen.getByText(note, { exact: false })).toBeVisible();
      press("Change answers");
    }
  });

  it("copies the questions for another AI tool and fills in its reply", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    render(<App />);
    await openCoach();
    await reviewNow();
    const disclosure = screen
      .getByText("Answer with another AI tool")
      .closest("details") as HTMLDetailsElement;
    expect(disclosure.open).toBe(false);
    disclosure.open = true;
    press("Copy agent prompt");
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const copied = writeText.mock.calls[0][0] as string;
    expect(copied).toContain(`Q1: ${QUESTIONS[0]}`);
    expect(copied).toContain(`Q2: ${QUESTIONS[1]}`);
    expect(copied).not.toContain(resume.basics.email);

    press("Paste answers");
    const reply = () => screen.getByLabelText("Paste agent reply");
    fireEvent.change(reply(), { target: { value: "Nothing useful" } });
    press("Fill answers");
    expect(within(disclosure).getByRole("alert")).toHaveTextContent(
      "No matching answers found.",
    );
    fireEvent.change(reply(), { target: { value: "A2: I led the research." } });
    press("Fill answers");
    expect(screen.getByLabelText(QUESTIONS[1])).toHaveValue(
      "I led the research.",
    );
    expect(screen.getByLabelText(QUESTIONS[1])).toHaveFocus();
    expect(within(disclosure).getByText(/Filled 1 of 2 answers/)).toBeVisible();
    expect(aiCallCount()).toBe(1);
  });

  it("says what to do when the resume has no highlights", async () => {
    resume.experience[0].bullets = ["", "  "];
    render(<App />);
    await openTab("Tailor & Coach");
    expect(await stage("Add a highlight in Content first.")).toBeVisible();
    press("Back to Content");
    expect(screen.getByLabelText("Highlight 1.1")).toBeVisible();
  });

  it("opens the right view from Quality checks and leaves focus alone otherwise", async () => {
    resume.jobDescription = "Requires GraphQL, Kubernetes and Terraform.";
    resume.experience[0].bullets.push(
      `Helped with onboarding. ${"More detail here. ".repeat(14)}`,
    );
    render(<App />);
    await screen.findByLabelText("Full name");
    press(/Quality checks/);
    const openCheck = (label: RegExp) => {
      const item = screen.getByText(label).closest("li") as HTMLElement;
      fireEvent.click(within(item).getByRole("button", { name: "Open" }));
    };
    openCheck(/Job description keyword/);
    expect(
      screen.getByRole("heading", { name: "Keyword targeting" }),
    ).toHaveFocus();
    openCheck(/Measured results/);
    expect(await stage(/what would make this stronger/)).toHaveFocus();
    press("Tailor");
    openCheck(/Strong leading action verbs/);
    expect(await stage(/what would make this stronger/)).toHaveFocus();
    press("Tailor");
    press(/^Shorten \(≤220\), Highlight 1\.4/);
    expect(await stage("Shorten to 220 characters or less")).toHaveFocus();
    expect(place()).toBe("3");
    await openTab("Content");
    press(/Tailor & coach with AI/);
    expect(await stage("What should change?")).toHaveFocus();
    expect(screen.getByRole("radio", { name: /Summary only/ })).toBeChecked();

    const tab = screen.getByRole("tab", { name: "Content" });
    tab.focus();
    await openTab("Content");
    await openTab("Tailor & Coach");
    expect(tab).toHaveFocus();
    expect(screen.getByRole("radio", { name: /Summary only/ })).toBeChecked();
    await openTab("Content");
    const card = screen.getByRole("button", { name: "Open Tailor & Coach" });
    card.focus();
    fireEvent.click(card);
    expect(card).toHaveFocus();
    expect(screen.getByRole("radio", { name: /Summary only/ })).toBeChecked();
  });

  it("starts spoken button names with their visible text", async () => {
    resume.jobDescription = "Requires GraphQL.";
    const long = `${FIRST} ${"More detail here. ".repeat(14)}`;
    resume.experience[0].bullets[0] = long;
    resume.projects = [
      {
        id: "project-1",
        name: "Setup guide",
        subtitle: "",
        url: "",
        startDate: "",
        endDate: "",
        bullets: [long, SECOND],
      },
    ];
    vi.mocked(platform.generateResume).mockImplementationOnce(
      async (source) => ({
        summary: "A stronger summary.",
        experience: source.experience.map(({ id, bullets }) => ({
          id,
          bullets: bullets.map((_, index) => `Better ${index}.`),
        })),
        projects: source.projects.map(({ id, bullets }) => ({
          id,
          bullets: bullets.map((_, index) => `Better ${index}.`),
        })),
        notes: [],
      }),
    );
    vi.mocked(platform.tailorExperienceRole).mockImplementationOnce(
      async (_resume, entryId) => ({
        entryId,
        bullets: ["Better 0.", "Better 1.", "Better 2."],
        notes: [],
      }),
    );
    render(<App />);
    await screen.findByLabelText("Full name");
    press(/Quality checks/);
    const names = (pattern: RegExp) => {
      const buttons = screen.getAllByRole("button", { name: pattern });
      for (const button of buttons) {
        const visible = button.textContent?.trim() ?? "";
        expect(button.getAttribute("aria-label")).toMatch(
          new RegExp(`^${visible.replace(/[()]/g, "\\$&")}`),
        );
      }
      const labels = buttons.map((button) => button.getAttribute("aria-label"));
      expect(new Set(labels).size).toBe(labels.length);
      return buttons.length;
    };
    expect(names(/^Coach this highlight/)).toBe(5);
    expect(names(/^Shorten \(≤220\)/)).toBe(4);
    await openTailor("Whole resume");
    names(/^Coach a highlight/);
    names(/^Add skill/);
    press(/^Tailor with/);
    await stage("Does this say what you did?");
    expect(names(/^Include/)).toBe(6);
    press("Back");
    fireEvent.click(screen.getByRole("radio", { name: /One role/ }));
    press(/^Rewrite this role with/);
    await stage("Does this say what you did?");
    expect(names(/^Include/)).toBe(3);
  });
});

describe("tailoring with one task at a time", () => {
  const improved = "A truthful improvement.";

  beforeEach(() => {
    vi.mocked(platform.generateResume).mockImplementation(async (source) => ({
      summary: "A reviewed, stronger summary.",
      experience: source.experience.map(({ id, bullets }) => ({
        id,
        bullets: bullets.map(() => improved),
      })),
      notes: ["Check every claim."],
    }));
  });

  it("sends once, detects a changed resume, applies, and returns to the review on Undo", async () => {
    const original = workspace.resumes[0];
    const preview = () => screen.getByTestId("resume-preview");
    render(<App />);
    await openTailor("Whole resume");
    await waitFor(() => expect(mainAction()).toBeEnabled());
    expect(platform.generateResume).not.toHaveBeenCalled();
    press("Polish with GitHub Copilot");
    expect(await stage("Does this say what you did?")).toHaveFocus();
    expect(platform.generateResume).toHaveBeenCalledExactlyOnceWith(
      original,
      true,
      undefined,
    );
    expect(preview()).toHaveTextContent(original.summary);
    expect(screen.getByText("Check every claim.")).toBeVisible();

    press("Back");
    fireEvent.change(screen.getByLabelText("Job description"), {
      target: { value: "A changed role" },
    });
    press("See suggestions");
    expect(barText()).toBe(
      "Your resume changed. Ask again for new suggestions.",
    );
    expect(
      screen.queryByRole("button", { name: "Use selected changes" }),
    ).toBeNull();
    press("Back");
    expect(platform.generateResume).toHaveBeenCalledTimes(1);

    press("Tailor with GitHub Copilot");
    await stage("Does this say what you did?");
    press("Keep all original");
    expect(barText()).toMatch(/^0 of \d+ selected$/);
    expect(mainAction()).toBeDisabled();
    press("Select all");
    press("Use selected changes");
    expect(await stage("Your resume is updated")).toHaveFocus();
    expect(preview()).toHaveTextContent("A reviewed, stronger summary.");
    press("Undo");
    expect(preview()).toHaveTextContent(original.summary);
    expect(await stage("Does this say what you did?")).toHaveFocus();
    expect(mainAction()).toHaveAccessibleName("Use selected changes");
    expect(mainAction()).toBeEnabled();
  });

  it("counts only suggested wording after an out-of-date result is current again", async () => {
    render(<App />);
    await openTailor("Whole resume");
    await waitFor(() => expect(mainAction()).toBeEnabled());
    press("Polish with GitHub Copilot");
    await stage("Does this say what you did?");
    const included = barText();
    expect(included).toMatch(/^(\d+) of \1 selected$/);
    const toggles = () =>
      screen.getAllByRole("button", { name: /^Include suggestion for/ });
    const count = toggles().length;

    await openTab("Content");
    fireEvent.click(
      screen.getAllByRole("button", { name: "Add highlight" })[0],
    );
    await openTab("Tailor & Coach");
    expect(barText()).toMatch(/^Your resume changed/);
    expect(toggles()).toHaveLength(count);
    await openTab("Content");
    const { bullets } = workspace.resumes[0].experience[0];
    press(`Remove highlight 1.${bullets.length + 1}`);
    await openTab("Tailor & Coach");
    expect(barText()).toBe(included);
    fireEvent.click(toggles()[0]);
    expect(barText()).not.toBe(included);
  });

  it("removes an earlier notice's Undo once AI changes are applied", async () => {
    workspace.resumes[0].projects = [];
    render(<App />);
    await screen.findByLabelText("Full name");
    const notice = () =>
      document.querySelector<HTMLElement>(".notice") as HTMLElement;
    fireEvent.click(
      screen.getAllByRole("button", {
        name: /^Remove (position|experience|role)/i,
      })[0],
    );
    expect(
      within(notice()).getByRole("button", { name: /Undo/ }),
    ).toBeVisible();
    await openTailor("Whole resume");
    await waitFor(() => expect(mainAction()).toBeEnabled());
    press("Polish with GitHub Copilot");
    await stage("Does this say what you did?");
    press("Use selected changes");
    await stage("Your resume is updated");
    expect(notice()).toHaveTextContent(/^Removed/);
    expect(within(notice()).queryByRole("button", { name: /Undo/ })).toBeNull();
  });

  it("is ready to send after a request ends while a backup is being read", async () => {
    let answer: () => void = () => undefined;
    vi.mocked(platform.generateResume).mockImplementationOnce(
      (source) =>
        new Promise((resolve) => {
          answer = () =>
            resolve({
              summary: improved,
              experience: source.experience.map(({ id, bullets }) => ({
                id,
                bullets,
              })),
              notes: [],
            });
        }),
    );
    let read: (text: string) => void = () => undefined;
    const file = new File(["{}"], "backup.json");
    Object.defineProperty(file, "text", {
      value: () => new Promise<string>((resolve) => (read = resolve)),
    });
    render(<App />);
    await openTailor("Whole resume");
    await waitFor(() => expect(mainAction()).toBeEnabled());
    press("Polish with GitHub Copilot");
    fireEvent.change(screen.getByLabelText("Import ResumeSmith backup"), {
      target: { files: [file] },
    });
    await act(async () => answer());
    await act(async () => read(JSON.stringify(workspace)));
    expect(screen.getByText(/^Imported 1 resume/)).toBeVisible();
    await openTab("Tailor & Coach");
    expect(mainAction()).toHaveAccessibleName("Review with GitHub Copilot");
    expect(mainAction()).toBeEnabled();
  });

  it("keeps each task's result, and says which task is running", async () => {
    vi.mocked(platform.generateSummaryOptions).mockReturnValue(
      new Promise(() => undefined),
    );
    render(<App />);
    await openTailor("Whole resume");
    await waitFor(() => expect(mainAction()).toBeEnabled());
    press("Polish with GitHub Copilot");
    await stage("Does this say what you did?");
    press("Coach");
    expect(
      screen.getByRole("button", { name: "Tailor result waiting" }),
    ).toBeVisible();
    press("Tailor result waiting");
    press("Back");
    fireEvent.click(screen.getByRole("radio", { name: /Summary only/ }));
    press("Write 3 summaries with GitHub Copilot");
    expect(await stage("Writing three summaries")).toBeVisible();
    press("Coach");
    expect(barText()).toBe("Still working on your summary.");
    press("Cancel");
    expect(await stage(/what would make this stronger/)).toHaveFocus();
    expect(screen.getByText(/AI request cancelled/)).toBeVisible();
    press("Tailor result waiting");
    fireEvent.click(screen.getByRole("radio", { name: /Whole resume/ }));
    press("See suggestions");
    expect(
      screen.getByRole("region", { name: "Suggested rewrite" }),
    ).toBeVisible();
    press("Discard");
    expect(
      screen.queryByRole("button", { name: "See suggestions" }),
    ).toBeNull();
    expect(screen.getByRole("button", { name: "Tailor" })).toBeVisible();
  });

  it("leaves the finished screen of one task when another is applied", async () => {
    vi.mocked(platform.generateSummaryOptions).mockResolvedValue({
      options: [{ label: "Concise", summary: "A short summary." }],
    });
    render(<App />);
    await openTailor("Whole resume");
    await waitFor(() => expect(mainAction()).toBeEnabled());
    press("Polish with GitHub Copilot");
    await stage("Does this say what you did?");
    press("Use selected changes");
    await stage("Your resume is updated");
    await openTab("Content");
    press(/Tailor & coach with AI/);
    press("Write 3 summaries with GitHub Copilot");
    await stage("Which summary fits best?");
    fireEvent.click(screen.getByRole("radio", { name: /Concise/ }));
    press("Use this summary");
    expect(await stage("Your resume is updated")).toBeVisible();
    press("Tailor something else");
    fireEvent.click(screen.getByRole("radio", { name: /Whole resume/ }));
    expect(await stage("What should change?")).toBeVisible();
    // A finished task starts over when it is chosen again.
    press(/^Polish with/);
    await stage("Does this say what you did?");
    press("Use selected changes");
    await stage("Your resume is updated");
    await openTab("Content");
    press(/Tailor & coach with AI/);
    fireEvent.click(screen.getByRole("radio", { name: /Whole resume/ }));
    expect(await stage("What should change?")).toBeVisible();
    expect(screen.getByRole("button", { name: "Tailor" })).toBeVisible();
  });

  it("clears an old failure on every task when the job description changes", async () => {
    vi.mocked(platform.generateSummaryOptions).mockRejectedValueOnce(
      new Error("Unexpected reply"),
    );
    render(<App />);
    await openTailor("Summary only");
    await waitFor(() => expect(mainAction()).toBeEnabled());
    press("Write 3 summaries with GitHub Copilot");
    await screen.findByRole("alert");
    fireEvent.click(screen.getByRole("radio", { name: /Whole resume/ }));
    fireEvent.change(screen.getByLabelText("Job description"), {
      target: { value: "A new role" },
    });
    fireEvent.click(screen.getByRole("radio", { name: /Summary only/ }));
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("clears an old failure when a keyword changes the skills to send", async () => {
    workspace.resumes[0].jobDescription = "Requires GraphQL.";
    vi.mocked(platform.generateResume).mockRejectedValueOnce(
      new Error("Unexpected reply"),
    );
    render(<App />);
    await openTailor("Whole resume");
    await waitFor(() => expect(mainAction()).toBeEnabled());
    press("Tailor with GitHub Copilot");
    await screen.findByRole("alert");
    press("Add skill graphql");
    expect(screen.queryByRole("alert")).toBeNull();
    expect(mainAction()).toHaveAccessibleName("Tailor with GitHub Copilot");
  });

  it("shows a later error over a waiting result, and keeps both", async () => {
    let answer: () => void = () => undefined;
    vi.mocked(platform.generateResume).mockImplementationOnce(
      (source) =>
        new Promise((resolve) => {
          answer = () =>
            resolve({
              summary: improved,
              experience: source.experience.map(({ id, bullets }) => ({
                id,
                bullets,
              })),
              notes: [],
            });
        }),
    );
    render(<App />);
    await openTailor("Whole resume");
    await waitFor(() => expect(mainAction()).toBeEnabled());
    press("Polish with GitHub Copilot");
    await openTab("Content");
    await act(async () => answer());
    expect(screen.getByText(/ready to review/)).toBeVisible();
    fireEvent.change(screen.getByLabelText("Full name"), {
      target: { value: "" },
    });
    press("Export PDF");
    expect(await screen.findByRole("alert")).toBeVisible();
    press("Dismiss notification");
    expect(screen.getByText(/ready to review/)).toBeVisible();
    press("Review");
    expect(await stage("Does this say what you did?")).toHaveFocus();
  });

  it("explains a failure without changing the resume", async () => {
    vi.mocked(platform.generateResume).mockRejectedValueOnce(
      new Error("Authentication required"),
    );
    render(<App />);
    await openTailor("Whole resume");
    fireEvent.change(screen.getByLabelText("How should the wording read?"), {
      target: { value: "Plainer." },
    });
    expect(barText()).toContain("your feedback");
    press("Polish with GitHub Copilot");
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "GitHub Copilot isn't signed in. Nothing was changed.",
    );
    press("Try again");
    expect(mainAction()).toHaveFocus();
    expect(platform.generateResume).toHaveBeenCalledExactlyOnceWith(
      expect.anything(),
      true,
      "Plainer.",
    );
    expect(screen.getByLabelText("How should the wording read?")).toHaveValue(
      "Plainer.",
    );
    expect(screen.getByTestId("resume-preview")).toHaveTextContent(
      workspace.resumes[0].summary,
    );
  });

  it("keeps the footer progress and Cancel on the other tabs", async () => {
    vi.mocked(platform.generateResume).mockReturnValue(
      new Promise(() => undefined),
    );
    render(<App />);
    await openTailor("Whole resume");
    await waitFor(() => expect(mainAction()).toBeEnabled());
    press("Polish with GitHub Copilot");
    await openTab("Content");
    expect(screen.getByText(/^Working with GitHub Copilot CLI/)).toBeVisible();
    expect(screen.getByRole("button", { name: /My resumes/ })).toBeEnabled();
    press("Cancel request");
    expect(await screen.findByText(/AI request cancelled/)).toBeVisible();
    expect(platform.cancelAiRequest).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/No account needed/)).toBeVisible();
  });
});
