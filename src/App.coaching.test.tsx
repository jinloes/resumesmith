import { describe, expect, it, onTestFinished, vi } from "vitest";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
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
import {
  FIRST,
  MEASURED,
  QUESTIONS,
  REWRITE,
  SECOND,
  WORDING,
  aiCallCount,
  answerField,
  choose,
  editHighlight,
  hold,
  place,
  preview,
  resume,
  reviewNow,
  rewriteNow,
  target,
  typeAnswer,
  wording,
} from "./test/coachingHarness";

describe("coaching one highlight at a time", () => {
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
