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
  exampleResume,
  estimatePageCount,
  type CutProposal,
  type Resume,
  type Workspace,
} from "./model";
import { auditResume } from "./audit";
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
