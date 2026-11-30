import { describe, expect, it } from "vitest";
import {
  formatLinkedInBullets,
  formatLinkedInResumeHighlights,
  LINKEDIN_EXPERIENCE_MAX_CHARS,
  normalizeLinkedInBullet,
} from "./linkedinExport";
import { createResume, exampleResume } from "./model";

describe("linkedinExport", () => {
  it("normalizes bullets to plain single-line LinkedIn text without Markdown or double prefixes", () => {
    expect(
      normalizeLinkedInBullet(
        "• Built **distributed** `Kafka` pipeline\nacross 3 regions",
      ),
    ).toBe("Built distributed Kafka pipeline across 3 regions");
    expect(
      normalizeLinkedInBullet(
        "- Shipped [Checkout](https://example.com) redesign",
      ),
    ).toBe("Shipped Checkout redesign");
  });

  it("formats role highlights with bullet markers and flags over-limit descriptions", () => {
    const clean = formatLinkedInBullets([
      "Cut API latency by 40% across 12 services.",
      "  ",
      "- Led migration to PostgreSQL 16.",
    ]);
    expect(clean.count).toBe(2);
    expect(clean.overLimit).toBe(false);
    expect(clean.text).toBe(
      "• Cut API latency by 40% across 12 services.\n• Led migration to PostgreSQL 16.",
    );

    const long = formatLinkedInBullets([
      "A".repeat(LINKEDIN_EXPERIENCE_MAX_CHARS),
    ]);
    expect(long.overLimit).toBe(true);
    expect(long.charCount).toBe(LINKEDIN_EXPERIENCE_MAX_CHARS + 2);
  });

  it("exports About, Experience, and Project highlights without private contact fields", () => {
    const resume = exampleResume();
    resume.basics.phone = "555-0199";
    resume.projects = [
      {
        id: "proj-1",
        name: "ResumeSmith",
        subtitle: "Creator",
        url: "github.com/jinloes/hireloom",
        startDate: "2025-01",
        endDate: "Present",
        bullets: ["Built local-first resume studio with ATS-clean exports."],
      },
    ];

    const out = formatLinkedInResumeHighlights(resume);
    expect(out.hasAbout).toBe(true);
    expect(out.roleCount).toBe(2);
    expect(out.projectCount).toBe(1);
    expect(out.overLimitEntries).toEqual([]);
    expect(out.text).toContain("ABOUT\n");
    expect(out.text).toContain("Senior Product Designer — Morrow Studio");
    expect(out.text).toContain("ResumeSmith — Creator");
    expect(out.text).toContain(
      "• Built local-first resume studio with ATS-clean exports.",
    );
    expect(out.text).not.toContain(resume.basics.email);
    expect(out.text).not.toContain(resume.basics.phone);
  });

  it("returns empty text when a resume has no summary or highlights", () => {
    const blank = createResume();
    const out = formatLinkedInResumeHighlights(blank);
    expect(out.text).toBe("");
    expect(out.roleCount).toBe(0);
    expect(out.projectCount).toBe(0);
    expect(out.hasAbout).toBe(false);
  });
});
