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

beforeEach(() => {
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

function selectFirstAprAccomplishment() {
  const select = screen.getByLabelText(
    "Accomplishment to coach",
  ) as HTMLSelectElement;
  const firstOption = Array.from(select.options).find((opt) => opt.value);
  if (!firstOption) {
    throw new Error("No accomplishment options available in APR picker");
  }
  if (select.value === firstOption.value) {
    fireEvent.change(select, { target: { value: "" } });
  }
  fireEvent.change(select, { target: { value: firstOption.value } });
}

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

  it("requires consent and review, detects stale proposals, and supports undo", async () => {
    const original = workspace.resumes[0];
    const proposal = {
      summary: "A reviewed, stronger summary.",
      experience: original.experience.map((entry) => ({
        id: entry.id,
        bullets: entry.bullets.map(() => "A truthful improvement."),
      })),
      notes: ["Check every claim."],
    };
    vi.mocked(platform.generateResume).mockResolvedValue(proposal);
    render(<App />);
    fireEvent.click(await screen.findByRole("tab", { name: "Tailor & Coach" }));
    const generate = screen.getByRole("button", { name: "Polish my resume" });
    await waitFor(() =>
      expect(
        screen.queryByText("Checking the local Copilot CLI…"),
      ).not.toBeInTheDocument(),
    );
    expect(generate).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(generate);
    await screen.findByRole("region", { name: "Copilot suggestions" });
    expect(screen.getByTestId("resume-preview")).toHaveTextContent(
      original.summary,
    );
    expect(platform.generateResume).toHaveBeenCalledWith(
      original,
      true,
      undefined,
    );
    expect(screen.getByRole("checkbox")).not.toBeChecked();
    fireEvent.change(screen.getByLabelText("Job description"), {
      target: { value: "A changed role" },
    });
    expect(
      screen.getByRole("button", { name: "Apply reviewed suggestions" }),
    ).toBeDisabled();
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(
      screen.getByRole("button", { name: "Tailor to this role" }),
    );
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Apply reviewed suggestions" }),
      ).toBeEnabled(),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Apply reviewed suggestions" }),
    );
    expect(screen.getByTestId("resume-preview")).toHaveTextContent(
      proposal.summary,
    );
    fireEvent.click(screen.getByRole("button", { name: "Undo AI changes" }));
    expect(screen.getByTestId("resume-preview")).toHaveTextContent(
      original.summary,
    );
  });

  it("keeps content intact when Copilot fails", async () => {
    vi.mocked(platform.generateResume).mockRejectedValue(
      new Error("Authentication required"),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("tab", { name: "Tailor & Coach" }));
    fireEvent.click(screen.getByRole("checkbox"));
    await waitFor(() =>
      expect(
        screen.getByRole("button", { name: "Polish my resume" }),
      ).toBeEnabled(),
    );
    fireEvent.click(screen.getByRole("button", { name: "Polish my resume" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Authentication required",
    );
    expect(screen.getByTestId("resume-preview")).toHaveTextContent(
      workspace.resumes[0].summary,
    );
  });

  it("analyzes one accomplishment, isolates consent, and applies and undoes only its rewrite", async () => {
    const original = workspace.resumes[0];
    const originalBullet = original.experience[0].bullets[0];
    const rewrite =
      "Led an onboarding redesign using research, prototypes, and usability testing.";
    vi.mocked(platform.analyzeAccomplishment).mockImplementation(
      async (target) => ({
        target,
        action: { status: "clear", feedback: "Uses a specific action verb." },
        project: {
          status: "clear",
          feedback: "Names the onboarding redesign.",
        },
        result: {
          status: "missing",
          feedback: "Add a supported outcome if one is known.",
        },
        rewrite,
        questions: ["What changed for customers after the redesign?"],
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("tab", { name: "Tailor & Coach" }));
    await waitFor(() =>
      expect(
        screen.queryByText("Checking the local Copilot CLI…"),
      ).not.toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: /APR Bullet Coach/ }));
    selectFirstAprAccomplishment();
    expect(
      screen.getAllByText(originalBullet, { exact: true }).length,
    ).toBeGreaterThanOrEqual(2);
    expect(screen.getByText(/Only this bullet and the role/)).toBeVisible();

    const aprConsent = screen.getByRole("checkbox", {
      name: /Send this selected bullet and role/,
    });
    const confirm = screen.getByRole("button", {
      name: "Confirm APR analysis",
    });
    expect(confirm).toBeDisabled();
    fireEvent.click(aprConsent);
    fireEvent.click(confirm);

    await screen.findByRole("region", { name: "APR analysis" });
    expect(platform.analyzeAccomplishment).toHaveBeenCalledWith(
      {
        resumeId: original.id,
        experienceId: original.experience[0].id,
        bulletIndex: 0,
        role: original.experience[0].role,
        bullet: originalBullet,
      },
      true,
    );
    expect(aprConsent).not.toBeChecked();
    expect(screen.getByText("missing", { exact: true })).toBeVisible();
    expect(screen.getByText(/What changed for customers/)).toBeVisible();
    expect(screen.getByTestId("resume-preview")).toHaveTextContent(
      originalBullet,
    );

    fireEvent.click(screen.getByRole("tab", { name: "Content" }));
    fireEvent.change(screen.getByLabelText("Full name"), {
      target: { value: "A changed unsent name" },
    });
    fireEvent.click(screen.getByRole("tab", { name: "Tailor & Coach" }));
    const apply = screen.getByRole("button", { name: "Apply initial rewrite" });
    expect(apply).toBeEnabled();
    fireEvent.click(apply);
    expect(screen.getByTestId("resume-preview")).toHaveTextContent(rewrite);
    expect(screen.getByTestId("resume-preview")).toHaveTextContent(
      original.experience[0].bullets[1],
    );
    fireEvent.click(screen.getByRole("button", { name: "Undo AI changes" }));
    expect(screen.getByTestId("resume-preview")).toHaveTextContent(
      originalBullet,
    );
  });

  it("keeps a completed APR result visible and stale when switching resumes", async () => {
    const resumeA = workspace.resumes[0];
    const resumeB = {
      ...exampleResume(),
      id: "resume-b",
      title: "Resume B",
      basics: {
        ...exampleResume().basics,
        name: "Resume B Candidate",
      },
      experience: exampleResume().experience.map((experience, index) => ({
        ...experience,
        id: `resume-b-experience-${index}`,
        bullets:
          index === 0
            ? ["Resume B accomplishment that must remain unchanged."]
            : experience.bullets,
      })),
    };
    workspace = {
      ...workspace,
      resumes: [resumeA, resumeB],
    };
    vi.mocked(platform.loadWorkspace).mockResolvedValue(workspace);
    const rewrite = "APR rewrite for resume A.";
    vi.mocked(platform.analyzeAccomplishment).mockImplementation(
      async (target) => ({
        target,
        action: { status: "clear", feedback: "Specific action." },
        project: { status: "partial", feedback: "Needs more context." },
        result: { status: "missing", feedback: "Needs supported impact." },
        rewrite,
        questions: [],
      }),
    );

    render(<App />);
    fireEvent.click(await screen.findByRole("tab", { name: "Tailor & Coach" }));
    await waitFor(() =>
      expect(
        screen.queryByText("Checking the local Copilot CLI…"),
      ).not.toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: /APR Bullet Coach/ }));
    selectFirstAprAccomplishment();
    fireEvent.click(
      screen.getByRole("checkbox", {
        name: /Send this selected bullet and role/,
      }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Confirm APR analysis" }),
    );
    await screen.findByRole("region", { name: "APR analysis" });

    fireEvent.click(screen.getByRole("button", { name: "Resume B" }));
    expect(screen.getByRole("region", { name: "APR analysis" })).toBeVisible();
    expect(screen.getByText(rewrite)).toBeVisible();
    expect(screen.getByText(/changed after analysis/)).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Apply initial rewrite" }),
    ).toBeDisabled();
    expect(screen.getByTestId("resume-preview")).toHaveTextContent(
      "Resume B accomplishment that must remain unchanged.",
    );
    expect(screen.getByTestId("resume-preview")).not.toHaveTextContent(rewrite);

    fireEvent.click(screen.getByRole("button", { name: resumeA.title }));
    expect(screen.getByTestId("resume-preview")).toHaveTextContent(
      resumeA.experience[0].bullets[0],
    );
    expect(screen.getByTestId("resume-preview")).not.toHaveTextContent(rewrite);
  });

  it("marks sent APR target changes stale and preserves content on analysis failure", async () => {
    const original = workspace.resumes[0];
    vi.mocked(platform.analyzeAccomplishment).mockImplementation(
      async (target) => ({
        target,
        action: { status: "clear", feedback: "Specific action." },
        project: { status: "partial", feedback: "Needs more context." },
        result: { status: "missing", feedback: "Needs supported impact." },
        rewrite: "A changed rewrite.",
        questions: [],
      }),
    );
    render(<App />);
    fireEvent.click(await screen.findByRole("tab", { name: "Tailor & Coach" }));
    await waitFor(() =>
      expect(
        screen.queryByText("Checking the local Copilot CLI…"),
      ).not.toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: /APR Bullet Coach/ }));
    selectFirstAprAccomplishment();
    fireEvent.click(
      screen.getByRole("checkbox", {
        name: /Send this selected bullet and role/,
      }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Confirm APR analysis" }),
    );
    await screen.findByRole("region", { name: "APR analysis" });

    fireEvent.click(screen.getByRole("tab", { name: "Content" }));
    fireEvent.change(screen.getByLabelText("Job title 1"), {
      target: { value: "Changed role" },
    });
    fireEvent.click(screen.getByRole("tab", { name: "Tailor & Coach" }));
    expect(
      screen.getByRole("button", { name: "Apply initial rewrite" }),
    ).toBeDisabled();
    expect(screen.getByText(/changed after analysis/)).toBeVisible();

    selectFirstAprAccomplishment();
    vi.mocked(platform.analyzeAccomplishment).mockRejectedValueOnce(
      new Error("APR service unavailable"),
    );
    const aprConsent = screen.getByRole("checkbox", {
      name: /Send this selected bullet and role/,
    });
    fireEvent.click(aprConsent);
    fireEvent.click(
      screen.getByRole("button", { name: "Confirm APR analysis" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "APR service unavailable",
    );
    expect(aprConsent).not.toBeChecked();
    expect(screen.getByTestId("resume-preview")).toHaveTextContent(
      original.experience[0].bullets[0],
    );
  });

  it("refines from trimmed answers with separate consent, review, staleness, apply, and undo", async () => {
    const original = workspace.resumes[0];
    const originalBullet = original.experience[0].bullets[0];
    const initialRewrite = "Led a focused onboarding redesign.";
    const question = "What changed for customers?";
    vi.mocked(platform.analyzeAccomplishment).mockImplementation(
      async (target) => ({
        target,
        action: { status: "clear", feedback: "Specific action." },
        project: { status: "clear", feedback: "Specific project." },
        result: { status: "missing", feedback: "Needs a supported result." },
        rewrite: initialRewrite,
        questions: [question, "How did you validate the change?"],
      }),
    );
    vi.mocked(platform.refineAccomplishment)
      .mockImplementationOnce(async (target, _questions, answers) => ({
        target,
        answers,
        rewrite:
          "Led an onboarding redesign that made setup clearer for customers.",
      }))
      .mockImplementationOnce(async (target, _questions, answers) => ({
        target,
        answers,
        rewrite:
          "Led an onboarding redesign that reduced customer setup confusion.",
      }));

    render(<App />);
    fireEvent.click(await screen.findByRole("tab", { name: "Tailor & Coach" }));
    await waitFor(() =>
      expect(
        screen.queryByText("Checking the local Copilot CLI…"),
      ).not.toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: /APR Bullet Coach/ }));
    selectFirstAprAccomplishment();
    fireEvent.click(
      screen.getByRole("checkbox", {
        name: /Send this selected bullet and role/,
      }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Confirm APR analysis" }),
    );
    await screen.findByRole("region", { name: "APR analysis" });

    const refine = screen.getByRole("button", {
      name: "Refine rewrite with answers",
    });
    const refinementConsent = screen.getByRole("checkbox", {
      name: /Send these nonblank answers/,
    });
    expect(refine).toBeDisabled();
    fireEvent.change(screen.getByLabelText("Answer 1"), {
      target: { value: "  Setup became clearer for customers.  " },
    });
    expect(refine).toBeDisabled();
    fireEvent.click(refinementConsent);
    expect(refine).toBeEnabled();
    fireEvent.click(refine);

    const latest = await screen.findByRole("region", {
      name: "Latest refined rewrite",
    });
    expect(platform.refineAccomplishment).toHaveBeenCalledWith(
      {
        resumeId: original.id,
        experienceId: original.experience[0].id,
        bulletIndex: 0,
        role: original.experience[0].role,
        bullet: originalBullet,
      },
      [question, "How did you validate the change?"],
      [{ question, answer: "Setup became clearer for customers." }],
      true,
      undefined,
      initialRewrite,
    );
    expect(refinementConsent).not.toBeChecked();
    expect(latest).toHaveTextContent("made setup clearer");
    expect(screen.getByText(initialRewrite)).toBeVisible();
    expect(screen.getByTestId("resume-preview")).toHaveTextContent(
      originalBullet,
    );

    fireEvent.click(refinementConsent);
    expect(refinementConsent).toBeChecked();
    fireEvent.change(screen.getByLabelText("Answer 1"), {
      target: { value: "A different supported answer." },
    });
    expect(refinementConsent).not.toBeChecked();
    expect(
      screen.getByRole("button", { name: "Apply refined rewrite" }),
    ).toBeDisabled();
    expect(screen.getByText(/answers changed after refinement/)).toBeVisible();
    expect(
      screen.getByRole("button", { name: "Apply initial rewrite" }),
    ).toBeEnabled();

    fireEvent.click(refinementConsent);
    fireEvent.click(refine);
    await waitFor(() =>
      expect(latest).toHaveTextContent("reduced customer setup confusion"),
    );
    expect(latest).not.toHaveTextContent("made setup clearer");
    fireEvent.click(
      screen.getByRole("button", { name: "Apply refined rewrite" }),
    );
    expect(screen.getByTestId("resume-preview")).toHaveTextContent(
      "reduced customer setup confusion",
    );
    expect(screen.getByTestId("resume-preview")).toHaveTextContent(
      original.experience[0].bullets[1],
    );
    fireEvent.click(screen.getByRole("button", { name: "Undo AI changes" }));
    expect(screen.getByTestId("resume-preview")).toHaveTextContent(
      originalBullet,
    );
  });

  it("preserves review and the prior refinement when another refinement fails", async () => {
    const original = workspace.resumes[0];
    const question = "What changed?";
    vi.mocked(platform.analyzeAccomplishment).mockImplementation(
      async (target) => ({
        target,
        action: { status: "clear", feedback: "Specific action." },
        project: { status: "partial", feedback: "Needs context." },
        result: { status: "missing", feedback: "Needs impact." },
        rewrite: "Initial rewrite.",
        questions: [question],
      }),
    );
    vi.mocked(platform.refineAccomplishment)
      .mockImplementationOnce(async (target, _questions, answers) => ({
        target,
        answers,
        rewrite: "Prior refined rewrite.",
      }))
      .mockRejectedValueOnce(new Error("Malformed Copilot response"));

    render(<App />);
    fireEvent.click(await screen.findByRole("tab", { name: "Tailor & Coach" }));
    await waitFor(() =>
      expect(
        screen.queryByText("Checking the local Copilot CLI…"),
      ).not.toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: /APR Bullet Coach/ }));
    selectFirstAprAccomplishment();
    fireEvent.click(
      screen.getByRole("checkbox", {
        name: /Send this selected bullet and role/,
      }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Confirm APR analysis" }),
    );
    await screen.findByLabelText("Answer 1");
    fireEvent.change(screen.getByLabelText("Answer 1"), {
      target: { value: "A supported result." },
    });
    const consent = screen.getByRole("checkbox", {
      name: /Send these nonblank answers/,
    });
    const refine = screen.getByRole("button", {
      name: "Refine rewrite with answers",
    });
    fireEvent.click(consent);
    fireEvent.click(refine);
    await screen.findByText("Prior refined rewrite.");
    fireEvent.click(consent);
    fireEvent.click(refine);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Malformed Copilot response",
    );
    expect(screen.getByRole("region", { name: "APR analysis" })).toBeVisible();
    expect(screen.getByText("Prior refined rewrite.")).toBeVisible();
    expect(consent).not.toBeChecked();
    expect(screen.getByTestId("resume-preview")).toHaveTextContent(
      original.experience[0].bullets[0],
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

  it("supports inline APR launch, selective proposal items, keyword triage, quality checks, and career library", async () => {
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
    // Launch APR directly from Editor bullet
    const inlineApr = (
      await screen.findAllByRole("button", {
        name: /Coach highlight 1\.1 with APR/,
      })
    )[0];
    fireEvent.click(inlineApr);
    expect(screen.getByText("Selected accomplishment")).toBeVisible();
    expect(screen.getByRole("tab", { name: "Tailor & Coach" })).toHaveAttribute(
      "aria-selected",
      "true",
    );

    // Interactive JD keyword triage
    fireEvent.click(screen.getByRole("button", { name: /Role Tailoring/ }));
    fireEvent.change(screen.getByLabelText("Job description"), {
      target: { value: "Experience with FastAPI, Kubernetes, and Figma." },
    });
    fireEvent.click(screen.getByLabelText("Skip kubernetes"));
    expect(screen.getByLabelText("Restore kubernetes")).toBeVisible();
    fireEvent.click(screen.getByLabelText("Add fastapi to skills"));
    expect(screen.getByTestId("resume-preview")).toHaveTextContent("fastapi");

    // Reset APR selection so only main consent checkbox is checked, then test selective proposal apply
    fireEvent.click(screen.getByRole("tab", { name: "Content" }));
    fireEvent.click(screen.getByRole("tab", { name: "Tailor & Coach" }));
    fireEvent.click(screen.getByRole("button", { name: /Role Tailoring/ }));
    fireEvent.click(
      screen.getByRole("checkbox", {
        name: /Send this content to GitHub Copilot/,
      }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Tailor to this role" }),
    );
    await screen.findByRole("region", { name: "Copilot suggestions" });

    // Exclude summary rewrite, keep bullet rewrites
    fireEvent.click(screen.getByLabelText("Include summary suggestion"));
    fireEvent.click(
      screen.getByRole("button", { name: "Apply reviewed suggestions" }),
    );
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

  it("supports multi-provider switching, OS keychain keys, 2-model grounding badges, summary options, role tailoring, and keyword-aware APR", async () => {
    const original = workspace.resumes[0];
    render(<App />);
    fireEvent.click(await screen.findByRole("tab", { name: "Tailor & Coach" }));
    await waitFor(() =>
      expect(
        screen.queryByText("Checking the local Copilot CLI…"),
      ).not.toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: /Provider Setup/ }));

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
    fireEvent.click(screen.getByRole("button", { name: /Role Tailoring/ }));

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
    fireEvent.click(
      screen.getByRole("checkbox", {
        name: /Send this content to OpenAI API/,
      }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Suggest 3 summary angles" }),
    );
    const summaryRegion = await screen.findByRole("region", {
      name: "Summary options",
    });
    expect(summaryRegion).toHaveTextContent(
      "Two summary angles could not be checked.",
    );
    const optionItems = summaryRegion.querySelectorAll(".summary-option-item");
    expect(optionItems[1]).toHaveTextContent("Unsupported claim");
    expect(optionItems[0].querySelector(".grounding-note")).toBeNull();
    fireEvent.click(screen.getAllByRole("button", { name: /Use summary/ })[0]);
    expect(screen.getByTestId("resume-preview")).toHaveTextContent(
      "Impact-driven design leader.",
    );

    // With the second-model check off, summaries show neither a badge nor a warning
    vi.mocked(platform.generateSummaryOptions).mockResolvedValue({
      options: [{ label: "Concise", summary: "Unchecked summary." }],
    });
    fireEvent.click(
      screen.getByRole("checkbox", {
        name: /Send this content to OpenAI API/,
      }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Suggest 3 summary angles" }),
    );
    const uncheckedRegion = await screen.findByRole("region", {
      name: "Summary options",
    });
    expect(uncheckedRegion).toHaveTextContent("Unchecked summary.");
    expect(uncheckedRegion.querySelector(".grounding-note")).toBeNull();
    expect(uncheckedRegion.querySelector(".inline-error")).toBeNull();
    fireEvent.click(
      screen.getByRole("button", { name: "Discard summary options" }),
    );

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
    fireEvent.click(
      screen.getByRole("checkbox", {
        name: /Send this content to OpenAI API/,
      }),
    );
    fireEvent.click(screen.getByRole("button", { name: "Tailor role" }));
    await screen.findByRole("region", { name: "Role suggestions" });
    expect(screen.getByText("Supported")).toBeVisible();
    expect(screen.getByText("Inferred — check")).toBeVisible();
    fireEvent.click(
      screen.getByRole("button", { name: "Apply role suggestions" }),
    );
    expect(screen.getByTestId("resume-preview")).toHaveTextContent(
      "Role tailored bullet 0",
    );

    // Keyword-aware APR ("Coach APR" from missing JD keyword)
    fireEvent.change(screen.getByLabelText("Job description"), {
      target: { value: "Requires GraphQL and design systems expertise." },
    });
    fireEvent.click(screen.getByLabelText("Coach accomplishment for graphql"));
    expect(screen.getByText(/Target skill focus:/)).toBeVisible();
    selectFirstAprAccomplishment();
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
    fireEvent.click(
      screen.getByRole("checkbox", {
        name: /Send this selected bullet and role \(with target keyword “graphql”\)/,
      }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Confirm APR analysis" }),
    );
    await screen.findByRole("region", { name: "APR analysis" });
    expect(platform.analyzeAccomplishment).toHaveBeenCalledWith(
      expect.objectContaining({ focusKeyword: "graphql" }),
      true,
    );
  });

  it("cancels in-flight AI requests without blocking studio navigation or mutating the resume", async () => {
    const original = workspace.resumes[0];
    let rejectGenerate: ((reason?: unknown) => void) | undefined;
    vi.mocked(platform.generateResume).mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          rejectGenerate = reject;
        }),
    );

    render(<App />);
    fireEvent.click(await screen.findByRole("tab", { name: "Tailor & Coach" }));
    await waitFor(() =>
      expect(
        screen.queryByText("Checking the local Copilot CLI…"),
      ).not.toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("checkbox"));
    fireEvent.click(screen.getByRole("button", { name: "Polish my resume" }));

    const cancelBtn = await screen.findByRole("button", {
      name: "Cancel request",
    });
    // Navigation remains interactive while AI runs
    expect(screen.getByRole("button", { name: /My resumes/ })).toBeEnabled();

    fireEvent.click(cancelBtn);
    expect(platform.cancelAiRequest).toHaveBeenCalledTimes(1);
    rejectGenerate?.(new Error(platform.AI_CANCELLED_MESSAGE));

    await waitFor(() =>
      expect(
        screen.queryByRole("button", { name: "Cancel request" }),
      ).not.toBeInTheDocument(),
    );
    expect(await screen.findByText(/AI request cancelled/)).toBeVisible();
    expect(screen.getByTestId("resume-preview")).toHaveTextContent(
      original.summary,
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

  it("refreshes available provider models on provider switch and manual refresh, and surfaces APR selection above the bullet list", async () => {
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
    fireEvent.click(await screen.findByRole("tab", { name: "Tailor & Coach" }));
    await waitFor(() =>
      expect(
        screen.queryByText("Checking the local Copilot CLI…"),
      ).not.toBeInTheDocument(),
    );

    // Switch to Ollama and verify available models populate the dropdown
    fireEvent.click(screen.getByRole("button", { name: /Provider Setup/ }));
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

    // Selecting an accomplishment from the compact APR dropdown surfaces the confirmation card without duplicating the full bullet list
    fireEvent.click(screen.getByRole("button", { name: /APR Bullet Coach/ }));
    expect(
      screen.queryByRole("button", { name: "Analyze with APR" }),
    ).not.toBeInTheDocument();
    selectFirstAprAccomplishment();
    expect(
      screen.getByRole("heading", { name: "Selected accomplishment" }),
    ).toBeVisible();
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

  it("copies a structured APR prompt and parses pasted multi-answer agent replies", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    vi.mocked(platform.analyzeAccomplishment).mockImplementation(
      async (target) => ({
        target,
        action: { status: "clear", feedback: "Clear ownership." },
        project: { status: "partial", feedback: "Clarify scope." },
        result: { status: "missing", feedback: "Add a verifiable outcome." },
        questions: [
          "What measurable latency improvement resulted?",
          "How many engineers or services adopted the change?",
        ],
        rewrite:
          "Built local-first deployment tooling for product engineering.",
      }),
    );

    render(<App />);
    fireEvent.click(await screen.findByRole("tab", { name: "Tailor & Coach" }));
    await waitFor(() =>
      expect(
        screen.queryByText("Checking the local Copilot CLI…"),
      ).not.toBeInTheDocument(),
    );
    fireEvent.click(screen.getByRole("button", { name: /APR Bullet Coach/ }));
    selectFirstAprAccomplishment();
    fireEvent.click(
      screen.getByLabelText(/Send this selected bullet and role/i),
    );
    fireEvent.click(
      screen.getByRole("button", { name: /Confirm APR analysis/ }),
    );
    await screen.findByText("Questions to strengthen the result");

    fireEvent.click(screen.getByRole("button", { name: /Copy agent prompt/i }));
    await waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    const copied = writeText.mock.calls[0][0] as string;
    expect(copied).toContain(
      "Q1: What measurable latency improvement resulted?",
    );
    expect(copied).toContain(
      "Q2: How many engineers or services adopted the change?",
    );
    expect(copied).not.toContain("jordan@example.com");

    fireEvent.click(screen.getByRole("button", { name: /Paste answers/i }));
    fireEvent.change(screen.getByLabelText("Paste agent reply"), {
      target: {
        value:
          "A1: Reduced p95 API latency from 420ms to 190ms.\nA2: Adopted across 6 backend services.",
      },
    });
    fireEvent.click(screen.getByRole("button", { name: "Fill answers" }));

    expect(screen.getByLabelText("Answer 1")).toHaveValue(
      "Reduced p95 API latency from 420ms to 190ms.",
    );
    expect(screen.getByLabelText("Answer 2")).toHaveValue(
      "Adopted across 6 backend services.",
    );
    expect(screen.getByText(/Filled 2 of 2 answers/i)).toBeVisible();
  });

  it("sends custom refinement feedback in Role Tailoring and feedback-only APR refinement", async () => {
    vi.mocked(platform.generateResume).mockResolvedValue({
      summary: "Staff engineer delivering reliable customer support platforms.",
      experience: [],
      projects: [],
      notes: [],
    });
    vi.mocked(platform.analyzeAccomplishment).mockImplementation(
      async (target) => ({
        target,
        action: { status: "clear", feedback: "Clear action." },
        project: { status: "clear", feedback: "Clear project." },
        result: { status: "clear", feedback: "Clear result." },
        questions: ["Any additional context?"],
        rewrite: "Cut old-gen heap from 1.74 GB to 342 MB.",
      }),
    );
    vi.mocked(platform.refineAccomplishment).mockImplementation(
      async (target, _questions, answers) => ({
        target,
        answers,
        rewrite:
          "Reduced application memory footprint by 80% (1.74 GB to 342 MB).",
      }),
    );

    render(<App />);
    fireEvent.click(await screen.findByRole("tab", { name: "Tailor & Coach" }));
    await waitFor(() =>
      expect(
        screen.queryByText("Checking the local Copilot CLI…"),
      ).not.toBeInTheDocument(),
    );

    // Role Tailoring preset chip populates custom refinement feedback and forwards it
    fireEvent.click(
      screen.getByRole("button", {
        name: "+ Less jargon (recruiter-friendly)",
      }),
    );
    expect(screen.getByLabelText("Refinement feedback (optional)")).toHaveValue(
      "Make it less jargony and more accessible for hiring managers and recruiters.",
    );
    fireEvent.click(
      screen.getByRole("checkbox", { name: /Send this content/i }),
    );
    fireEvent.click(
      screen.getByRole("button", {
        name: /Polish my resume|Tailor to this role/i,
      }),
    );
    await waitFor(() =>
      expect(platform.generateResume).toHaveBeenCalledWith(
        expect.anything(),
        true,
        "Make it less jargony and more accessible for hiring managers and recruiters.",
      ),
    );

    // APR Bullet Coach supports feedback-only refinement without answering Q&A
    fireEvent.click(screen.getByRole("button", { name: /APR Bullet Coach/ }));
    selectFirstAprAccomplishment();
    fireEvent.click(
      screen.getByLabelText(/Send this selected bullet and role/i),
    );
    fireEvent.click(
      screen.getByRole("button", { name: /Confirm APR analysis/ }),
    );
    await screen.findByText("Cut old-gen heap from 1.74 GB to 342 MB.");

    fireEvent.change(screen.getByLabelText("Refinement feedback (optional)"), {
      target: {
        value:
          "Make it less jargony for recruiters; avoid old-gen heap terminology.",
      },
    });
    fireEvent.click(
      screen.getByRole("checkbox", {
        name: /Send these nonblank answers and refinement feedback/i,
      }),
    );
    fireEvent.click(
      screen.getByRole("button", { name: "Refine rewrite with feedback" }),
    );
    await waitFor(() =>
      expect(platform.refineAccomplishment).toHaveBeenCalledWith(
        expect.anything(),
        ["Any additional context?"],
        [],
        true,
        "Make it less jargony for recruiters; avoid old-gen heap terminology.",
        "Cut old-gen heap from 1.74 GB to 342 MB.",
      ),
    );
    expect(
      await screen.findByText(
        "Reduced application memory footprint by 80% (1.74 GB to 342 MB).",
      ),
    ).toBeVisible();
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

  it("shows live character counts on long highlights and launches APR with shorten feedback", async () => {
    vi.mocked(platform.analyzeAccomplishment).mockImplementation(
      async (target) => ({
        target,
        action: { status: "clear", feedback: "Clear action." },
        project: { status: "clear", feedback: "Clear project." },
        result: { status: "clear", feedback: "Clear result." },
        questions: [],
        rewrite: "Shorter initial rewrite.",
      }),
    );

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

    fireEvent.click(
      screen.getByRole("button", {
        name: "Shorten highlight 1.1 to 220 characters or less",
      }),
    );
    await waitFor(() =>
      expect(
        screen.queryByText("Checking the local Copilot CLI…"),
      ).not.toBeInTheDocument(),
    );
    fireEvent.click(
      screen.getByLabelText(/Send this selected bullet and role/i),
    );
    fireEvent.click(
      screen.getByRole("button", { name: /Confirm APR analysis/ }),
    );
    await screen.findByText("Shorter initial rewrite.");
    expect(screen.getByLabelText("Refinement feedback (optional)")).toHaveValue(
      "Shorten to under 220 characters (1–2 lines) while keeping the core action and metrics.",
    );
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

  async function openTailoring() {
    fireEvent.click(await screen.findByRole("tab", { name: "Tailor & Coach" }));
  }
  const suggestButton = () =>
    screen.getByRole("button", { name: "Suggest cuts" });
  const giveConsent = () =>
    fireEvent.click(
      screen.getByRole("checkbox", { name: /Send this content to/ }),
    );
  async function requestCuts() {
    await waitFor(() => {
      expect(screen.getByLabelText("Provider ready")).toBeInTheDocument();
    });
    giveConsent();
    fireEvent.click(suggestButton());
  }
  const review = () => screen.findByRole("region", { name: "Cut suggestions" });
  const tickCount = (region: HTMLElement) =>
    within(region)
      .getAllByRole("checkbox")
      .filter((box) => (box as HTMLInputElement).checked).length;
  const lastSaved = () =>
    vi.mocked(platform.saveWorkspace).mock.lastCall?.[0] as Workspace;

  it("needs consent and a resume that is over the chosen length", async () => {
    render(<App />);
    await openTailoring();
    await waitFor(() => {
      expect(screen.getByLabelText("Provider ready")).toBeInTheDocument();
    });
    expect(screen.getByLabelText("Shorten to")).toHaveValue("2");
    expect(screen.getByText(/certifications,/)).toBeVisible();
    expect(suggestButton()).toBeDisabled();
    giveConsent();
    expect(suggestButton()).toBeEnabled();

    fireEvent.click(screen.getByRole("button", { name: /Short resume/ }));
    await openTailoring();
    giveConsent();
    expect(suggestButton()).toBeDisabled();
    expect(
      screen.getByText(/This resume already fits: about 1 page/),
    ).toBeVisible();
    expect(platform.suggestBulletCuts).not.toHaveBeenCalled();
  });

  it("creates a shorter copy from the ticked highlights and keeps the original", async () => {
    render(<App />);
    await openTailoring();
    fireEvent.change(screen.getByLabelText(/Refinement feedback/), {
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
    const status = within(region).getByRole("status");
    expect(status).toHaveTextContent("The copy would be about 2 pages.");
    expect(status).not.toHaveTextContent("still over");
    const forTwoPages = tickCount(region);

    fireEvent.change(screen.getByLabelText("Shorten to"), {
      target: { value: "1" },
    });
    expect(tickCount(region)).toBeGreaterThan(forTwoPages);
    fireEvent.change(screen.getByLabelText("Shorten to"), {
      target: { value: "2" },
    });
    expect(tickCount(region)).toBe(forTwoPages);
    expect(platform.suggestBulletCuts).toHaveBeenCalledTimes(1);

    fireEvent.click(first);
    expect(status).toHaveTextContent(`${forTwoPages - 1} of 49 ticked`);
    expect(status).toHaveTextContent("still over two pages");
    fireEvent.click(first);

    const before = structuredClone(long);
    fireEvent.click(
      within(region).getByRole("button", { name: "Create shorter copy" }),
    );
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

  it("says what length remains when every suggestion is not enough", async () => {
    vi.mocked(platform.suggestBulletCuts).mockResolvedValue({
      cuts: rankOldestFirst(long).cuts.slice(0, 7),
    });
    render(<App />);
    await openTailoring();
    await requestCuts();
    const region = await review();
    expect(tickCount(region)).toBe(6);
    expect(within(region).getByRole("status")).toHaveTextContent(
      /about [3-9] pages\. That is still over two pages/,
    );
  });

  it("will not create a copy with nothing ticked or after an edit", async () => {
    vi.mocked(platform.suggestBulletCuts).mockResolvedValue({
      cuts: rankOldestFirst(long).cuts.slice(0, 1),
    });
    render(<App />);
    await openTailoring();
    await requestCuts();
    const region = await review();
    const create = within(region).getByRole("button", {
      name: "Create shorter copy",
    });
    const box = within(region).getByRole("checkbox");
    fireEvent.click(box);
    expect(create).toBeDisabled();
    fireEvent.click(box);
    expect(create).toBeEnabled();

    fireEvent.change(screen.getByLabelText("Job description"), {
      target: { value: "A new role." },
    });
    expect(create).toBeDisabled();
    expect(within(region).getByText(/out of date/)).toBeVisible();
    fireEvent.click(create);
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
    await openTailoring();
    await requestCuts();
    fireEvent.click(
      within(await review()).getByRole("button", {
        name: "Create shorter copy",
      }),
    );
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
    await openTailoring();
    await requestCuts();
    expect(
      await screen.findByRole("button", { name: "Ranking highlights…" }),
    ).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: /My resumes/ }));
    const card = screen
      .getAllByRole("button", { name: /Short resume/ })
      .find((button) => button.classList.contains("library-card-open"));
    fireEvent.click(card as HTMLElement);
    await openTailoring();
    answer(rankOldestFirst(long));
    await waitFor(() => expect(suggestButton()).toBeInTheDocument());
    expect(
      screen.queryByRole("region", { name: "Cut suggestions" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(/Cut suggestions are ready/),
    ).not.toBeInTheDocument();

    const openFromSidebar = (name: RegExp) =>
      fireEvent.click(screen.getByRole("button", { name }));
    openFromSidebar(new RegExp(LONG_TITLE));
    await openTailoring();
    await requestCuts();
    await review();
    openFromSidebar(/Short resume/);
    await openTailoring();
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
      await openTailoring();
      await requestCuts();
      for (const title of [/Short resume/, new RegExp(LONG_TITLE)]) {
        fireEvent.click(screen.getByRole("button", { name: /My resumes/ }));
        const card = screen
          .getAllByRole("button", { name: title })
          .find((button) => button.classList.contains("library-card-open"));
        fireEvent.click(card as HTMLElement);
      }
      await openTailoring();
      await act(async () => settle());

      expect(suggestButton()).toBeInTheDocument();
      expect(
        screen.queryByRole("region", { name: "Cut suggestions" }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByText(/Cut suggestions are ready|Late failure/),
      ).not.toBeInTheDocument();
      giveConsent();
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
    await openTailoring();
    await requestCuts();
    fireEvent.click(
      await screen.findByRole("button", { name: "Cancel request" }),
    );
    await waitFor(() => expect(suggestButton()).toBeInTheDocument());
    expect(platform.cancelAiRequest).toHaveBeenCalled();
    expect(
      screen.getByRole("checkbox", { name: /Send this content to/ }),
    ).not.toBeChecked();
    expect(suggestButton()).toBeDisabled();
    await act(async () => answer(rankOldestFirst(long)));
    expect(
      screen.queryByRole("region", { name: "Cut suggestions" }),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByText(/Cut suggestions are ready/),
    ).not.toBeInTheDocument();

    vi.mocked(platform.suggestBulletCuts).mockRejectedValueOnce(
      new Error("AI suggested cutting the same highlight twice"),
    );
    await requestCuts();
    expect(
      await screen.findByText(/cutting the same highlight twice/),
    ).toBeVisible();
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
  const openTab = async (name: string) =>
    fireEvent.click(await screen.findByRole("tab", { name }));
  const openFromLibrary = (title: string) => {
    fireEvent.click(screen.getByRole("button", { name: /My resumes/ }));
    const card = screen
      .getAllByRole("button", { name: new RegExp(title) })
      .find((button) => button.classList.contains("library-card-open"));
    fireEvent.click(card as HTMLElement);
  };
  const ready = () =>
    waitFor(() =>
      expect(screen.getByLabelText("Provider ready")).toBeInTheDocument(),
    );

  const actions = [
    {
      name: "whole-resume rewrite",
      tab: "Tailor & Coach",
      consent: /Send this content to/,
      button: "Polish my resume",
      region: "Copilot suggestions",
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
      tab: "Tailor & Coach",
      consent: /Send this content to/,
      button: "Suggest 3 summary angles",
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
      tab: "Tailor & Coach",
      consent: /Send this content to/,
      button: "Tailor role",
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
      tab: "Content",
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

  async function begin(action: (typeof actions)[number]) {
    const answer = action.start();
    render(<App />);
    await openTab("Tailor & Coach");
    await ready();
    await openTab(action.tab);
    fireEvent.click(screen.getByRole("checkbox", { name: action.consent }));
    fireEvent.click(screen.getByRole("button", { name: action.button }));
    await screen.findByRole("button", { name: "Cancel request" });
    return answer;
  }

  it.each(actions)(
    "drops a late $name answer after another resume is opened",
    async (action) => {
      const answer = await begin(action);
      openFromLibrary("Second resume");
      await openTab(action.tab);
      await act(async () => answer());
      expect(screen.queryByText(/ready to review/)).not.toBeInTheDocument();
      openFromLibrary("First resume");
      await openTab(action.tab);
      expect(screen.queryByText(/Late summary|Late group/)).toBeNull();
      expect(
        screen.queryByRole("region", { name: action.region }),
      ).not.toBeInTheDocument();
      expect(
        screen.queryByRole("button", { name: "Cancel request" }),
      ).not.toBeInTheDocument();
    },
  );

  it.each(actions)(
    "keeps a pending $name answer when the same resume is reopened",
    async (action) => {
      const answer = await begin(action);
      openFromLibrary("First resume");
      await act(async () => answer());
      expect(screen.getByText(/ready to review/)).toBeVisible();
    },
  );

  it.each(actions)("clears $name consent when cancelled", async (action) => {
    await begin(action);
    fireEvent.click(screen.getByRole("button", { name: "Cancel request" }));
    await screen.findByText(/AI request cancelled/);
    expect(
      screen.getByRole("checkbox", { name: action.consent }),
    ).not.toBeChecked();
    expect(screen.getByRole("button", { name: action.button })).toBeDisabled();
  });

  it("clears APR analysis and refinement consent when cancelled", async () => {
    vi.mocked(platform.analyzeAccomplishment).mockReturnValueOnce(
      new Promise(() => undefined),
    );
    render(<App />);
    await openTab("Tailor & Coach");
    await ready();
    fireEvent.click(screen.getByRole("button", { name: /APR Bullet Coach/ }));
    selectFirstAprAccomplishment();
    const consent = () =>
      screen.getByRole("checkbox", { name: /Send this selected bullet/ });
    const cancel = async () => {
      fireEvent.click(
        await screen.findByRole("button", { name: "Cancel request" }),
      );
      await screen.findByText(/AI request cancelled/);
    };
    fireEvent.click(consent());
    fireEvent.click(
      screen.getByRole("button", { name: "Confirm APR analysis" }),
    );
    await cancel();
    expect(consent()).not.toBeChecked();

    vi.mocked(platform.analyzeAccomplishment).mockImplementation(
      async (target) => ({
        target,
        action: { status: "clear", feedback: "Specific." },
        project: { status: "clear", feedback: "Specific." },
        result: { status: "missing", feedback: "Add one." },
        questions: ["What changed?"],
      }),
    );
    vi.mocked(platform.refineAccomplishment).mockReturnValue(
      new Promise(() => undefined),
    );
    fireEvent.click(consent());
    fireEvent.click(
      screen.getByRole("button", { name: "Confirm APR analysis" }),
    );
    await screen.findByRole("region", { name: "APR analysis" });
    fireEvent.change(screen.getByLabelText("Answer 1"), {
      target: { value: "Fewer support tickets." },
    });
    const refineConsent = () =>
      screen.getByRole("checkbox", { name: /Send these nonblank answers/ });
    fireEvent.click(refineConsent());
    fireEvent.click(screen.getByRole("button", { name: /Refine|refinement/ }));
    await cancel();
    expect(refineConsent()).not.toBeChecked();
  });

  it("names the fact-check provider wherever content is sent to it", async () => {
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
    render(<App />);
    await openTab("Tailor & Coach");
    await screen.findByRole("checkbox", {
      name: /Send this content to GitHub Copilot CLI, and my resume facts to Google Gemini API/,
    });
    expect(
      screen.getByText(/Google Gemini API also receives .* to fact-check/),
    ).toHaveTextContent("Cut suggestions are not fact-checked");

    fireEvent.click(screen.getByRole("button", { name: /APR Bullet Coach/ }));
    selectFirstAprAccomplishment();
    expect(
      screen.getByRole("checkbox", {
        name: /to GitHub Copilot CLI, and the role and bullet to Google Gemini API, for this APR request/,
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByText(/Google Gemini API also receives .* to fact-check/),
    ).toBeVisible();

    await openTab("Content");
    expect(
      screen.getByRole("checkbox", { name: /Send my skills list/ }),
    ).toHaveAccessibleName(expect.not.stringContaining("Gemini"));
  });

  it.each([
    {
      change: "a fact-check provider is added",
      edit: () =>
        fireEvent.click(
          screen.getByRole("button", {
            name: "Second-model factual grounding check",
          }),
        ),
    },
    {
      change: "the primary provider changes",
      edit: () =>
        fireEvent.change(screen.getByLabelText("Primary AI provider"), {
          target: { value: "ollama" },
        }),
    },
  ])("clears earlier consent when $change", async ({ edit }) => {
    render(<App />);
    await openTab("Tailor & Coach");
    await ready();
    const box = () =>
      screen.getByRole("checkbox", { name: /Send this content to/ });
    fireEvent.click(box());
    expect(box()).toBeChecked();

    fireEvent.click(screen.getByRole("button", { name: /Provider Setup/ }));
    await act(async () => edit());
    expect(platform.saveAiSettings).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: /Role Tailoring/ }));
    expect(box()).not.toBeChecked();
    expect(
      screen.getByRole("button", { name: "Polish my resume" }),
    ).toBeDisabled();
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
  });

  it("says exactly what the fact-checker receives from an APR request", async () => {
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
    first.jobDescription = "Requires GraphQL and design systems expertise.";
    render(<App />);
    await openTab("Tailor & Coach");
    fireEvent.click(
      await screen.findByLabelText("Coach accomplishment for graphql"),
    );
    selectFirstAprAccomplishment();
    expect(
      await screen.findByText(
        /Google Gemini API also receives the role, bullet, and AI rewrite/,
      ),
    ).toBeVisible();
    expect(
      screen.getByRole("checkbox", {
        name: /with target keyword “graphql”\) to GitHub Copilot CLI, and the role and bullet to Google Gemini API,/,
      }),
    ).toBeInTheDocument();
  });

  it("leaves fact-checking out of the consent text when it is off", async () => {
    render(<App />);
    await openTab("Tailor & Coach");
    await screen.findByRole("checkbox", {
      name: /Send this content to GitHub Copilot CLI for this request/,
    });
    expect(screen.queryByText(/also receives/)).not.toBeInTheDocument();
  });
});
