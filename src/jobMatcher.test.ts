import { describe, expect, it } from "vitest";
import {
  detectPostingLevel,
  evaluateLevelFit,
  inferResumeLevelLocally,
  lookupCompanyLevelEquivalents,
} from "./jobLevels";
import {
  createManualJobPosting,
  formatJobMatchMarkdownReport,
  formatJobPostingForTailoring,
  rankJobsForResume,
  scoreJobAgainstResume,
  tailoredCopyTitle,
} from "./jobMatcher";
import {
  createResume,
  defaultJobFinderPreferences,
  JOB_FINDER_PREFS_KEY,
  loadJobFinderPreferences,
  saveJobFinderPreferences,
  validateAtsSlug,
  validateJobMatchAiReport,
  type JobPosting,
  type Resume,
} from "./model";

function buildEngineerResume(): Resume {
  const base = createResume();
  return {
    ...base,
    title: "Staff Platform Engineer",
    basics: {
      ...base.basics,
      name: "Alex Rivera",
      headline: "Staff Software Engineer",
    },
    summary:
      "Distributed systems engineer building TypeScript, React, Rust, and Kubernetes developer platforms.",
    skills: [
      "TypeScript",
      "React",
      "Rust",
      "Kubernetes",
      "PostgreSQL",
      "GraphQL",
      "AWS",
    ],
    experience: [
      {
        id: "exp-1",
        role: "Staff Software Engineer",
        company: "Northwind",
        location: "Remote",
        startDate: "2022-01",
        endDate: "Present",
        bullets: [
          "Architected Rust and TypeScript microservices deployed on Kubernetes and AWS.",
          "Led React design systems and GraphQL APIs backed by PostgreSQL.",
        ],
      },
    ],
  };
}

describe("jobMatcher", () => {
  it("ranks high-overlap engineering roles above unrelated roles with transparent reasons", () => {
    const resume = buildEngineerResume();
    const strongPosting: JobPosting = {
      id: "greenhouse:stripe:1",
      source: "greenhouse",
      sourceLabel: "Greenhouse · Stripe",
      title: "Staff Software Engineer, Developer Platform",
      company: "Stripe",
      location: "Remote - US",
      remote: true,
      url: "https://boards.greenhouse.io/stripe/jobs/1",
      publishedAt: "2026-04-01",
      description:
        "Experience with TypeScript, React, Rust, Kubernetes, PostgreSQL, GraphQL, and AWS distributed systems.",
      tags: ["Engineering", "Platform"],
    };
    const weakPosting: JobPosting = {
      id: "lever:salesco:2",
      source: "lever",
      sourceLabel: "Lever · SalesCo",
      title: "Enterprise Account Executive",
      company: "SalesCo",
      location: "New York, NY",
      remote: false,
      url: "https://jobs.lever.co/salesco/2",
      publishedAt: "2026-04-02",
      description:
        "Drive enterprise SaaS sales using Salesforce, HubSpot, forecasting, and customer discovery.",
      tags: ["Sales"],
    };

    const ranked = rankJobsForResume(resume, [weakPosting, strongPosting]);
    expect(ranked[0].posting.id).toBe("greenhouse:stripe:1");
    expect(ranked[0].tier).toBe("high");
    expect(ranked[0].score).toBeGreaterThanOrEqual(70);
    expect(ranked[0].matchedKeywords).toEqual(
      expect.arrayContaining(["typescript", "rust", "kubernetes", "aws"]),
    );
    expect(ranked[0].reasons.length).toBeGreaterThan(0);

    expect(ranked[1].posting.id).toBe("lever:salesco:2");
    expect(ranked[1].tier).toBe("low");
    expect(ranked[1].score).toBeLessThan(35);
    expect(ranked[1].missingKeywords).toEqual(
      expect.arrayContaining(["salesforce", "hubspot"]),
    );
  });

  it("validates ATS slugs identically to the native backend", () => {
    expect(validateAtsSlug("stripe")).toBeNull();
    expect(validateAtsSlug("open-ai_2.io")).toBeNull();
    expect(validateAtsSlug("")).not.toBeNull();
    expect(validateAtsSlug("../secret")).not.toBeNull();
    expect(validateAtsSlug("stripe/jobs")).not.toBeNull();
    expect(validateAtsSlug("https://example.com")).not.toBeNull();
  });

  it("creates manual job postings with URL sanitization and remote inference", () => {
    const posting = createManualJobPosting({
      title: "Senior Rust Engineer",
      company: "Acme",
      location: "Remote (US)",
      url: "javascript:alert(1)",
      description: "Build Rust APIs on Kubernetes.",
    });
    expect(posting.source).toBe("manual");
    expect(posting.remote).toBe(true);
    expect(posting.url).toBe("");
  });

  it("generates a complete Markdown report including AI insights when provided", () => {
    const resume = buildEngineerResume();
    const posting = createManualJobPosting({
      title: "Staff Software Engineer",
      company: "Acme",
      location: "Remote",
      url: "https://example.com/jobs/1",
      description:
        "Experience with Rust, TypeScript, Kubernetes, and Terraform.",
    });
    const scored = scoreJobAgainstResume(resume, posting);
    const md = formatJobMatchMarkdownReport({
      resume,
      matches: [scored],
      sources: [
        {
          source: "greenhouse",
          label: "Greenhouse · Stripe",
          fetchedCount: 20,
          matchedCount: 3,
          error: null,
        },
      ],
      query: "staff engineer",
      location: "US",
      remoteOnly: true,
      generatedAt: "2026-04-10",
      aiInsights: {
        [posting.id]: {
          jobId: posting.id,
          verdict: "strong",
          fitSummary: "Strong technical alignment on Rust and Kubernetes.",
          strengths: ["Rust microservices"],
          gaps: ["Terraform not listed"],
          tailoringAngle: "Lead with platform scale on Kubernetes.",
        },
      },
    });

    expect(md).toContain("# Job Match Report — Staff Platform Engineer");
    expect(md).toContain("| 1 | ");
    expect(md).toContain("AI Deep-Fit Verdict:** STRONG");
    expect(md).toContain("Terraform not listed");
    expect(md).toContain("https://example.com/jobs/1");
  });

  it("enforces UTF-8 byte bounds when formatting a posting for Tailor & Coach", () => {
    const posting = createManualJobPosting({
      title: "Staff Engineer",
      company: "Acme",
      description: "—".repeat(10_000),
    });
    const formatted = formatJobPostingForTailoring(posting, 19_500);
    expect(new TextEncoder().encode(formatted).length).toBeLessThanOrEqual(
      19_500,
    );
  });

  it("validates AI match reports and persists job finder preferences safely", () => {
    expect(() =>
      validateJobMatchAiReport(
        {
          items: [
            {
              jobId: "wrong-id",
              verdict: "good",
              fitSummary: "Good fit.",
              strengths: ["Rust"],
              gaps: [],
              tailoringAngle: "Highlight Rust.",
            },
          ],
        },
        ["expected-id"],
      ),
    ).toThrow(/unknown or duplicate/i);

    window.localStorage.removeItem(JOB_FINDER_PREFS_KEY);
    const defaults = defaultJobFinderPreferences();
    expect(defaults.atsBoards.length).toBeGreaterThanOrEqual(125);
    expect(loadJobFinderPreferences().atsBoards.length).toBe(
      defaults.atsBoards.length,
    );

    // Legacy 3-board watchlist seamlessly upgrades to all verified presets
    window.localStorage.setItem(
      JOB_FINDER_PREFS_KEY,
      JSON.stringify({
        query: "",
        location: "San Francisco Bay Area",
        remoteOnly: false,
        includeRemotive: true,
        includeArbeitnow: true,
        atsBoards: [
          { kind: "greenhouse", slug: "stripe", label: "Stripe" },
          { kind: "greenhouse", slug: "cloudflare", label: "Cloudflare" },
          { kind: "ashby", slug: "linear", label: "Linear" },
        ],
        limit: 120,
      }),
    );
    const upgraded = loadJobFinderPreferences();
    expect(upgraded.atsBoards.length).toBe(defaults.atsBoards.length);
    expect(upgraded.includeHimalayas).toBe(true);
    expect(upgraded.location).toBe("San Francisco Bay Area");

    const custom = { ...defaults, query: "rust, typescript", remoteOnly: true };
    saveJobFinderPreferences(custom);
    expect(loadJobFinderPreferences()).toEqual(custom);
  });

  it("keeps tailored copy titles within the native 120-byte limit", () => {
    const posting = createManualJobPosting({
      title: "Designer",
      company: "株式会社".repeat(20),
      description: "Design systems.",
    });
    const bytes = (text: string) => new TextEncoder().encode(text).length;
    expect(
      bytes(tailoredCopyTitle("é".repeat(120), posting)),
    ).toBeLessThanOrEqual(120);
    expect(
      tailoredCopyTitle(
        "Base",
        createManualJobPosting({ title: "Designer", description: "x" }),
      ),
    ).toBe("Base — Designer");
  });

  it("never splits an emoji when shortening text", () => {
    const posting = createManualJobPosting({
      title: "Designer",
      company: "Figma",
      description: `${"x".repeat(15_999)}🚀 more`,
    });
    expect(posting.description).toBe("x".repeat(15_999));
    expect(tailoredCopyTitle(`${"a".repeat(107)}🚀`, posting)).toBe(
      `${"a".repeat(107)} — Figma`,
    );
  });

  it("filters boilerplate noise tokens and calibrates multi-stack OR JDs to High matches", () => {
    const resume = buildEngineerResume();
    const stripeStyleJd: JobPosting = {
      id: "greenhouse:stripe:77",
      source: "greenhouse",
      sourceLabel: "Greenhouse · Stripe",
      title: "Staff Software Engineer, Infrastructure",
      company: "Stripe",
      location: "South San Francisco, CA",
      remote: false,
      url: "https://boards.greenhouse.io/stripe/jobs/77",
      publishedAt: "2026-04-12",
      description:
        "Stripe, LLC grows the GDP of the internet from CA94080. Experience with TypeScript., Rust, Kubernetes, PostgreSQL, AWS, React, GraphQL, C++, or Azure. We welcome engineers who know a particular language.",
      tags: ["Engineering"],
    };

    const scored = scoreJobAgainstResume(resume, stripeStyleJd, "staff");
    expect(scored.missingKeywords).not.toContain("llc");
    expect(scored.missingKeywords).not.toContain("gdp");
    expect(scored.missingKeywords).not.toContain("typescript.");
    expect(scored.missingKeywords).not.toContain("particular language");
    expect(scored.matchedKeywords).toContain("typescript");
    expect(scored.tier).toBe("high");
    expect(scored.score).toBeGreaterThanOrEqual(75);
    expect(scored.levelFit.kind).toBe("exact");
  });

  it("infers resume level, maps Levels.fyi-style company ladders, and penalizes under-leveled postings", () => {
    const resume = buildEngineerResume();
    const estimate = inferResumeLevelLocally(resume);
    expect(estimate.level).toBe("staff");

    const ladder = lookupCompanyLevelEquivalents("staff", [
      "Stripe",
      "Cloudflare",
      "Google",
    ]);
    expect(ladder.find((item) => item.company === "Stripe")?.level).toBe("L4");
    expect(ladder.find((item) => item.company === "Google")?.level).toBe("L6");

    const stripeL4 = createManualJobPosting({
      title: "Software Engineer (L4)",
      company: "Stripe",
      description: "TypeScript, Rust, Kubernetes, AWS.",
    });
    expect(detectPostingLevel(stripeL4)).toBe("staff");

    const internRole = createManualJobPosting({
      title: "Software Engineer Intern",
      company: "Stripe",
      description: "TypeScript, Rust, Kubernetes, AWS.",
    });
    expect(detectPostingLevel(internRole)).toBe("entry");
    expect(evaluateLevelFit("staff", "entry").kind).toBe("underleveled");

    const ranked = rankJobsForResume(resume, [internRole, stripeL4], "staff");
    expect(ranked[0].posting.id).toBe(stripeL4.id);
    expect(ranked[1].score).toBeLessThanOrEqual(15);
    expect(ranked[1].tier).toBe("low");
    expect(ranked[1].levelFit.label).toContain("Intern / New Grad");
  });

  it("rejects Go false positives in go-to-market and caps unrelated Recruiter and Sales roles to Low match", () => {
    const base = buildEngineerResume();
    const resume: Resume = {
      ...base,
      skills: [...base.skills, "Go", "Salesforce"],
    };
    const recruiter: JobPosting = {
      id: "greenhouse:stripe:901",
      source: "greenhouse",
      sourceLabel: "Greenhouse · Stripe",
      title: "GTM Recruiter (Fixed Term)",
      company: "Stripe",
      location: "US-Remote",
      remote: true,
      url: "https://boards.greenhouse.io/stripe/jobs/901",
      publishedAt: "2026-09-23",
      description:
        "Partner cross-functional collaboration on go-to-market sales recruiting using CRM, LinkedIn, and scheduling.",
      tags: ["Recruiting"],
    };
    const channelSales: JobPosting = {
      id: "greenhouse:stripe:902",
      source: "greenhouse",
      sourceLabel: "Greenhouse · Stripe",
      title: "Channel Sales Executive, AWS",
      company: "Stripe",
      location: "San Francisco",
      remote: false,
      url: "https://boards.greenhouse.io/stripe/jobs/902",
      publishedAt: "2026-12-02",
      description:
        "Drive AWS go-to-market channel sales, cross-functional collaboration, and Salesforce pipeline.",
      tags: ["Sales"],
    };

    const scoredRecruiter = scoreJobAgainstResume(resume, recruiter, "staff");
    expect(scoredRecruiter.matchedKeywords).not.toContain("go");
    expect(scoredRecruiter.functionFit.compatible).toBe(false);
    expect(scoredRecruiter.functionFit.label).toContain("Recruiting");
    expect(scoredRecruiter.score).toBeLessThanOrEqual(24);
    expect(scoredRecruiter.tier).toBe("low");

    const scoredSales = scoreJobAgainstResume(resume, channelSales, "staff");
    expect(scoredSales.matchedKeywords).not.toContain("go");
    expect(scoredSales.functionFit.compatible).toBe(false);
    expect(scoredSales.functionFit.label).toContain("Sales");
    expect(scoredSales.score).toBeLessThanOrEqual(24);
    expect(scoredSales.tier).toBe("low");
  });
});
