import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { exampleResume, type Resume } from "./model";
import {
  App,
  barText,
  mainAction,
  openCoach,
  openTab,
  openTailor,
  platform,
  press,
  stage,
  workspace,
} from "./test/appHarness";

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
