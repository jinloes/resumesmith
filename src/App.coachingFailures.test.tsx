import { describe, expect, it, onTestFinished, vi } from "vitest";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { exampleResume } from "./model";
import { pressClock } from "./components/copilot/coachModel";
import {
  App,
  actionBar,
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
import {
  FIRST,
  QUESTIONS,
  REWRITE,
  WORDING,
  aiCallCount,
  answerField,
  choose,
  editHighlight,
  hold,
  menu,
  place,
  preview,
  resume,
  reviewNow,
  rewriteNow,
  target,
  typeAnswer,
} from "./test/coachingHarness";

describe("coaching failures, notices, and presses", () => {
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
});
