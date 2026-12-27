import { describe, expect, it } from "vitest";
import { auditResume, findBulletAtsIssues } from "./audit";
import { hasMeasuredResult } from "./measuredResults";
import { computeWordDiff } from "./diff";
import { createDocxBytes } from "./docxExport";
import {
  addKeywordToSkills,
  applyAprRewrite,
  applyPartialProposal,
  applyProposal,
  applyRoleTailorProposal,
  applySkillGroupsProposal,
  buildTailoredResumeFromLibrary,
  countPdfPages,
  createResume,
  defaultProposalSelection,
  documentFilename,
  estimatePageCount,
  exampleResume,
  findUngroupedSkills,
  formatPhoneNumber,
  formatYearMonth,
  getPdfMetrics,
  initialWorkspace,
  isExperienceOutOfSync,
  jobKeywords,
  MAX_WORKSPACE_BYTES,
  mergeAiImportedStructure,
  normalizeAprAnswers,
  normalizeExternalUrl,
  parseWorkspace,
  pullExperienceFromLibrary,
  restoreJobKeyword,
  resumeReadiness,
  resumeTotalSkillCount,
  resumeWithoutCuts,
  selectCutsForPages,
  skipJobKeyword,
  syncResumeToCareerLibrary,
  trimmedResumeTitle,
  validateCutProposal,
  validateProposal,
  validateRoleTailorProposal,
  validateSkillGroupsProposal,
  validateAprAnalysis,
  validateAprQuestionAnswers,
  validateAprRefinement,
  validateAprTarget,
  WORKSPACE_VERSION,
  type CutPosition,
} from "./model";
import {
  extractDocxLines,
  parseResumeLinesToDraft,
  redactImportLinesForAi,
} from "./resumeImport";
import { loadUiPreferences, saveUiPreferences } from "./uiPreferences";

describe("workspace validation", () => {
  it("round trips a workspace and keeps empty resumes valid", () => {
    const workspace = initialWorkspace();
    expect(parseWorkspace(JSON.stringify(workspace))).toEqual(workspace);
  });

  it("upgrades version-1 workspaces created before v2 fields existed", () => {
    const legacyV1 = {
      version: 1,
      activeResumeId: "legacy-1",
      resumes: [
        {
          id: "legacy-1",
          title: "Legacy Resume",
          updatedAt: "2026-09-15T00:00:00.000Z",
          basics: {
            name: "Alex",
            headline: "Designer",
            email: "alex@example.com",
            phone: "",
            location: "Remote",
            website: "",
          },
          summary: "Thoughtful product designer.",
          experience: [],
          education: [],
          skills: ["Figma"],
          jobDescription: "",
          template: "editorial",
          accent: "teal",
        },
      ],
    };
    const migrated = parseWorkspace(JSON.stringify(legacyV1));
    expect(migrated.version).toBe(WORKSPACE_VERSION);
    expect(migrated.resumes[0].basics.github).toBe("");
    expect(migrated.resumes[0].pageSize).toBe("a4");
    expect(migrated.resumes[0].density).toBe("standard");
    expect(migrated.resumes[0].textSize).toBe("small");
    expect(migrated.resumes[0].boldResults).toBe(false);
    expect(migrated.resumes[0].projects).toEqual([]);
    expect(migrated.careerLibrary.experiences).toEqual([]);
  });

  it("rejects corrupt data, future versions, missing selections, and duplicate IDs", () => {
    const workspace = initialWorkspace();
    expect(() => parseWorkspace("{broken")).toThrow();
    expect(() =>
      parseWorkspace(JSON.stringify({ ...workspace, version: 3 })),
    ).toThrow();
    expect(() =>
      parseWorkspace(
        JSON.stringify({ ...workspace, activeResumeId: "missing" }),
      ),
    ).toThrow();
    expect(() =>
      parseWorkspace(
        JSON.stringify({
          ...workspace,
          resumes: [workspace.resumes[0], workspace.resumes[0]],
        }),
      ),
    ).toThrow();
  });

  it("rejects oversized imports before parsing", () => {
    expect(() => parseWorkspace("x".repeat(MAX_WORKSPACE_BYTES + 1))).toThrow(
      "2 MB",
    );
  });

  it("rejects duplicate entries and unknown fields", () => {
    const resume = exampleResume();
    const workspace = {
      version: 1,
      activeResumeId: resume.id,
      resumes: [resume],
    };
    resume.experience.push(resume.experience[0]);
    expect(() => parseWorkspace(JSON.stringify(workspace))).toThrow(
      "Duplicate experience",
    );
    expect(() =>
      parseWorkspace(
        JSON.stringify({ ...initialWorkspace(), token: "not-supported" }),
      ),
    ).toThrow();
  });
});

describe("AI proposals", () => {
  it("rejects rewrites that add, merge, or drop highlights", () => {
    const resume = exampleResume();
    const [first, ...others] = resume.experience;
    const respond = (bullets: string[]) => ({
      summary: resume.summary,
      experience: [
        { id: first.id, bullets },
        ...others.map(({ id, bullets: kept }) => ({ id, bullets: kept })),
      ],
      projects: [],
      notes: [],
    });
    const role = (bullets: string[]) => ({
      entryId: first.id,
      bullets,
      notes: [],
    });
    const same = first.bullets.map((bullet) => `Edited: ${bullet}`);
    expect(() => validateProposal(respond(same), resume)).not.toThrow();
    expect(() =>
      validateRoleTailorProposal(role(same), resume, first.id),
    ).not.toThrow();
    for (const bullets of [same.slice(1), [...same, "Extra."]]) {
      expect(() => validateProposal(respond(bullets), resume)).toThrow(
        /number of highlights/,
      );
      expect(() =>
        validateRoleTailorProposal(role(bullets), resume, first.id),
      ).toThrow(/number of highlights/);
    }

    const project = {
      id: "project-1",
      name: "Studio",
      subtitle: "",
      url: "",
      startDate: "",
      endDate: "",
      bullets: ["Shipped exports.", "Added imports."],
    };
    const withProject = { ...resume, projects: [project] };
    const merged = ["Shipped exports and imports."];
    expect(() =>
      validateProposal(
        {
          ...respond(first.bullets),
          projects: [{ id: project.id, bullets: merged }],
        },
        withProject,
      ),
    ).toThrow(/number of highlights/);
    expect(() =>
      validateRoleTailorProposal(
        { entryId: project.id, bullets: merged, notes: [] },
        withProject,
        project.id,
      ),
    ).toThrow(/number of highlights/);
  });

  it("applies only summary and matched highlights, preserving facts and order", () => {
    const resume = exampleResume();
    const proposal = {
      summary: "A clearer, factual summary.",
      experience: [...resume.experience].reverse().map((entry) => ({
        id: entry.id,
        bullets: entry.bullets.map((_, i) => `Rewritten ${entry.role} ${i}`),
      })),
      notes: ["Review this text."],
    };
    const updated = applyProposal(resume, proposal);
    expect(updated.basics).toEqual(resume.basics);
    expect(updated.skills).toEqual(resume.skills);
    expect(updated.education).toEqual(resume.education);
    expect(updated.experience[0].company).toEqual(resume.experience[0].company);
    expect(updated.experience[0].bullets).toEqual(
      resume.experience[0].bullets.map(
        (_, i) => `Rewritten ${resume.experience[0].role} ${i}`,
      ),
    );
    expect(resume.summary).not.toEqual(updated.summary);
  });

  describe("APR accomplishment analysis", () => {
    it("validates exact targets and applies only the selected bullet", () => {
      const resume = exampleResume();
      const target = {
        resumeId: resume.id,
        experienceId: resume.experience[0].id,
        bulletIndex: 1,
        role: resume.experience[0].role,
        bullet: resume.experience[0].bullets[1],
      };
      expect(validateAprTarget(target, resume)).toEqual(target);
      const updated = applyAprRewrite(
        resume,
        target,
        "Built a shared, accessible design system with engineering partners.",
      );
      expect(updated.experience[0].bullets[1]).toContain("accessible");
      expect(updated.experience[0].bullets[0]).toBe(
        resume.experience[0].bullets[0],
      );
      expect(updated.experience[1]).toEqual(resume.experience[1]);
      expect(updated.basics).toEqual(resume.basics);
      expect(updated.summary).toBe(resume.summary);
    });

    it("rejects stale, malformed, oversized, and mismatched APR data", () => {
      const resume = exampleResume();
      const target = {
        resumeId: resume.id,
        experienceId: resume.experience[0].id,
        bulletIndex: 0,
        role: resume.experience[0].role,
        bullet: resume.experience[0].bullets[0],
      };
      const analysis = {
        target,
        action: { status: "clear" as const, feedback: "Specific action." },
        project: { status: "partial" as const, feedback: "Add context." },
        result: {
          status: "missing" as const,
          feedback: "Add supported impact.",
        },
        rewrite: "Led a focused onboarding redesign.",
        questions: ["What changed after the redesign?"],
      };
      expect(validateAprAnalysis(analysis, target)).toEqual(analysis);
      const analysisWithoutRewrite: Omit<typeof analysis, "rewrite"> & {
        rewrite?: string;
      } = { ...analysis };
      delete analysisWithoutRewrite.rewrite;
      expect(
        validateAprAnalysis(analysisWithoutRewrite, target).rewrite,
      ).toBeUndefined();
      expect(() =>
        validateAprAnalysis(
          { ...analysis, target: { ...target, bulletIndex: 1 } },
          target,
        ),
      ).toThrow("different highlight");
      expect(() =>
        validateAprAnalysis({ ...analysis, invented: true }, target),
      ).toThrow();
      expect(() =>
        validateAprAnalysis(
          { ...analysis, questions: Array(6).fill("Question?") },
          target,
        ),
      ).toThrow();
      expect(() =>
        validateAprAnalysis(
          { ...analysis, questions: ["Duplicate?", "Duplicate?"] },
          target,
        ),
      ).toThrow("unique");
      expect(() =>
        validateAprTarget({ ...target, bullet: "x".repeat(2_001) }, resume),
      ).toThrow();
      expect(() => applyAprRewrite(resume, target, target.bullet)).toThrow(
        "changed",
      );
      expect(() =>
        validateAprTarget({ ...target, role: "Changed role" }, resume),
      ).toThrow("no longer matches your resume");
    });

    it("normalizes ordered nonblank APR answers and validates refinement echoes", () => {
      const resume = exampleResume();
      const target = {
        resumeId: resume.id,
        experienceId: resume.experience[0].id,
        bulletIndex: 0,
        role: resume.experience[0].role,
        bullet: resume.experience[0].bullets[0],
      };
      const questions = ["What changed?", "Who benefited?", "How was it done?"];
      const answers = normalizeAprAnswers(questions, [
        "  Faster onboarding.  ",
        "",
        " With usability tests. ",
      ]);
      expect(answers).toEqual([
        { question: questions[0], answer: "Faster onboarding." },
        { question: questions[2], answer: "With usability tests." },
      ]);
      expect(validateAprQuestionAnswers(questions, answers)).toEqual(answers);
      const refinement = {
        target,
        answers,
        rewrite:
          "Led an onboarding redesign validated through usability testing.",
      };
      expect(validateAprRefinement(refinement, target, answers)).toEqual(
        refinement,
      );
    });

    it("rejects invalid APR answer binding, limits, and refinement data", () => {
      const resume = exampleResume();
      const target = {
        resumeId: resume.id,
        experienceId: resume.experience[0].id,
        bulletIndex: 0,
        role: resume.experience[0].role,
        bullet: resume.experience[0].bullets[0],
      };
      const questions = ["First?", "Second?"];
      expect(() => normalizeAprAnswers(questions, [""])).toThrow("match");
      expect(() =>
        normalizeAprAnswers(["Duplicate?", "Duplicate?"], ["a", "b"]),
      ).toThrow("unique");
      expect(() =>
        validateAprQuestionAnswers(questions, [
          { question: "Second?", answer: "two" },
          { question: "First?", answer: "one" },
        ]),
      ).toThrow("display order");
      expect(() =>
        validateAprQuestionAnswers(questions, [
          { question: "First?", answer: "one" },
          { question: "First?", answer: "again" },
        ]),
      ).toThrow("duplicated");
      expect(() =>
        validateAprQuestionAnswers(questions, [
          { question: "Unknown?", answer: "one" },
        ]),
      ).toThrow("unknown");
      expect(() =>
        validateAprQuestionAnswers(questions, [
          { question: "First?", answer: " untrimmed " },
        ]),
      ).toThrow("trimmed");
      expect(() =>
        validateAprQuestionAnswers(questions, [
          { question: "First?", answer: "x".repeat(2_001) },
        ]),
      ).toThrow();
      expect(() => validateAprQuestionAnswers(questions, [])).toThrow();
      const answers = [{ question: "First?", answer: "one" }];
      expect(() =>
        validateAprRefinement(
          { target, answers, rewrite: target.bullet },
          target,
          answers,
        ),
      ).toThrow("changed");
      expect(() =>
        validateAprRefinement(
          {
            target: { ...target, bulletIndex: 1 },
            answers,
            rewrite: "Changed.",
          },
          target,
          answers,
        ),
      ).toThrow("different highlight");
      expect(() =>
        validateAprRefinement(
          {
            target,
            answers: [{ question: "First?", answer: "other" }],
            rewrite: "Changed.",
          },
          target,
          answers,
        ),
      ).toThrow("different answers");
      expect(() =>
        validateAprRefinement(
          { target, answers, rewrite: "Changed.", extra: true },
          target,
          answers,
        ),
      ).toThrow();
    });
  });

  it("rejects unknown, duplicate, missing and extra factual fields", () => {
    const resume = exampleResume();
    const entries = resume.experience.map((entry) => ({
      id: entry.id,
      bullets: entry.bullets,
    }));
    expect(() =>
      validateProposal(
        {
          summary: "",
          experience: entries,
          projects: [{ id: "wrong", bullets: [] }],
          notes: [],
        },
        resume,
      ),
    ).toThrow("entries that don't match your projects");
    expect(() =>
      validateProposal({ summary: "", experience: [], notes: [] }, resume),
    ).toThrow("entries that don't match your experience");
    expect(() =>
      validateProposal(
        { summary: "", experience: [entries[0], entries[0]], notes: [] },
        resume,
      ),
    ).toThrow("entries that don't match your experience");
    expect(() =>
      validateProposal(
        {
          summary: "",
          experience: [{ id: "wrong", bullets: [] }, entries[1]],
          notes: [],
        },
        resume,
      ),
    ).toThrow("entries that don't match your experience");
    expect(() =>
      validateProposal(
        { summary: "", experience: entries, notes: [], skills: ["invented"] },
        resume,
      ),
    ).toThrow();
  });
});

describe("local feedback", () => {
  it.each([
    ["6505550123", "(650) 555-0123"],
    ["650-555-0123", "(650) 555-0123"],
    ["650.555.0123", "(650) 555-0123"],
    ["(650)555-0123", "(650) 555-0123"],
    [" 650\u2013555\u20130123 ", "(650) 555-0123"],
    ["650\u00a0555\u00a00123", "(650) 555-0123"],
    ["(650) 555-0123", "(650) 555-0123"],
    ["16505550123", "+1 (650) 555-0123"],
    ["+1 650 555 0123", "+1 (650) 555-0123"],
    ["+1 (650) 555-0123", "+1 (650) 555-0123"],
  ])("formats the US/Canada phone number %j as %j", (input, expected) => {
    expect(formatPhoneNumber(input)).toBe(expected);
  });

  it.each([
    "",
    "555-0123",
    "650555012",
    "+44 20 7946 0958",
    "+919876543210",
    "98765 43210",
    "0612345678",
    "650-555-0123 ext. 4",
  ])("leaves the phone number %j as typed", (input) => {
    expect(formatPhoneNumber(input)).toBe(input);
  });

  it("formats picker dates and preserves legacy date text", () => {
    expect(formatYearMonth("2026-09")).toBe("Sep 2026");
    expect(formatYearMonth("Present")).toBe("Present");
    expect(formatYearMonth("Spring 2024")).toBe("Spring 2024");
    expect(formatYearMonth("")).toBe("");
  });

  it("does not match partial technical terms or the job description against itself", () => {
    const resume = createResume();
    resume.jobDescription =
      "Java, JavaScript, C++, C#, .NET and React experience.";
    resume.skills = ["JavaScript", "C++"];
    const keywords = jobKeywords(resume);
    expect(keywords.find((item) => item.term === "java")?.matched).toBe(false);
    expect(keywords.find((item) => item.term === "javascript")?.matched).toBe(
      true,
    );
    expect(keywords.find((item) => item.term === "c++")?.matched).toBe(true);
    expect(keywords.find((item) => item.term === "react")?.matched).toBe(false);
  });

  it("handles an empty job and does not manufacture a match score", () => {
    expect(jobKeywords(createResume())).toEqual([]);
    expect(
      resumeReadiness(createResume()).every((item) => !item.complete),
    ).toBe(true);
    expect(
      resumeReadiness(exampleResume()).every((item) => item.complete),
    ).toBe(true);
  });

  it("creates safe, bounded export filenames", () => {
    expect(documentFilename("../../my:resume", "pdf")).toBe("my-resume.pdf");
    expect(documentFilename("My Resume", "docx")).toBe("My-Resume.docx");
    expect(documentFilename("你好", "pdf")).toBe("resumesmith-resume.pdf");
    expect(documentFilename("x".repeat(300), "json").length).toBe(75);
  });

  it("extracts dynamic job keywords and supports skip, restore, and add-skill triage", () => {
    let resume = exampleResume();
    resume.jobDescription =
      "Seeking a Senior Engineer with experience in FastAPI, GraphQL, Kubernetes, and Figma.";
    const initial = jobKeywords(resume);
    expect(initial.find((k) => k.term === "figma")?.matched).toBe(true);
    expect(initial.find((k) => k.term === "fastapi")?.matched).toBe(false);
    expect(initial.find((k) => k.term === "graphql")?.matched).toBe(false);

    resume = skipJobKeyword(resume, "Kubernetes");
    expect(
      jobKeywords(resume).find((k) => k.term === "kubernetes")?.skipped,
    ).toBe(true);

    resume = restoreJobKeyword(resume, "kubernetes");
    expect(
      jobKeywords(resume).find((k) => k.term === "kubernetes")?.skipped,
    ).toBe(false);

    resume = addKeywordToSkills(resume, "FastAPI");
    expect(jobKeywords(resume).find((k) => k.term === "fastapi")?.matched).toBe(
      true,
    );
  });

  it("supports per-bullet selective AI proposal application and word diffs", () => {
    const resume = exampleResume();
    const proposal = {
      summary: "Updated summary.",
      experience: resume.experience.map((entry, idx) => ({
        id: entry.id,
        bullets: entry.bullets.map(
          (b, bIdx) => `Polished ${idx}.${bIdx}: ${b}`,
        ),
      })),
      projects: [],
      notes: [],
    };
    const selection = defaultProposalSelection(resume, proposal);
    selection.summary = false;
    selection.experienceBullets[resume.experience[0].id][0] = false;

    const updated = applyPartialProposal(resume, proposal, selection);
    expect(updated.summary).toBe(resume.summary);
    expect(updated.experience[0].bullets[0]).toBe(
      resume.experience[0].bullets[0],
    );
    expect(updated.experience[0].bullets[1]).toContain("Polished 0.1:");

    const diff = computeWordDiff("Built a tool", "Architected a local tool");
    expect(
      diff.some((s) => s.kind === "removed" && s.text.includes("Built")),
    ).toBe(true);
    expect(diff.some((s) => s.kind === "added")).toBe(true);
  });

  it("upgrades legacy targetJob v2 workspaces without dropping content", () => {
    const legacy = {
      version: 2,
      activeResumeId: "resume-1",
      resumes: [
        {
          id: "resume-1",
          title: "Legacy Resume",
          updatedAt: "2026-09-15T00:00:00Z",
          basics: {
            name: "Alex",
            headline: "Engineer",
            email: "alex@example.com",
            phone: "",
            location: "",
            website: "",
            github: "",
          },
          summary: "Summary text.",
          experience: [],
          education: [],
          skills: ["TypeScript"],
          targetJob: {
            title: "Staff Engineer",
            company: "Acme",
            sourceUrl: "https://example.com/job",
            description: "Build reliable local software.",
          },
          projects: [
            {
              id: "proj-1",
              name: "ResumeSmith",
              role: "Author",
              url: "https://example.com/hireloom",
              startDate: "2025-01",
              endDate: "Present",
              bullets: ["Built offline studio."],
            },
          ],
          certifications: [
            {
              id: "cert-1",
              name: "AWS SA",
              issuer: "AWS",
              date: "2024",
              credentialUrl: "https://example.com/cert",
            },
          ],
          awards: [
            {
              id: "award-1",
              title: "Top Builder",
              issuer: "Acme",
              date: "2025",
              description: "Recognized for reliability.",
            },
          ],
          volunteer: [],
          publications: [],
          languages: [],
          additionalSectionOrder: [
            "projects",
            "certifications",
            "awards",
            "volunteer",
            "publications",
            "languages",
          ],
          template: "editorial",
          accent: "teal",
        },
      ],
    };

    const upgraded = parseWorkspace(JSON.stringify(legacy));
    expect(upgraded.resumes[0].jobDescription).toBe(
      "Build reliable local software.",
    );
    expect(upgraded.resumes[0].projects[0].subtitle).toBe("Author");
    expect(upgraded.resumes[0].certifications[0].url).toBe(
      "https://example.com/cert",
    );
    expect(upgraded.resumes[0].customSections).toHaveLength(1);
    expect(upgraded.resumes[0].customSections[0].title).toBe("Awards");

    const corrupt = structuredClone(legacy);
    (corrupt.resumes[0] as Record<string, unknown>).unknownKey = true;
    expect(() => parseWorkspace(JSON.stringify(corrupt))).toThrow();
  });

  it("runs deterministic resume quality checks without manufacturing fake scores", () => {
    const weak = createResume();
    weak.basics.name = "Casey";
    weak.basics.email = "casey@example.com";
    weak.experience = [
      {
        id: "exp-1",
        role: "Engineer",
        company: "Acme",
        location: "Remote",
        startDate: "2024-06",
        endDate: "2023-01",
        bullets: ["Responsible for backend tasks."],
      },
    ];
    const report = auditResume(weak);
    expect(
      report.items.find((i) => i.id === "strong-action-verbs")?.status,
    ).toBe("warn");
    expect(report.items.find((i) => i.id === "date-consistency")?.status).toBe(
      "warn",
    );
    expect(
      report.items.find((i) => i.id === "ats-friendly-bullets")?.status,
    ).toBe("pass");
  });

  it("flags ATS-unfriendly highlight bullet formatting while passing clean plain-text highlights", () => {
    expect(
      findBulletAtsIssues(
        "Reduced cloud spend by 32% ($140k/yr) across 12 services using AWS Graviton — zero downtime.",
      ),
    ).toEqual([]);
    expect(findBulletAtsIssues("• Built **distributed** services 🚀")).toEqual([
      "manual bullet prefix",
      "Markdown syntax",
      "emojis, arrows, or decorative symbols",
    ]);
    expect(
      findBulletAtsIssues(
        "Shipped billing API\nSee https://example.com/spec | Java | Kafka | AWS",
      ),
    ).toEqual([
      "embedded line breaks or tabs",
      "raw URL",
      "pipe-separated columns",
    ]);
    expect(findBulletAtsIssues("Improved latency\u200Bby 40%")).toEqual([
      "hidden control characters",
    ]);

    const resume = exampleResume();
    expect(
      auditResume(resume).items.find((i) => i.id === "ats-friendly-bullets")
        ?.status,
    ).toBe("pass");

    resume.experience[0].bullets[0] =
      "• Led **checkout** redesign 🚀 for https://example.com";
    const check = auditResume(resume).items.find(
      (i) => i.id === "ats-friendly-bullets",
    );
    expect(check?.status).toBe("warn");
    expect(check?.detail).toContain("manual bullet prefix");
    expect(check?.detail).toContain("Markdown syntax");
    expect(check?.detail).toContain("raw URL");
    expect(check?.findings).toHaveLength(1);
    expect(check?.findings?.[0]).toMatchObject({
      section: "experience",
      entryId: resume.experience[0].id,
      location: expect.stringContaining("Highlight 1.1"),
      reason: expect.stringContaining("manual bullet prefix"),
    });

    resume.experience[0].bullets[0] = "A".repeat(245);
    const lengthCheck = auditResume(resume).items.find(
      (i) => i.id === "bullet-length",
    );
    expect(lengthCheck?.status).toBe("warn");
    expect(lengthCheck?.findings?.[0]).toMatchObject({
      section: "experience",
      entryId: resume.experience[0].id,
      reason: "245 chars (max 220)",
    });
  });

  it("syncs items to Career Library, detects drift, pulls updates, and builds variants", () => {
    let workspace = initialWorkspace();
    const resume = {
      ...exampleResume(),
      id: workspace.activeResumeId,
      projects: [
        {
          id: "proj-1",
          name: "ResumeSmith",
          subtitle: "Creator",
          url: "github.com/jinloes/hireloom",
          startDate: "2025-01",
          endDate: "Present",
          bullets: ["Built local-first resume studio."],
        },
      ],
    };
    workspace = { ...workspace, resumes: [resume] };
    workspace = syncResumeToCareerLibrary(workspace, resume.id);
    expect(workspace.careerLibrary.experiences).toHaveLength(2);
    expect(workspace.careerLibrary.projects).toHaveLength(1);

    const linkedExp = workspace.resumes[0].experience[0];
    expect(linkedExp.libraryId).toBeDefined();
    expect(isExperienceOutOfSync(linkedExp, workspace.careerLibrary)).toBe(
      false,
    );

    const edited = { ...linkedExp, role: "Principal Product Designer" };
    expect(isExperienceOutOfSync(edited, workspace.careerLibrary)).toBe(true);

    const restored = pullExperienceFromLibrary(
      {
        ...workspace.resumes[0],
        experience: [edited, workspace.resumes[0].experience[1]],
      },
      edited.id,
      workspace.careerLibrary,
    );
    expect(restored.experience[0].role).toBe("Senior Product Designer");

    const variant = buildTailoredResumeFromLibrary({
      baseResume: workspace.resumes[0],
      library: workspace.careerLibrary,
      title: "Focused Design Variant",
      experienceIds: [workspace.careerLibrary.experiences[0].id],
      projectIds: [workspace.careerLibrary.projects[0].id],
      educationIds: [workspace.careerLibrary.education[0].id],
      certificationIds: [],
      skillGroupIds: [],
      jobDescription: "Staff Product Designer with Figma",
    });
    expect(variant.experience).toHaveLength(1);
    expect(variant.projects).toHaveLength(1);
    expect(variant.title).toBe("Focused Design Variant");
  });

  it("exports valid DOCX archives and imports DOCX resume content locally", async () => {
    const source = exampleResume();
    source.projects = [
      {
        id: "proj-docx",
        name: "Design System Kit",
        subtitle: "Maintainer · Figma, React",
        url: "",
        startDate: "2023-03",
        endDate: "Present",
        bullets: ["Adopted across 4 product squads."],
      },
    ];
    source.skillGroups = [
      {
        id: "sg-1",
        category: "Design",
        items: ["Figma", "Prototyping", "Accessibility"],
      },
    ];
    source.pageSize = "letter";
    source.density = "compact";

    const bytes = await createDocxBytes(source);
    expect(Array.from(bytes.slice(0, 4))).toEqual([0x50, 0x4b, 0x03, 0x04]);

    const lines = await extractDocxLines(bytes);
    const imported = parseResumeLinesToDraft(
      lines,
      "Alex_Morgan_Resume.docx",
      "docx",
    );
    expect(imported.resume.basics.name).toBe("Alex Morgan");
    expect(imported.resume.basics.email).toBe("alex@example.com");
    expect(imported.resume.experience.length).toBeGreaterThanOrEqual(2);
    expect(imported.resume.projects).toHaveLength(1);
    expect(imported.resume.education).toHaveLength(1);
    expect(
      imported.resume.skillGroups.some((g) => g.category === "Design"),
    ).toBe(true);
  });

  it("writes an ATS-readable phone number to DOCX and reads it back", async () => {
    const source = exampleResume();
    source.basics.phone = "6505550123";
    const lines = await extractDocxLines(await createDocxBytes(source));
    expect(lines.join("\n")).toContain("alex@example.com | (650) 555-0123 | ");
    expect(
      parseResumeLinesToDraft(lines, "resume.docx", "docx").resume.basics.phone,
    ).toBe("(650) 555-0123");
  });

  it.each([
    ["650.555.0123", "(650) 555-0123"],
    ["6505550123", "(650) 555-0123"],
    ["(650)555-0123", "(650) 555-0123"],
    ["650\u2013555\u20130123", "(650) 555-0123"],
    ["16505550123", "+1 (650) 555-0123"],
    ["+16505550123", "+1 (650) 555-0123"],
    ["+44 20 7946 0958", "+44 20 7946 0958"],
    ["+44 (0)20 7946 0958", "+44 (0)20 7946 0958"],
    ["+919876543210", "+919876543210"],
  ])(
    "imports the phone number %j without mistaking it for a location, and hides it from AI",
    (typed, phone) => {
      for (const header of [
        [`alex@example.com | ${typed} | Portland, OR`],
        [typed, "alex@example.com | Portland, OR"],
      ]) {
        const lines = ["Alex Morgan", ...header];
        const { basics } = parseResumeLinesToDraft(
          lines,
          "resume.pdf",
          "pdf",
        ).resume;
        expect(basics).toMatchObject({
          name: "Alex Morgan",
          headline: "",
          phone,
          location: "Portland, OR",
        });
        expect(redactImportLinesForAi(lines)).toEqual(
          lines.map((line) =>
            line
              .replace(typed, "[REDACTED_PHONE]")
              .replace("alex@example.com", "[REDACTED_EMAIL]"),
          ),
        );
      }
    },
  );

  it("does not take digits in links, email addresses, or resume facts for a phone number", () => {
    const { basics } = parseResumeLinesToDraft(
      [
        "Alex Morgan",
        "6505550123@example.com | https://linkedin.com/in/alex-6505550123 | Portland, OR",
      ],
      "resume.pdf",
      "pdf",
    ).resume;
    expect(basics.phone).toBe("");
    expect(basics.location).toBe("Portland, OR");

    const facts = [
      "Processed 1,250,000,000 events across 2019-2020 and 2021-2022",
      "Raised throughput from 2500000 to 4000000 requests, +150% in 2023",
      "Published ISBN 9781234567897",
    ];
    expect(redactImportLinesForAi(facts)).toEqual(facts);
  });

  it("reads wrapped skills, a separate degree line, and links from a PDF export", () => {
    const lines = [
      "Alex Morgan",
      "alex@morgan.dev | Portland, OR | https://www.linkedin.com/in/alexm/ | https://github.com/alexm",
      "EDUCATION",
      "California Polytechnic State University 2010",
      "B.S. in Computer Science · San Luis Obispo, CA",
      "SKILLS",
      "Tools: Git, GitHub, GitLab, Jenkins, Artifactory, Datadog, Splunk",
      "Public speaking",
      "Backend & Frameworks: Spring Boot, Spring WebFlux, Spring MVC, Spring AI,",
      "Hibernate, gRPC",
      "AI & Integrations: LangGraph, LangChain, Claude Code, Salesforce, Microsoft",
      "Dynamics, Optimizely",
      "Languages: Java, Go",
    ];
    const { resume } = parseResumeLinesToDraft(lines, "resume.pdf", "pdf");
    expect(resume.basics.website).toBe("https://www.linkedin.com/in/alexm/");
    expect(resume.education).toEqual([
      expect.objectContaining({
        school: "California Polytechnic State University",
        degree: "B.S. in Computer Science",
        location: "San Luis Obispo, CA",
        graduation: "2010",
      }),
    ]);
    // "Public speaking" would have fit on the line above, so it did not wrap.
    expect(resume.skillGroups[0].items).toHaveLength(7);
    expect(resume.skillGroups.slice(1).map((group) => group.items)).toEqual([
      [
        "Spring Boot",
        "Spring WebFlux",
        "Spring MVC",
        "Spring AI",
        "Hibernate",
        "gRPC",
      ],
      [
        "LangGraph",
        "LangChain",
        "Claude Code",
        "Salesforce",
        "Microsoft Dynamics",
        "Optimizely",
      ],
      ["Java", "Go"],
    ]);
    expect(resume.skills).toEqual(["Public speaking"]);

    // Word paragraphs never wrap into separate lines, so nothing is rejoined.
    const docx = parseResumeLinesToDraft(lines, "resume.docx", "docx").resume;
    expect(docx.skills).toContain("Hibernate");

    // Without another link, an email's domain is not mistaken for a website.
    const emailOnly = parseResumeLinesToDraft(
      ["Alex Morgan", "alex@morgan.dev | Portland, OR"],
      "resume.pdf",
      "pdf",
    );
    expect(emailOnly.resume.basics.website).toBe("");
    const unspaced = parseResumeLinesToDraft(
      ["Jane Doe", "linkedin.com/in/jane|jane@x.com"],
      "resume.pdf",
      "pdf",
    );
    expect(unspaced.resume.basics.website).toBe("linkedin.com/in/jane");
  });

  it("counts measured results and scale, but not goals, verbs, or product numbers", () => {
    for (const measured of [
      "Cut resolution time 32% and saved 44,000 hours.",
      "Lifted identification rates from 25% to 91%.",
      "Engineered chat routing across 4 services.",
      "Designed a filtering framework across 9 gRPC APIs.",
      "Increased throughput 10x for daily visitors.",
      "Reduced load times to under 50ms.",
      "Led 5 engineers through a launch.",
      "Saved $2M a year, targeting 40% more next year.",
      "Doubled weekly signups.",
      "Improved ad targeting by 32%.",
      "Reduced projected cloud spend by 30%.",
      "Supported 2000 users during rollout.",
      "Managed a team of 12.",
      "Led a 5-person team.",
      "Coordinated 3-5 teams across regions.",
      "Cut AWS costs, saving 3.7 days per release.",
    ]) {
      expect(hasMeasuredResult(measured), measured).toBe(true);
    }
    for (const unmeasured of [
      "Automated deployments and improved reliability.",
      "Automated billing inquiries, targeting 3,700 quarterly escalations.",
      "Integrated Microsoft Dynamics 365 with billing.",
      "Migrated services to Java 17 and AWS S3.",
      "Launched AppDefense Cloud Manager v1.0 in 2018.",
      "Replaced the regex engine with PCRE2.",
      "Integrated GPT-4 into the support workflow.",
      "Enabled HTTP/2 and gRPC.",
      "Provided 24/7 support.",
      "Upgraded services from Java 8 to 17 with no downtime.",
      "Migrated to Java 17+ and OAuth 2.0 flows.",
      "Supported the platform from 2019 to 2021 across regions.",
      "Redesigned onboarding, projected to save 30% of setup time.",
    ]) {
      expect(hasMeasuredResult(unmeasured), unmeasured).toBe(false);
    }
  });

  it("warns about long resumes and small text, and grows PDF text on request", () => {
    const resume = exampleResume();
    const find = (id: string) =>
      auditResume(resume).items.find((item) => item.id === id);
    expect(estimatePageCount(resume).pages).toBe(1);
    expect(find("resume-length")?.status).toBe("pass");
    expect(find("text-size")).toMatchObject({ status: "info" });

    // A short last section that just fits must not count as another page.
    const filler = structuredClone(resume);
    filler.experience = [];
    filler.education = [];
    let previous = estimatePageCount(filler);
    while (previous.pages === 1) {
      filler.summary += "\nword ".repeat(20);
      const next = estimatePageCount(filler);
      if (next.pages === 2)
        expect(previous.fillRatioLastPage).toBeGreaterThan(0.98);
      previous = next;
    }

    resume.textSize = "large";
    expect(getPdfMetrics("standard", "large").fontSize).toBe(10.5);
    expect(find("text-size")?.status).toBe("pass");

    resume.experience = Array.from({ length: 20 }, (_, index) => ({
      ...resume.experience[0],
      id: `experience-${index}`,
    }));
    expect(find("resume-length")?.status).toBe("warn");
  });

  it("redacts contact PII before AI import cleanup and preserves local contact fields on merge", () => {
    const rawLines = [
      "Alex Morgan",
      "alex.morgan@example.com | (555) 234-5678 | https://linkedin.com/in/alex-morgan | github.com/alexm",
      "Senior Engineer · Acme Corp · 2023-01 – Present",
      "• Built distributed Rust services.",
    ];
    const redacted = redactImportLinesForAi(rawLines);
    expect(redacted.join("\n")).not.toContain("alex.morgan@example.com");
    expect(redacted.join("\n")).not.toContain("234-5678");
    expect(redacted.join("\n")).not.toContain("linkedin.com");
    expect(redacted.join("\n")).not.toContain("github.com");
    expect(redacted[1]).toContain("[REDACTED_EMAIL]");
    expect(redacted[1]).toContain("[REDACTED_PHONE]");
    expect(redacted[1]).toContain("[REDACTED_URL]");

    const base = createResume();
    base.basics.name = "Alex Morgan";
    base.basics.email = "alex.morgan@example.com";
    base.basics.phone = "555-234-5678";
    base.basics.website = "https://linkedin.com/in/alex-morgan";
    base.basics.github = "https://github.com/alexm";

    const merged = mergeAiImportedStructure(base, {
      headline: "Senior Systems Engineer",
      summary: "Distributed systems specialist.",
      experience: [
        {
          role: "Senior Engineer",
          company: "Acme Corp",
          location: "Remote",
          startDate: "2023-01",
          endDate: "Present",
          bullets: ["Built distributed Rust services."],
        },
      ],
      projects: [],
      education: [],
      certifications: [],
      skillGroups: [{ category: "Languages", items: ["Rust", "TypeScript"] }],
      skills: ["gRPC"],
    });
    expect(merged.basics.email).toBe("alex.morgan@example.com");
    expect(merged.basics.phone).toBe("555-234-5678");
    expect(merged.basics.website).toBe("https://linkedin.com/in/alex-morgan");
    expect(merged.basics.github).toBe("https://github.com/alexm");
    expect(merged.basics.headline).toBe("Senior Systems Engineer");
    expect(merged.experience[0].role).toBe("Senior Engineer");
    expect(merged.skillGroups[0].items).toEqual(["Rust", "TypeScript"]);
  });

  it("supports single-role tailoring and per-bullet Career Library cherry-picking", () => {
    const resume = exampleResume();
    const targetExp = resume.experience[0];
    const roleUpdated = applyRoleTailorProposal(
      resume,
      {
        entryId: targetExp.id,
        bullets: targetExp.bullets.map((b, i) => `Tailored ${i}: ${b}`),
        notes: [],
      },
      [true, false, true],
    );
    expect(roleUpdated.experience[0].bullets[0]).toContain("Tailored 0:");
    expect(roleUpdated.experience[0].bullets[1]).toBe(targetExp.bullets[1]);
    expect(roleUpdated.experience[1].bullets).toEqual(
      resume.experience[1].bullets,
    );

    let workspace = initialWorkspace();
    workspace = syncResumeToCareerLibrary(
      {
        ...workspace,
        resumes: [{ ...resume, id: workspace.activeResumeId }],
      },
      workspace.activeResumeId,
    );
    const libExp = workspace.careerLibrary.experiences[0];
    const cherryPicked = buildTailoredResumeFromLibrary({
      baseResume: workspace.resumes[0],
      library: workspace.careerLibrary,
      title: "1-Page Cherry-Picked",
      experienceIds: [libExp.id],
      projectIds: [],
      educationIds: [],
      certificationIds: [],
      skillGroupIds: [],
      selectedExperienceBullets: { [libExp.id]: [1] },
      jobDescription: "",
    });
    expect(cherryPicked.experience).toHaveLength(1);
    expect(cherryPicked.experience[0].bullets).toEqual([libExp.bullets[1]]);
  });

  it("normalizes safe external URLs, counts PDF pages, persists UI prefs, and writes DOCX hyperlinks", async () => {
    expect(normalizeExternalUrl("github.com/alex-morgan")).toBe(
      "https://github.com/alex-morgan",
    );
    expect(normalizeExternalUrl("https://alexmorgan.design/work")).toBe(
      "https://alexmorgan.design/work",
    );
    expect(normalizeExternalUrl("javascript:alert(1)")).toBeNull();
    expect(normalizeExternalUrl("data:text/html,hello")).toBeNull();
    expect(normalizeExternalUrl("mailto:alex@example.com")).toBeNull();
    expect(normalizeExternalUrl("not a url")).toBeNull();

    const fakePdf = new TextEncoder().encode(
      "%PDF-1.7\n1 0 obj << /Type /Pages /Count 2 >> endobj\n2 0 obj << /Type /Page >> endobj\n3 0 obj << /Type /Page >> endobj",
    );
    expect(countPdfPages(fakePdf)).toBe(2);

    window.localStorage.setItem(
      "resumesmith.ui-prefs.v1",
      JSON.stringify({
        theme: "dark",
        editorWidthPct: 95,
        previewZoom: 125,
        sidebarCollapsed: true,
        aiPromoDismissed: true,
      }),
    );
    const clamped = loadUiPreferences();
    expect(clamped).toEqual({
      theme: "dark",
      editorWidthPct: 58,
      previewZoom: 125,
      sidebarCollapsed: true,
      aiPromoDismissed: true,
    });
    saveUiPreferences({ ...clamped, editorWidthPct: 10 });
    expect(loadUiPreferences().editorWidthPct).toBe(28);

    const resume = exampleResume();
    resume.basics.website = "alexmorgan.design";
    resume.basics.github = "javascript:alert(1)";
    resume.projects = [
      {
        id: "proj-1",
        name: "ResumeSmith",
        subtitle: "Creator",
        url: "https://github.com/jinloes/hireloom",
        startDate: "2024-01",
        endDate: "Present",
        bullets: ["Built local-first studio."],
      },
    ];
    resume.certifications = [
      {
        id: "cert-1",
        name: "AWS Solutions Architect",
        issuer: "Amazon",
        date: "2024-06",
        url: "aws.amazon.com/verification",
      },
    ];
    const docxBytes = await createDocxBytes(resume);
    const ascii = new TextDecoder("latin1").decode(docxBytes);
    expect(ascii).toContain("word/_rels/document.xml.rels");
    const lines = await extractDocxLines(docxBytes);
    expect(lines.join("\n")).toContain("alexmorgan.design");
    expect(lines.join("\n")).toContain("ResumeSmith");
  });

  it("validates and applies AI skill groups while keeping the skills list as source of truth", async () => {
    const resume = exampleResume();
    resume.skills = [
      "TypeScript",
      "Rust",
      "React",
      "PostgreSQL",
      "AWS",
      "Docker",
    ];

    const proposal = validateSkillGroupsProposal(
      {
        groups: [
          { category: "Languages", items: ["Rust", "TypeScript"] },
          { category: "Frontend & Data", items: ["React", "PostgreSQL"] },
          { category: "Cloud & DevOps", items: ["AWS", "Docker"] },
        ],
        formattingSuggestions: [
          {
            skill: "PostgreSQL",
            suggested: "PostgreSQL (SQL)",
            reason: "Matches SQL ATS queries.",
          },
        ],
        relevanceFeedback: [
          {
            skill: "Docker",
            relevance: "low",
            reason: "Not mentioned in target job description.",
          },
        ],
        notes: ["Grouped for quick recruiter scanning."],
      },
      resume.skills,
    );
    expect(proposal.groups).toHaveLength(3);
    expect(proposal.formattingSuggestions).toHaveLength(1);
    expect(proposal.relevanceFeedback).toHaveLength(1);

    expect(() =>
      validateSkillGroupsProposal(
        {
          groups: [{ category: "Languages", items: ["Rust", "Kubernetes"] }],
          notes: [],
        },
        resume.skills,
      ),
    ).toThrow(/Kubernetes/);

    const applied = applySkillGroupsProposal(resume, proposal);
    expect(applied.skills).toEqual(resume.skills);
    expect(applied.skillGroups).toHaveLength(3);
    expect(resumeTotalSkillCount(applied)).toBe(6);
    expect(findUngroupedSkills(applied)).toEqual([]);

    const appliedWithEdits = applySkillGroupsProposal(resume, proposal, {
      applyFormattingSkills: ["PostgreSQL"],
      removeSkills: ["Docker"],
    });
    expect(appliedWithEdits.skills).toContain("PostgreSQL (SQL)");
    expect(appliedWithEdits.skills).not.toContain("Docker");
    expect(appliedWithEdits.skillGroups[1].items).toContain("PostgreSQL (SQL)");
    expect(appliedWithEdits.skillGroups[2].items).toEqual(["AWS"]);

    const withNewSkill = {
      ...applied,
      skills: [...applied.skills, "GraphQL"],
    };
    expect(findUngroupedSkills(withNewSkill)).toEqual(["GraphQL"]);
    expect(resumeTotalSkillCount(withNewSkill)).toBe(7);

    // DOCX renders skillGroups instead of duplicating flat skills under "Additional:"
    const docxBytes = await createDocxBytes(applied);
    const docxText = (await extractDocxLines(docxBytes)).join("\n");
    expect(docxText).toContain("Languages: Rust, TypeScript");
    expect(docxText).not.toContain("Additional:");
  });

  it("supports education degree type and location with backward-compatible defaults and DOCX output", async () => {
    const resume = exampleResume();
    resume.education[0].degreeType = "B.S.";
    resume.education[0].degree = "Computer Science";
    resume.education[0].location = "San Luis Obispo, CA";
    const docxBytes = await createDocxBytes(resume);
    const docxText = (await extractDocxLines(docxBytes)).join("\n");
    expect(docxText).toContain(
      "B.S. in Computer Science · San Luis Obispo, CA",
    );
    expect(
      auditResume(resume).items.find((i) => i.id === "education-degree-type")
        ?.status,
    ).toBe("pass");

    // Existing saved workspaces without education.degreeType or location still parse cleanly
    const ws = initialWorkspace();
    const withoutLocation = {
      ...ws,
      resumes: [
        {
          ...ws.resumes[0],
          education: [
            {
              id: "edu-legacy",
              school: "Legacy College",
              degree: "B.A.",
              graduation: "2018",
            },
          ],
        },
      ],
    };
    const parsed = parseWorkspace(JSON.stringify(withoutLocation));
    expect(parsed.resumes[0].education[0].degreeType).toBe("");
    expect(parsed.resumes[0].education[0].location).toBe("");
  });

  it("normalizes full month names to 3-letter abbreviations and flags ATS hygiene items in audit", () => {
    expect(formatYearMonth("2011-01")).toBe("Jan 2011");
    expect(formatYearMonth("January 2011")).toBe("Jan 2011");
    expect(formatYearMonth("June 2012")).toBe("Jun 2012");
    expect(formatYearMonth("Sept. 2019")).toBe("Sep 2019");
    expect(formatYearMonth("Present")).toBe("Present");

    const resume = exampleResume();
    resume.basics.headline =
      "Staff engineer building distributed platforms. Passionate about cloud systems and developer productivity.";
    resume.summary =
      "Backend engineer with 15 years of experience. Looking for a new position working on backend platforms.";
    resume.education[0].degree = "Computer Science";
    resume.experience.push({
      id: "old-role",
      role: "Software Engineer",
      company: "Legacy Corp",
      location: "San Francisco, CA",
      startDate: "January 2011",
      endDate: "June 2012",
      bullets: [
        "Built DLP and CSPM pipelines for enterprise cloud accounts.",
        "Migrated search indexing pipelines to Solr.",
        "Added caching layers with Redis across core endpoints.",
        "Maintained authentication services using Spring Security.",
      ],
    });

    const report = auditResume(resume);
    expect(report.items.find((i) => i.id === "headline")?.status).toBe("warn");
    expect(report.items.find((i) => i.id === "summary-filler")?.status).toBe(
      "warn",
    );
    expect(
      report.items.find((i) => i.id === "education-degree-type")?.status,
    ).toBe("warn");
    expect(
      report.items.find((i) => i.id === "contact-location-phone")?.status,
    ).toBe("info");
    expect(
      report.items.find((i) => i.id === "older-role-balance")?.status,
    ).toBe("info");
    const acronymCheck = report.items.find((i) => i.id === "acronym-expansion");
    expect(acronymCheck?.status).toBe("info");
    expect(acronymCheck?.detail).toContain("Data Loss Prevention (DLP)");
    expect(acronymCheck?.detail).toContain(
      "Cloud Security Posture Management (CSPM)",
    );
  });
});

describe("bullet cuts", () => {
  const highlight = (label: string) =>
    `${label} led a cross-team delivery that replaced a manual process, documented the approach, and trained the people who rely on it every day across several regions.`;

  function longResume(jobs = 7, perJob = 8) {
    const base = exampleResume();
    return {
      ...base,
      experience: Array.from({ length: jobs }, (_, job) => ({
        ...base.experience[0],
        id: `job-${job}`,
        bullets: Array.from({ length: perJob }, (_, index) =>
          highlight(`Job ${job} item ${index}`),
        ),
      })),
    };
  }
  const allCuts = (resume: ReturnType<typeof longResume>): CutPosition[] =>
    [...resume.experience].reverse().flatMap((entry) =>
      entry.bullets.map((_, bulletIndex) => ({
        section: "experience" as const,
        entryId: entry.id,
        bulletIndex,
      })),
    );
  const pagesAfter = (
    resume: ReturnType<typeof longResume>,
    cuts: CutPosition[],
    selection: boolean[],
  ) =>
    estimatePageCount(
      resumeWithoutCuts(
        resume,
        cuts.filter((_, index) => selection[index]),
      ),
    ).pages;

  it("ticks the shortest run in order that reaches the page target", () => {
    const resume = longResume();
    const cuts = allCuts(resume);
    expect(estimatePageCount(resume).pages).toBeGreaterThan(2);

    const selection = selectCutsForPages(resume, cuts, 2);
    expect(pagesAfter(resume, cuts, selection)).toBe(2);

    const last = selection.lastIndexOf(true);
    const oneFewer = selection.map((value, index) => value && index !== last);
    expect(pagesAfter(resume, cuts, oneFewer)).toBeGreaterThan(2);

    const forOnePage = selectCutsForPages(resume, cuts, 1);
    expect(forOnePage.filter(Boolean).length).toBeGreaterThan(
      selection.filter(Boolean).length,
    );
  });

  it("keeps each entry's last highlight, even when the target is out of reach", () => {
    const resume = longResume(20, 3);
    resume.experience[19].bullets = ["", highlight("Only one"), " "];
    const cuts = allCuts(resume).filter(
      (cut) => cut.entryId !== "job-19" || cut.bulletIndex === 1,
    );
    const selection = selectCutsForPages(resume, cuts, 1);
    const trimmed = resumeWithoutCuts(
      resume,
      cuts.filter((_, index) => selection[index]),
    );

    expect(estimatePageCount(trimmed).pages).toBeGreaterThan(1);
    expect(selection[0]).toBe(false);
    expect(selection.filter(Boolean)).toHaveLength(19 * 2);
    for (const entry of trimmed.experience) {
      expect(entry.bullets.filter((text) => text.trim())).toHaveLength(1);
    }
  });

  it("ticks nothing when the resume already fits", () => {
    const resume = longResume(1, 3);
    expect(selectCutsForPages(resume, allCuts(resume), 2)).toEqual([
      false,
      false,
      false,
    ]);
  });

  it("removes only the chosen highlights and tells a job from a project", () => {
    const resume = exampleResume();
    resume.experience[0].id = "shared";
    resume.experience[0].bullets = ["First", "", "Third"];
    resume.projects = [
      {
        id: "shared",
        name: "Side project",
        subtitle: "",
        url: "",
        startDate: "",
        endDate: "",
        bullets: ["Project first", "Project second"],
      },
    ];
    const before = structuredClone(resume);

    const trimmed = resumeWithoutCuts(resume, [
      { section: "projects", entryId: "shared", bulletIndex: 0 },
    ]);

    expect(trimmed).toEqual({
      ...before,
      projects: [{ ...before.projects[0], bullets: ["Project second"] }],
    });
    expect(resume).toEqual(before);
    expect(
      validateCutProposal(
        {
          cuts: [
            {
              section: "experience",
              entryId: "shared",
              bulletIndex: 0,
              reason: "Repeats a point.",
            },
            {
              section: "projects",
              entryId: "shared",
              bulletIndex: 0,
              reason: "Older work.",
            },
          ],
        },
        resume,
      ).cuts,
    ).toHaveLength(2);
  });

  it("rejects suggestions that do not match the resume or the format", () => {
    const resume = exampleResume();
    resume.experience[0].bullets = ["First", " "];
    const cut = {
      section: "experience",
      entryId: resume.experience[0].id,
      bulletIndex: 0,
      reason: "Repeats a point.",
    };
    expect(validateCutProposal({ cuts: [cut] }, resume).cuts).toEqual([cut]);
    expect(
      validateCutProposal(
        { cuts: [{ ...cut, reason: "🙂".repeat(200) }] },
        resume,
      ).cuts,
    ).toHaveLength(1);

    for (const cuts of [
      [],
      [cut, cut],
      [{ ...cut, bulletIndex: 1 }],
      [{ ...cut, bulletIndex: 9 }],
      [{ ...cut, entryId: "unknown" }],
      [{ ...cut, section: "projects" }],
      [{ ...cut, reason: "  " }],
      [{ ...cut, reason: "x".repeat(201) }],
      [{ ...cut, rewrite: "New text" }],
      Array.from({ length: 61 }, () => cut),
    ]) {
      expect(() => validateCutProposal({ cuts }, resume)).toThrow(
        /Nothing has been changed/,
      );
    }
  });

  it("names the copy within the native 120-byte title limit", () => {
    const bytes = (text: string) => new TextEncoder().encode(text).length;
    expect(trimmedResumeTitle("Staff engineer")).toBe(
      "Staff engineer (trimmed)",
    );
    const long = trimmedResumeTitle("é🙂".repeat(60));
    expect(bytes(long)).toBeLessThanOrEqual(120);
    expect(long).toMatch(/ \(trimmed\)$/);
    expect(long).not.toMatch(/[\uD800-\uDBFF](?![\uDC00-\uDFFF])/);
  });
});
