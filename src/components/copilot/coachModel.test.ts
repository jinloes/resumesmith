import { describe, expect, it } from "vitest";
import { defaultAiSettings, exampleResume, type Resume } from "../../model";
import type { AprAnalysis } from "../../model";
import {
  busyElsewhereText,
  classifyFailure,
  countSelected,
  describeRequest,
  failureText,
  followApplied,
  followHighlight,
  isOwnerOnScreen,
  listHighlights,
  locateHighlight,
  markUpChange,
  nextNeedingResult,
  recipientsFor,
  reviewGap,
  sendLabel,
  setupText,
  stepAfterReview,
  trackHighlight,
  type AppliedHighlight,
  usableFirstWording,
  type AssistantScreen,
  type Recipients,
} from "./coachModel";

const MEASURED = "Cut nightly run time by 40%.";
const PLAIN = "Built the audit log.";

function resumeWith(
  experience: Record<string, string[]>,
  projects: Record<string, string[]> = {},
): Resume {
  const base = exampleResume();
  return {
    ...base,
    experience: Object.entries(experience).map(([id, bullets]) => ({
      ...base.experience[0],
      id,
      role: `Role ${id}`,
      bullets,
    })),
    projects: Object.entries(projects).map(([id, bullets]) => ({
      id,
      name: `Project ${id}`,
      subtitle: "",
      url: "",
      startDate: "",
      endDate: "",
      bullets,
    })),
  } as Resume;
}

function analysis(
  statuses: Partial<Record<"action" | "project" | "result", string>>,
  extra: Partial<AprAnalysis> = {},
): AprAnalysis {
  const rate = (part: "action" | "project" | "result") => ({
    status: statuses[part] ?? "clear",
    feedback: `${part} feedback`,
  });
  return {
    target: {
      resumeId: "r",
      experienceId: "e",
      bulletIndex: 0,
      role: "Engineer",
      bullet: PLAIN,
    },
    action: rate("action"),
    project: rate("project"),
    result: rate("result"),
    rewrite: "Built the audit log for finance.",
    questions: ["What changed?"],
    ...extra,
  } as AprAnalysis;
}

describe("highlights", () => {
  it("lists nonblank highlights with their original positions, experience first", () => {
    const resume = resumeWith({ a: ["", PLAIN, "  ", "Two."] }, { p: ["P."] });
    expect(
      listHighlights(resume).map((item) => [
        item.entryId,
        item.bulletIndex,
        item.position,
        item.total,
      ]),
    ).toEqual([
      ["a", 1, 1, 2],
      ["a", 3, 2, 2],
      ["p", 0, 1, 1],
    ]);
  });

  it("offers the next highlight without a result, wrapping once into projects and back", () => {
    const resume = resumeWith(
      { a: ["First.", MEASURED, ""], b: ["Second."] },
      { p: ["Third."] },
    );
    const from = (entryId: string, bulletIndex: number) => {
      const { next, count } = nextNeedingResult(
        resume,
        { entryId, bulletIndex },
        [],
      );
      return [next?.text, count];
    };
    expect(from("a", 0)).toEqual(["Second.", 2]);
    expect(from("a", 1)).toEqual(["Second.", 3]);
    expect(from("b", 0)).toEqual(["Third.", 2]);
    expect(from("p", 0)).toEqual(["First.", 2]);
    expect(nextNeedingResult(resume, null, []).next?.text).toBe("First.");
  });

  it("does not offer an applied highlight again, even after it is edited or moved", () => {
    const start = resumeWith({ a: ["First.", "Second."] });
    const change = (bullets: string[]): Resume => ({
      ...start,
      experience: [{ ...start.experience[0], bullets }],
    });
    let applied: AppliedHighlight = {
      ...trackHighlight(start, listHighlights(start)[1]),
      before: "Second, before.",
      active: true,
    };
    const waiting = (bullets: string[]) => {
      const resume = change(bullets);
      applied = followApplied(applied, resume);
      return nextNeedingResult(resume, null, [applied]).next?.text ?? null;
    };
    expect(waiting(["", "Second."])).toBeNull();
    expect(waiting(["", "Second, edited."])).toBeNull();
    expect(waiting(["Second, edited.", ""])).toBeNull();
    expect(waiting([""])).toBeNull();
    expect(waiting(["Second, edited.", ""])).toBeNull();
    expect(waiting(["Second, edited.", "First."])).toBe("First.");
    // Another highlight given the same words is not taken for this one.
    expect(waiting(["Second, edited.", "Second."])).toBe("Second.");
    expect(
      nextNeedingResult({ ...start, id: "other" }, null, [applied]).count,
    ).toBe(2);
  });

  it("does not take an identical highlight for an applied one that was removed", () => {
    const start = resumeWith({ a: ["Same.", "Same."] });
    const applied: AppliedHighlight = {
      ...trackHighlight(start, listHighlights(start)[1]),
      before: "Before.",
      active: true,
    };
    const next: Resume = {
      ...start,
      experience: [{ ...start.experience[0], bullets: ["Same."] }],
    };
    const removed = followApplied(applied, next);
    expect(nextNeedingResult(next, null, [removed]).next?.text).toBe("Same.");
    // Undo brings the applied one back, and only that one.
    const restored = followApplied(removed, start);
    expect(nextNeedingResult(start, null, [restored]).next?.bulletIndex).toBe(
      0,
    );
  });

  it("offers a new highlight added where an applied one was cleared and removed", () => {
    const start = resumeWith({ a: ["First.", "After."] });
    const counts = (...edits: string[][]) => {
      let applied: AppliedHighlight = {
        ...trackHighlight(start, listHighlights(start)[1]),
        before: "Before.",
        active: true,
      };
      return edits.map((bullets) => {
        const next: Resume = {
          ...start,
          experience: [{ ...start.experience[0], bullets }],
        };
        applied = followApplied(applied, next);
        return nextNeedingResult(next, null, [applied]).count;
      });
    };
    const edited = ["First.", "After, edited."];
    const cleared = ["First.", ""];
    const removed = ["First."];
    expect(counts(cleared, removed, cleared, ["First.", "New."])).toEqual([
      1, 1, 1, 2,
    ]);
    // Undo, one step at a time, brings the applied one back.
    expect(counts(edited, cleared, removed, cleared, edited)).toEqual([
      1, 1, 1, 1, 1,
    ]);
  });

  it("offers a highlight again after its rewrites are undone, even once it is edited", () => {
    const at = (text: string) => resumeWith({ a: [text] });
    const base = at("First.");
    const same = (resume: Resume): Resume => ({ ...resume, id: base.id });
    const apply = (before: string, after: string): AppliedHighlight => {
      const resume = same(at(after));
      return {
        ...trackHighlight(resume, listHighlights(resume)[0]),
        before,
        active: true,
      };
    };
    let applied = [apply("First.", "Better.")];
    const count = (text: string) => {
      const resume = same(at(text));
      applied = applied.map((item) => followApplied(item, resume));
      return nextNeedingResult(resume, null, applied).count;
    };
    expect(["First.", "First, edited."].map(count)).toEqual([1, 1]);

    // Two rewrites in a row, undone one at a time.
    applied = [apply("First.", "Better.")];
    expect(count("Best.")).toBe(0);
    applied = [...applied, apply("Better.", "Best.")];
    expect(["Best.", "Better.", "First."].map(count)).toEqual([0, 0, 1]);
  });

  it("offers an applied highlight again whenever its first wording is back", () => {
    const resume = resumeWith({ a: ["After."] });
    let applied: AppliedHighlight = {
      ...trackHighlight(resume, listHighlights(resume)[0]),
      before: "Before.",
      active: true,
    };
    const count = (text: string) => {
      const next: Resume = {
        ...resume,
        experience: [{ ...resume.experience[0], bullets: [text] }],
      };
      applied = followApplied(applied, next);
      return nextNeedingResult(next, null, [applied]).count;
    };
    // Undo, redo, undo, then an edit of the redone wording.
    expect(["Before.", "After.", "Before.", "After."].map(count)).toEqual([
      1, 0, 1, 0,
    ]);
    expect(count("After, edited.")).toBe(0);
  });
});

describe("following a highlight through edits", () => {
  const start = resumeWith({ a: ["One.", "Two.", "Three."] });
  const change = (bullets: string[], role = "Role a"): Resume => ({
    ...start,
    experience: [{ ...start.experience[0], bullets, role }],
  });
  /** Applies each edit in turn, as the app does, and says where "Two." went. */
  const after = (...edits: string[][]) => {
    let item = trackHighlight(start, listHighlights(start)[1]);
    let resume = start;
    for (const bullets of edits) {
      resume = change(bullets);
      item = followHighlight(item, resume);
    }
    return locateHighlight(item, resume);
  };

  it("follows a move and prefers the same position among equal texts", () => {
    expect(after(["Two.", "One.", "Three."])).toEqual({
      state: "current",
      bulletIndex: 0,
    });
    expect(after(["Two.", "Two.", "Three."])).toEqual({
      state: "current",
      bulletIndex: 1,
    });
  });

  it("never moves a review to another highlight with the same text", () => {
    const twins = ["Two.", "Two.", "Three."];
    const edited = ["Two.", "Two edited.", "Three."];
    const changed = { state: "changed", bulletIndex: 1 };
    const current = { state: "current", bulletIndex: 1 };
    expect(after(twins, edited)).toEqual(changed);
    expect(after(twins, edited, ["", ...edited])).toEqual({
      state: "changed",
      bulletIndex: 2,
    });
    expect(after(twins, edited, twins)).toEqual(current);
    expect(after(twins, ["Two.", "Three."])).toEqual({ state: "gone" });
    expect(after(twins, ["Two.", "Three."], twins)).toEqual(current);
    // Its own text typed elsewhere still finds it, past the other copy.
    expect(after(twins, edited, [...edited, "Two."])).toEqual({
      state: "current",
      bulletIndex: 3,
    });
  });

  it("follows a project highlight the same way", () => {
    const project = (bullets: string[]) => resumeWith({}, { p: bullets });
    const first = project(["One.", "Two."]);
    const item = trackHighlight(first, listHighlights(first)[1]);
    const move = (bullets: string[]) =>
      locateHighlight(item, { ...project(bullets), id: first.id });
    expect(move(["Two.", "One."])).toEqual({
      state: "current",
      bulletIndex: 0,
    });
    expect(move(["One.", "Two edited."])).toEqual({
      state: "changed",
      bulletIndex: 1,
    });
    expect(move(["One."])).toEqual({ state: "gone" });
  });

  it("follows an edited highlight when it moves, not the neighbor in its place", () => {
    expect(after(["One.", "Two edited.", "Three."])).toEqual({
      state: "changed",
      bulletIndex: 1,
    });
    expect(
      after(
        ["One.", "Two edited.", "Three."],
        ["One.", "Three.", "Two edited."],
      ),
    ).toEqual({ state: "changed", bulletIndex: 2 });
  });

  it("never gives a removed highlight's review to a neighbor", () => {
    expect(after(["One.", "Three."])).toEqual({ state: "gone" });
    expect(after(["One.", "Three."], ["One.", "Three.", ""])).toEqual({
      state: "gone",
    });
    expect(
      after(
        ["One.", "Three."],
        ["One.", "Three.", ""],
        ["One.", "Two.", "Three."],
      ),
    ).toEqual({ state: "current", bulletIndex: 1 });
  });

  it("brings an edited highlight's review back when its removal is undone", () => {
    const edited = ["One.", "Two edited.", "Three."];
    const removed = ["One.", "Three."];
    expect(after(edited, removed, edited)).toEqual({
      state: "changed",
      bulletIndex: 1,
    });
    expect(after(edited, removed, ["One.", "New.", "Three."])).toEqual({
      state: "gone",
    });
    const cleared = ["One.", "", "Three."];
    expect(after(edited, cleared, removed, cleared, edited)).toEqual({
      state: "changed",
      bulletIndex: 1,
    });
    // A new empty row is not the one that was cleared and removed.
    expect(
      after(cleared, removed, cleared, ["One.", "New.", "Three."]),
    ).toEqual({ state: "gone" });
  });

  it("keeps a highlight that is cleared and typed again", () => {
    expect(after(["One.", "", "Three."])).toEqual({ state: "gone" });
    expect(after(["One.", "", "Three."], ["One.", "New.", "Three."])).toEqual({
      state: "changed",
      bulletIndex: 1,
    });
  });

  it("tells empty rows apart by position", () => {
    const blank = ["One.", "", "Three.", ""];
    const retyped = ["One.", "New.", "Three.", ""];
    const added = ["One.", "Two.", "Three.", ""];
    expect(after(added, blank, retyped)).toEqual({
      state: "changed",
      bulletIndex: 1,
    });
    // Typing in the other empty row does not move the review there.
    expect(after(added, blank, ["One.", "", "Three.", "New."])).toEqual({
      state: "gone",
    });
    expect(
      after(added, blank, ["", "Three.", ""], ["New.", "Three.", ""]),
    ).toEqual({ state: "changed", bulletIndex: 0 });
  });

  it("follows an empty row to the nearest one when others move past it", () => {
    expect(
      after(
        ["", "One.", "Two."],
        ["", "One.", ""],
        ["", "", "One."],
        ["", "New.", "One."],
      ),
    ).toEqual({ state: "changed", bulletIndex: 1 });
  });

  it("drops an empty row's review when it cannot tell which one was removed", () => {
    expect(
      after(
        ["One.", "Two.", "", "Three."],
        ["One.", "", "", "Three."],
        ["One.", "", "Three."],
        ["One.", "New.", "Three."],
      ),
    ).toEqual({ state: "gone" });
  });

  it("treats a renamed role as changed, and another resume as elsewhere", () => {
    const item = trackHighlight(start, listHighlights(start)[1]);
    expect(
      locateHighlight(item, change(["One.", "Two.", "Three."], "New role")),
    ).toEqual({ state: "changed", bulletIndex: 1 });
    expect(locateHighlight(item, { ...start, id: "another" })).toEqual({
      state: "otherResume",
    });
  });
});

describe("reviewGap", () => {
  it.each([
    [{ result: "missing", action: "missing" }, "This has no result yet"],
    [{ action: "missing", result: "partial" }, "This doesn't say what you did"],
    [{ project: "missing" }, "This doesn't say what the work was"],
    [{ result: "partial" }, "Your result needs more detail"],
    [{ action: "partial", project: "partial" }, "Your part needs more detail"],
    [{ project: "partial" }, "The work needs more detail"],
    [{}, "This highlight is clear"],
  ])("names one gap for %j", (statuses, heading) => {
    expect(reviewGap(analysis(statuses)).heading).toBe(heading);
  });

  it("says when a result is only a goal", () => {
    const review = analysis({ result: "partial" });
    review.target.bullet = "Building alerts targeting 3,700 escalations.";
    expect(reviewGap(review).heading).toBe("Your result is still a goal");
    review.target.bullet = "Cut alerts by 40%, targeting 3,700 escalations.";
    expect(reviewGap(review).heading).toBe("Your result needs more detail");
  });

  it("goes to the wording only when there is one to use and nothing to ask", () => {
    expect(stepAfterReview(analysis({}))).toBe("answer");
    expect(stepAfterReview(analysis({}, { questions: [] }))).toBe("decide");
    const unusable = analysis({}, { questions: [], rewrite: PLAIN });
    expect(usableFirstWording(unusable)).toBeNull();
    expect(stepAfterReview(unusable)).toBe("answer");
  });
});

describe("sending lines", () => {
  const one: Recipients = { primary: "GitHub Copilot", second: null };
  const two: Recipients = { primary: "GitHub Copilot", second: "OpenAI" };
  const text = (
    request: Parameters<typeof describeRequest>[0],
    recipients = one,
  ) => describeRequest(request, recipients).text;

  it("names a second provider only when fact-checking uses a different one", () => {
    const settings = defaultAiSettings();
    expect(
      recipientsFor({
        ...settings,
        primaryProvider: "copilot",
        verifierEnabled: true,
        verifierProvider: "copilot",
      }),
    ).toEqual(one);
    expect(
      recipientsFor({
        ...settings,
        primaryProvider: "ollama",
        verifierEnabled: true,
        verifierProvider: "gemini",
      }),
    ).toEqual({ primary: "your Ollama endpoint", second: "Google Gemini" });
    expect(
      recipientsFor({
        ...settings,
        primaryProvider: "copilot",
        verifierEnabled: false,
        verifierProvider: "openai",
      }),
    ).toEqual(one);
  });

  it("lists exactly what a review sends", () => {
    expect(text({ kind: "review" })).toBe("Sends this highlight and its role.");
    expect(text({ kind: "review", focusKeyword: "Kafka" }, two)).toBe(
      "Sends this highlight and its role, and your target keyword. OpenAI gets the highlight, role and new wording to check facts.",
    );
  });

  it("lists exactly what a rewrite sends, including the current wording", () => {
    const answers = [{ question: "Q", answer: "A" }];
    expect(text({ kind: "rewrite", answers, currentRewrite: "R" })).toBe(
      "Sends this highlight, its role, your answers and their questions and the AI's current wording.",
    );
    expect(text({ kind: "rewrite", answers })).toBe(
      "Sends this highlight, its role, your answers and their questions.",
    );
    expect(text({ kind: "rewrite", answers: [], feedback: "F" }, two)).toBe(
      "Sends this highlight, its role and your feedback. OpenAI gets the highlight, role and new wording to check facts.",
    );
    expect(
      text(
        { kind: "rewrite", answers, feedback: "F", currentRewrite: "R" },
        two,
      ),
    ).toBe(
      "Sends this highlight, its role, your answers and their questions, your feedback and the AI's current wording. OpenAI gets the highlight, role, answers and their questions and new wording to check facts.",
    );
  });

  it("lists what shortening and tailoring send", () => {
    expect(text({ kind: "shorten", currentRewrite: "Short" })).toBe(
      "Sends this highlight, its role and a request to shorten it, plus the current short version.",
    );
    expect(
      text({
        kind: "tailor",
        task: "resume",
        jobDescription: "Job",
        feedback: "F",
      }),
    ).toBe(
      "Sends your headline, summary, work history, projects, education, certifications and skills, with internal entry IDs, the job description and your feedback.",
    );
    const facts =
      "Sends your headline, summary, work history, projects, education, certifications";
    expect(text({ kind: "tailor", task: "length" })).toBe(
      `${facts} and skills. Internal entry IDs are replaced by temporary labels.`,
    );
    expect(
      text({
        kind: "tailor",
        task: "length",
        jobDescription: "Job",
        feedback: "F",
      }),
    ).toBe(
      `${facts}, skills, the job description and your feedback. Internal entry IDs are replaced by temporary labels.`,
    );
    expect(
      text({
        kind: "tailor",
        task: "role",
        entry: "role",
        jobDescription: "Job",
        feedback: "F",
      }),
    ).toBe(
      "Sends this role and its highlights, your headline and skills, with an internal entry ID, the job description and your feedback.",
    );
    expect(text({ kind: "tailor", task: "role", entry: "project" }, two)).toBe(
      "Sends this project and its highlights, your headline and skills, with an internal entry ID. OpenAI gets this project, its ID, headline and skills, without the job description or feedback, and the suggestions to check facts.",
    );
  });

  it("never names a fact-checker for cuts, which are not checked", () => {
    const line = describeRequest(
      { kind: "tailor", task: "length", feedback: "F" },
      two,
    );
    expect(line.text).not.toContain("OpenAI");
    expect(line.text).toContain("replaced by temporary labels");
    expect(sendLabel("Suggest cuts", line)).toBe(
      "Suggest cuts with GitHub Copilot",
    );
    expect(sendLabel("Review", describeRequest({ kind: "review" }, two))).toBe(
      "Review with GitHub Copilot and OpenAI",
    );
  });
});

describe("what stays private", () => {
  const stays = (request: Parameters<typeof describeRequest>[0]) =>
    describeRequest(request, { primary: "OpenAI", second: "Anthropic" })
      .stayPrivate;
  const highlight =
    "Your contact details, the rest of your resume, resume IDs and this highlight's position";
  const resume =
    "Your name, contact details, links, job and school locations, custom sections and the resume title";

  it("names only what a request leaves out", () => {
    expect(stays({ kind: "review", focusKeyword: "Kafka" })).toBe(
      `${highlight}.`,
    );
    expect(stays({ kind: "shorten" })).toBe(`${highlight}.`);
    expect(stays({ kind: "rewrite", answers: [], feedback: "F" })).toBe(
      `${highlight}, questions you left blank, the review's ratings and your target keyword.`,
    );
    for (const task of ["resume", "summary", "length"] as const) {
      expect(stays({ kind: "tailor", task })).toBe(`${resume}.`);
    }
    expect(stays({ kind: "tailor", task: "role", entry: "role" })).toBe(
      `${resume}, your summary, other roles and projects, education and certifications.`,
    );
  });

  it("says what a second provider gets for tailoring and shortening", () => {
    const text = (request: Parameters<typeof describeRequest>[0]) =>
      describeRequest(request, { primary: "OpenAI", second: "Anthropic" }).text;
    for (const task of ["resume", "summary"] as const) {
      expect(text({ kind: "tailor", task })).toMatch(
        / Anthropic gets those resume facts and IDs, without the job description or feedback, and the suggestions to check facts\.$/,
      );
    }
    expect(text({ kind: "shorten" })).toMatch(
      / Anthropic gets the highlight, role and new wording to check facts\.$/,
    );
  });
});

describe("messages", () => {
  it.each([
    ["GitHub Copilot is not logged in.", "copilot", "signIn"],
    ["Error: No authentication information found.", "copilot", "signIn"],
    ["Please run /login", "copilot", "signIn"],
    ["401 Unauthorized", "openai", "other"],
    ["request timed out after 180 seconds", "copilot", "timeout"],
    ["The openai request timed out", "openai", "timeout"],
    ["The provider response timed out", "ollama", "timeout"],
    ["The model returned invalid JSON.", "copilot", "other"],
  ] as const)("classifies %s", (detail, provider, cause) => {
    expect(classifyFailure(detail, provider)).toEqual({ cause, detail });
  });

  it("names the problem, what did not change, and kept answers", () => {
    const text = (cause: "signIn" | "timeout" | "other", kept = false) =>
      failureText({ cause, detail: "" }, "your Ollama endpoint", kept);
    expect(text("signIn")).toBe(
      "Your Ollama endpoint isn't signed in. Nothing was changed.",
    );
    expect(text("timeout", true)).toBe(
      "Your Ollama endpoint took too long. Nothing was changed. Your answers are kept.",
    );
    expect(text("other")).toContain("couldn't finish this");
  });

  it("explains why nothing can be sent yet", () => {
    expect(setupText("ready", "OpenAI", "Coaching")).toBeNull();
    expect(setupText("saving", "OpenAI", "Coaching")).toBeNull();
    expect(setupText("notReady", "OpenAI", "Coaching")).toBe(
      "OpenAI isn't set up yet.",
    );
    expect(setupText("checking", "OpenAI", "Coaching")).toBe(
      "Checking OpenAI…",
    );
    expect(setupText("preview", "OpenAI", "Tailoring")).toBe(
      "Tailoring needs the desktop app.",
    );
  });

  it("says which other request is running", () => {
    expect(
      busyElsewhereText(
        { type: "tailor", task: "summary", resumeId: "r1" },
        null,
        "r1",
      ),
    ).toBe("Still working on your summary.");
    expect(
      busyElsewhereText(
        { type: "coach", sessionId: "s" },
        `highlight 1 in ${"Long role ".repeat(12)}`,
        "r1",
      ).length,
    ).toBeLessThanOrEqual(76);
    expect(
      busyElsewhereText(
        { type: "tailor", task: "summary", resumeId: "r1" },
        null,
        "r2",
      ),
    ).toBe("Still finishing an earlier request.");
    expect(busyElsewhereText(null, null, "r1")).toBe(
      "Still grouping your skills.",
    );
    expect(busyElsewhereText(null, null, "r1", true)).toBe(
      "Still cleaning up your imported resume.",
    );
  });
});

describe("isOwnerOnScreen", () => {
  const screen: AssistantScreen = {
    panelOpen: true,
    view: "coach",
    sessionId: "s1",
    task: "resume",
    resumeId: "r1",
  };
  it("is true only for the bar of that exact request", () => {
    const coach = { type: "coach", sessionId: "s1" } as const;
    const tailor = {
      type: "tailor",
      task: "resume",
      resumeId: "r1",
    } as const;
    expect(isOwnerOnScreen(coach, screen)).toBe(true);
    expect(isOwnerOnScreen(coach, { ...screen, sessionId: "s2" })).toBe(false);
    expect(isOwnerOnScreen(coach, { ...screen, panelOpen: false })).toBe(false);
    expect(isOwnerOnScreen(tailor, screen)).toBe(false);
    expect(isOwnerOnScreen(tailor, { ...screen, view: "tailor" })).toBe(true);
    expect(
      isOwnerOnScreen(tailor, { ...screen, view: "tailor", task: "role" }),
    ).toBe(false);
    expect(
      isOwnerOnScreen(tailor, { ...screen, view: "tailor", resumeId: "r2" }),
    ).toBe(false);
    expect(isOwnerOnScreen(coach, { ...screen, view: "settings" })).toBe(false);
  });
});

describe("markUpChange", () => {
  const rebuild = (before: string, after: string, drop: string) =>
    markUpChange(before, after)
      .filter((span) => span.kind !== drop)
      .map((span) => span.text)
      .join(" ");

  it("keeps changed phrases together and reproduces both versions", () => {
    const before =
      "Building a fraud alert service targeting 3,700 alerts, with the risk team.";
    const after =
      "Built a fraud alert service with the risk team, cutting alerts by half.";
    expect(markUpChange(before, after).slice(0, 4)).toEqual([
      { kind: "removed", text: "Building" },
      { kind: "added", text: "Built" },
      { kind: "equal", text: "a fraud alert service" },
      { kind: "removed", text: "targeting 3,700 alerts," },
    ]);
    expect(rebuild(before, after, "added")).toBe(before);
    expect(rebuild(before, after, "removed")).toBe(after);
  });

  it("handles an unchanged, an emptied and a new text", () => {
    expect(markUpChange("Same text.", "Same text.")).toEqual([
      { kind: "equal", text: "Same text." },
    ]);
    expect(markUpChange("Gone.", "")).toEqual([
      { kind: "removed", text: "Gone." },
    ]);
    expect(markUpChange("", "New.")).toEqual([{ kind: "added", text: "New." }]);
  });
});

describe("countSelected", () => {
  it("counts the summary and every highlight", () => {
    expect(
      countSelected({
        summary: true,
        experienceBullets: { a: [true, false] },
        projectBullets: { p: [false] },
      }),
    ).toEqual({ selected: 2, total: 4 });
  });
});
