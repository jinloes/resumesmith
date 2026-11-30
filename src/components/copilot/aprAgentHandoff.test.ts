import { describe, expect, it } from "vitest";
import { buildAprAgentPrompt, parseAprAgentAnswers } from "./aprAgentHandoff";

describe("aprAgentHandoff", () => {
  it("builds a privacy-safe, structured prompt with numbered questions", () => {
    const prompt = buildAprAgentPrompt({
      role: "Senior Software Engineer",
      bullet: "Improved checkout reliability.",
      focusKeyword: "OpenTelemetry",
      questions: [
        "What measurable reliability metric improved?",
        "How did you instrument the service?",
      ],
    });

    expect(prompt).toContain("Role: Senior Software Engineer");
    expect(prompt).toContain("Original bullet: Improved checkout reliability.");
    expect(prompt).toContain("Target skill focus: OpenTelemetry");
    expect(prompt).toContain(
      "Q1: What measurable reliability metric improved?",
    );
    expect(prompt).toContain("Q2: How did you instrument the service?");
    expect(prompt).toContain("A1: <verifiable answer>");
    expect(prompt).toContain("A2: <verifiable answer>");
    expect(prompt).toContain("Never invent metrics");
    expect(prompt).toContain("Omit confidential client names");
  });

  it("parses A1:/A2: labeled replies including markdown bold and multi-line answers", () => {
    const raw = [
      "Here are the verified facts from your PRs:",
      "**A1:** Reduced checkout 5xx errors from 1.2% to 0.15%",
      "across 3 regional clusters.",
      "- Answer 2: Added OpenTelemetry spans to payment retries.",
    ].join("\n");

    const parsed = parseAprAgentAnswers(raw, 2);
    expect(parsed.answers).toEqual([
      {
        index: 0,
        value:
          "Reduced checkout 5xx errors from 1.2% to 0.15%\nacross 3 regional clusters.",
      },
      {
        index: 1,
        value: "Added OpenTelemetry spans to payment retries.",
      },
    ]);
  });

  it("parses fenced JSON arrays and keyed JSON objects", () => {
    const fencedArray = '```json\n["Cut p99 by 38%", "Led 4 engineers"]\n```';
    expect(parseAprAgentAnswers(fencedArray, 2).answers).toEqual([
      { index: 0, value: "Cut p99 by 38%" },
      { index: 1, value: "Led 4 engineers" },
    ]);

    const keyedObject =
      '{"A2": "Handled 12k RPS", "A1": "Migrated 6 services"}';
    expect(parseAprAgentAnswers(keyedObject, 2).answers).toEqual([
      { index: 0, value: "Migrated 6 services" },
      { index: 1, value: "Handled 12k RPS" },
    ]);
  });

  it("falls back to numbered lists and single-question plain text", () => {
    const numbered =
      "1. Cut build time from 14m to 4m.\n2. Adopted by 8 teams.";
    expect(parseAprAgentAnswers(numbered, 2).answers).toEqual([
      { index: 0, value: "Cut build time from 14m to 4m." },
      { index: 1, value: "Adopted by 8 teams." },
    ]);

    expect(
      parseAprAgentAnswers("Saved $42k/year in compute.", 1).answers,
    ).toEqual([{ index: 0, value: "Saved $42k/year in compute." }]);
  });

  it("ignores out-of-range indices and returns empty for unparseable multi-question text", () => {
    expect(parseAprAgentAnswers("A5: Out of bounds", 2).answers).toEqual([]);
    expect(
      parseAprAgentAnswers("Just a paragraph with no labels.", 2).answers,
    ).toEqual([]);
  });
});
