import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import {
  App,
  barText,
  mainAction,
  openTab,
  openTailor,
  platform,
  press,
  stage,
  workspace,
} from "./test/appHarness";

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
