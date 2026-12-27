import { describe, expect, it, vi } from "vitest";
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { defaultAiSettings, exampleResume, type JobPosting } from "./model";
import {
  App,
  barText,
  mainAction,
  openCoach,
  openTab,
  platform,
  press,
  stage,
  workspace,
} from "./test/appHarness";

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
    Object.assign(workspace, {
      activeResumeId: tailoredResume.id,
      resumes: [baseResume, tailoredResume],
    });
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
