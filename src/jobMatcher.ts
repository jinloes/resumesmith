import {
  containsPhrase,
  extractJobKeywords,
  normalizeKeyword,
} from "./keywords";
import {
  detectPostingFunctionFamily,
  detectPostingLevel,
  detectResumeFunctionFamily,
  evaluateFunctionFit,
  evaluateLevelFit,
  isInternOrNewGradPosting,
  type FunctionFitEvaluation,
  type LevelFitEvaluation,
} from "./jobLevels";
import type {
  CareerLevelTier,
  JobMatchAiItem,
  JobPosting,
  JobSourceStatus,
  Resume,
} from "./model";

export type MatchTier = "high" | "medium" | "low";

export type ScoredJobMatch = {
  posting: JobPosting;
  score: number;
  tier: MatchTier;
  matchedKeywords: string[];
  missingKeywords: string[];
  titleOverlap: string[];
  levelFit: LevelFitEvaluation;
  functionFit: FunctionFitEvaluation;
  reasons: string[];
};

const SOFT_OR_GENERIC_TERMS = new Set([
  "cross-functional",
  "collaboration",
  "communication",
  "leadership",
  "mentorship",
  "stakeholder",
  "stakeholder management",
  "operations",
  "scheduling",
  "linkedin",
  "sales",
  "crm",
  "marketing",
  "customer service",
  "customer success",
  "compliance",
  "risk management",
  "budgeting",
  "forecasting",
]);

function containsStrictResumeSkill(text: string, skill: string): boolean {
  const normalized = normalizeKeyword(skill);
  if (!normalized || normalized.length < 2) {
    // Single-letter skills like "C" or "R" need explicit case-sensitive boundaries
    if (normalized === "c" || normalized === "r") {
      const upper = normalized.toUpperCase();
      return new RegExp(
        `(^|[\\s,(/])${upper}(?=[\\s,)/]|$)(?!\\s*&\\s*D|-suite)`,
      ).test(text);
    }
    return false;
  }
  // "go" is a common English verb and appears in "go-to-market"; require "golang" or
  // capitalized "Go" in non-prose usage.
  if (normalized === "go") {
    if (containsPhrase(text, "golang")) return true;
    return (
      /(?:^|[\s,(/])Go(?=[\s,.)/]|$)(?!\s+(?:to|beyond|through|from|with|into|further|out|up|on|in|for|about|over|back)\b|-to-market)/i.test(
        text,
      ) && /(?:^|[\s,(/])Go(?=[\s,.)/]|$)(?!-to-market)/.test(text)
    );
  }
  return containsPhrase(text, normalized);
}

const TITLE_STOPWORDS = new Set([
  "a",
  "an",
  "and",
  "at",
  "by",
  "for",
  "from",
  "in",
  "of",
  "on",
  "or",
  "the",
  "to",
  "with",
  "i",
  "ii",
  "iii",
  "iv",
  "us",
  "usa",
  "uk",
  "eu",
  "remote",
  "hybrid",
  "onsite",
  "full",
  "time",
  "part",
  "contract",
  "role",
  "position",
  "team",
]);

function tokenizeTitle(text: string): string[] {
  return Array.from(
    new Set(
      text
        .toLowerCase()
        .split(/[^a-z0-9+#.]+/)
        .map((tok) => tok.trim())
        .filter((tok) => tok.length >= 2 && !TITLE_STOPWORDS.has(tok)),
    ),
  );
}

function collectResumeSkills(resume: Resume): string[] {
  const raw = [
    ...resume.skills,
    ...resume.skillGroups.flatMap((group) => group.items),
  ];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const normalized = normalizeKeyword(item);
    if (normalized.length >= 2 && !seen.has(normalized)) {
      seen.add(normalized);
      out.push(normalized);
    }
  }
  return out;
}

function resumeExperienceAndProjectText(resume: Resume): string {
  return [
    resume.summary,
    ...resume.experience.flatMap((entry) => [entry.role, ...entry.bullets]),
    ...resume.projects.flatMap((project) => [
      project.name,
      project.subtitle,
      ...project.bullets,
    ]),
  ].join(" ");
}

function tierForScore(score: number): MatchTier {
  if (score >= 70) return "high";
  if (score >= 45) return "medium";
  return "low";
}

export function scoreJobAgainstResume(
  resume: Resume,
  posting: JobPosting,
  targetLevel?: CareerLevelTier | null,
): ScoredJobMatch {
  const combinedJobText = [
    posting.title,
    posting.tags.join(", "),
    posting.description,
  ]
    .filter(Boolean)
    .join("\n");

  const extracted = extractJobKeywords({
    ...resume,
    jobDescription: combinedJobText,
    skippedKeywords: [],
  });

  const matchedSet = new Set<string>();
  const missingSet = new Set<string>();
  for (const kw of extracted) {
    if (kw.matched) {
      matchedSet.add(kw.term);
    } else {
      missingSet.add(kw.term);
    }
  }

  // Also check explicit skills from the candidate's resume that appear in the job posting
  // so domain-specific skills outside the curated vocabulary still earn credit, while
  // guarding ambiguous short tokens such as "go" (which must not match "go-to-market").
  for (const skill of collectResumeSkills(resume)) {
    if (
      !matchedSet.has(skill) &&
      !missingSet.has(skill) &&
      containsStrictResumeSkill(combinedJobText, skill)
    ) {
      matchedSet.add(skill);
    }
  }

  const matchedKeywords = Array.from(matchedSet);
  const missingKeywords = Array.from(missingSet);
  const totalTerms = matchedKeywords.length + missingKeywords.length;

  const termWeight = (term: string) =>
    SOFT_OR_GENERIC_TERMS.has(term) ? 0.25 : 1;
  const weightedMatched = matchedKeywords.reduce(
    (sum, term) => sum + termWeight(term),
    0,
  );
  const weightedMissing = missingKeywords.reduce(
    (sum, term) => sum + termWeight(term),
    0,
  );
  const weightedTotal = weightedMatched + weightedMissing;
  const strongMatchedCount = matchedKeywords.filter(
    (term) => !SOFT_OR_GENERIC_TERMS.has(term),
  ).length;

  // Real-world JDs often list alternative stacks ("Python, Java, Go, or C++"; "AWS, GCP, or Azure").
  // Saturate ratio at ~65% weighted overlap so matching core technical skills earns strong credit,
  // while soft/generic words alone cannot inflate unrelated roles.
  let keywordPoints = 0;
  if (weightedTotal > 0) {
    const rawRatio = weightedMatched / weightedTotal;
    const saturatedRatio = Math.min(1, rawRatio / 0.65);
    const volumeSignal = Math.min(1, strongMatchedCount / 6);
    const confidence = Math.min(1, weightedTotal / 4);
    const blended = 0.7 * saturatedRatio + 0.3 * volumeSignal;
    keywordPoints = Math.round(60 * blended * (0.65 + 0.35 * confidence));
  }

  const candidateRoleTokens = new Set<string>([
    ...tokenizeTitle(resume.basics.headline),
    ...resume.experience.flatMap((entry) => tokenizeTitle(entry.role)),
  ]);
  const jobTitleTokens = tokenizeTitle(posting.title);
  const titleOverlap = jobTitleTokens.filter((token) =>
    candidateRoleTokens.has(token),
  );

  let titlePoints = 0;
  if (jobTitleTokens.length > 0 && titleOverlap.length > 0) {
    const titleRatio = titleOverlap.length / jobTitleTokens.length;
    titlePoints = Math.min(20, Math.round(20 * Math.min(1, titleRatio * 1.4)));
  }

  const experienceText = resumeExperienceAndProjectText(resume);
  const experienceBackedCount = matchedKeywords.filter(
    (term) =>
      !SOFT_OR_GENERIC_TERMS.has(term) && containsPhrase(experienceText, term),
  ).length;
  const depthPoints =
    strongMatchedCount > 0
      ? Math.min(
          10,
          Math.round(
            (experienceBackedCount / Math.min(4, strongMatchedCount)) * 10,
          ),
        )
      : 0;

  const detectedLevel = detectPostingLevel(posting);
  const internOrNewGrad = isInternOrNewGradPosting(posting);
  const levelFit = evaluateLevelFit(
    targetLevel,
    detectedLevel,
    internOrNewGrad,
  );
  const levelPoints =
    levelFit.kind === "unspecified"
      ? 5 // Neutral baseline when posting has no explicit seniority marker
      : levelFit.scoreDelta;

  const resumeFamily = detectResumeFunctionFamily(resume);
  const postingFamily = detectPostingFunctionFamily(posting);
  const functionFit = evaluateFunctionFit(resumeFamily, postingFamily);

  let score = Math.max(
    0,
    Math.min(100, keywordPoints + titlePoints + depthPoints + levelPoints),
  );
  if (!functionFit.compatible) {
    // Never let an unrelated track (e.g. Recruiter or Sales for an Engineer) score Medium/High.
    score = Math.min(score, 24);
  } else if (internOrNewGrad && targetLevel && targetLevel !== "entry") {
    // Internships and New Grad roles are ineligible for experienced engineers.
    score = Math.min(score, 15);
  } else if (levelFit.kind === "underleveled") {
    score = Math.min(score, 29);
  } else if (levelFit.kind === "stretch") {
    score = Math.min(score, 35);
  } else if (titleOverlap.length === 0 && strongMatchedCount < 3) {
    score = Math.min(score, 44);
  }
  const tier = tierForScore(score);

  const reasons: string[] = [];
  if (functionFit.label) {
    reasons.push(functionFit.label);
  }
  if (totalTerms > 0) {
    reasons.push(
      `${matchedKeywords.length} of ${totalTerms} role keyword${totalTerms === 1 ? "" : "s"} matched`,
    );
  } else {
    reasons.push("Limited technical keywords detected in posting");
  }
  if (titleOverlap.length > 0) {
    reasons.push(`Title overlap: ${titleOverlap.slice(0, 4).join(", ")}`);
  }
  if (experienceBackedCount > 0) {
    reasons.push(
      `${experienceBackedCount} matched skill${experienceBackedCount === 1 ? "" : "s"} evidenced in experience/projects`,
    );
  }
  if (levelFit.label) {
    reasons.push(levelFit.label);
  }

  return {
    posting,
    score,
    tier,
    matchedKeywords,
    missingKeywords,
    titleOverlap,
    levelFit,
    functionFit,
    reasons,
  };
}

export function rankJobsForResume(
  resume: Resume,
  postings: JobPosting[],
  targetLevel?: CareerLevelTier | null,
): ScoredJobMatch[] {
  return postings
    .map((posting) => scoreJobAgainstResume(resume, posting, targetLevel))
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (b.matchedKeywords.length !== a.matchedKeywords.length) {
        return b.matchedKeywords.length - a.matchedKeywords.length;
      }
      return b.posting.publishedAt.localeCompare(a.posting.publishedAt);
    });
}

const MANUAL_COMPANY_FALLBACK = "Manual entry";

export function createManualJobPosting(input: {
  title: string;
  company?: string;
  location?: string;
  url?: string;
  description: string;
}): JobPosting {
  const title = input.title.trim();
  const description = input.description.trim();
  if (!title) {
    throw new Error("Enter a job title before adding a posting.");
  }
  if (!description) {
    throw new Error("Paste a job description before adding a posting.");
  }
  const company = input.company?.trim() || MANUAL_COMPANY_FALLBACK;
  const location = input.location?.trim() || "Unspecified";
  const rawUrl = input.url?.trim() || "";
  const url = /^https?:\/\//i.test(rawUrl) ? rawUrl.slice(0, 500) : "";
  const remote = /\b(remote|anywhere|work from home|distributed)\b/i.test(
    `${location} ${title}`,
  );
  return {
    id: `manual:${crypto.randomUUID().slice(0, 12)}`,
    source: "manual",
    sourceLabel: "Pasted JD",
    title: sliceText(title, 240),
    company: sliceText(company, 200),
    location: sliceText(location, 200),
    remote,
    url,
    publishedAt: new Date().toISOString().slice(0, 10),
    description: sliceText(description, 16_000),
    tags: [],
  };
}

/** Slices without leaving half an emoji, which the native JSON parser rejects. */
function sliceText(text: string, end: number): string {
  return text.slice(0, end).replace(/[\uD800-\uDBFF]$/, "");
}

export function truncateToBytes(text: string, maxBytes: number): string {
  const encoder = new TextEncoder();
  if (encoder.encode(text).length <= maxBytes) return text;
  let low = 0;
  let high = text.length;
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (encoder.encode(text.slice(0, mid)).length <= maxBytes) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }
  return sliceText(text, low).trimEnd();
}

/** Names a tailored copy within the 120-byte resume title limit. */
export function tailoredCopyTitle(title: string, posting: JobPosting): string {
  const company =
    posting.company && posting.company !== MANUAL_COMPANY_FALLBACK
      ? posting.company
      : posting.title;
  const suffix = ` — ${truncateToBytes(company, 50)}`;
  const suffixBytes = new TextEncoder().encode(suffix).length;
  return `${truncateToBytes(title, 120 - suffixBytes)}${suffix}`;
}

export function formatJobPostingForTailoring(
  posting: JobPosting,
  maxBytes = 19_500,
): string {
  const header = [
    `${posting.title} — ${posting.company}`,
    posting.location ? `Location: ${posting.location}` : "",
    posting.url ? `Listing: ${posting.url}` : "",
  ]
    .filter(Boolean)
    .join("\n");
  const full = `${header}\n\n${posting.description}`;
  return truncateToBytes(full, maxBytes);
}

function escapeMarkdownCell(text: string): string {
  return text.replace(/\|/g, "\\|").replace(/\r?\n/g, " ").trim();
}

export function formatJobMatchMarkdownReport(options: {
  resume: Resume;
  matches: ScoredJobMatch[];
  sources: JobSourceStatus[];
  query: string;
  location: string;
  remoteOnly: boolean;
  aiInsights?: Record<string, JobMatchAiItem>;
  generatedAt?: string;
}): string {
  const {
    resume,
    matches,
    sources,
    query,
    location,
    remoteOnly,
    aiInsights = {},
    generatedAt = new Date().toISOString().slice(0, 10),
  } = options;

  const highCount = matches.filter((item) => item.tier === "high").length;
  const mediumCount = matches.filter((item) => item.tier === "medium").length;
  const lines: string[] = [
    `# Job Match Report — ${resume.title}`,
    "",
    `- **Generated:** ${generatedAt}`,
    `- **Target headline:** ${resume.basics.headline || "Not specified"}`,
    `- **Search query:** ${query.trim() || "All roles"}`,
    `- **Location filter:** ${location.trim() || "Any"}${remoteOnly ? " (Remote only)" : ""}`,
    `- **Postings scored:** ${matches.length} (${highCount} High · ${mediumCount} Medium · ${matches.length - highCount - mediumCount} Low)`,
    "",
  ];

  if (sources.length > 0) {
    lines.push("## Sources Queried", "");
    for (const source of sources) {
      const detail = source.error
        ? `Error: ${source.error}`
        : `${source.matchedCount} matched (${source.fetchedCount} fetched)`;
      lines.push(`- **${source.label}:** ${detail}`);
    }
    lines.push("");
  }

  lines.push("## Ranked Summary", "");
  if (matches.length === 0) {
    lines.push("_No matching postings found._", "");
    return lines.join("\n");
  }

  lines.push(
    "| # | Score | Tier | Role | Company | Location | Source | Link |",
    "| --- | ---: | --- | --- | --- | --- | --- | --- |",
  );
  matches.forEach((match, index) => {
    const link = match.posting.url ? `[Open](${match.posting.url})` : "—";
    lines.push(
      `| ${index + 1} | ${match.score}% | ${match.tier.toUpperCase()} | ${escapeMarkdownCell(match.posting.title)} | ${escapeMarkdownCell(match.posting.company)} | ${escapeMarkdownCell(match.posting.location)} | ${escapeMarkdownCell(match.posting.sourceLabel)} | ${link} |`,
    );
  });
  lines.push("", "## Detailed Match Breakdown", "");

  matches.slice(0, 50).forEach((match, index) => {
    const { posting } = match;
    lines.push(
      `### ${index + 1}. ${posting.title} — ${posting.company} (${match.score}% · ${match.tier.toUpperCase()})`,
      "",
      `- **Source:** ${posting.sourceLabel}`,
      `- **Location:** ${posting.location}${posting.remote ? " · Remote" : ""}`,
    );
    if (posting.publishedAt) {
      lines.push(`- **Published:** ${posting.publishedAt}`);
    }
    if (posting.url) {
      lines.push(`- **URL:** ${posting.url}`);
    }
    lines.push(
      `- **Why it scored ${match.score}%:** ${match.reasons.join("; ")}`,
      `- **Matched keywords (${match.matchedKeywords.length}):** ${match.matchedKeywords.length ? match.matchedKeywords.join(", ") : "None"}`,
      `- **Missing keywords (${match.missingKeywords.length}):** ${match.missingKeywords.length ? match.missingKeywords.slice(0, 15).join(", ") : "None"}`,
    );
    const ai = aiInsights[posting.id];
    if (ai) {
      lines.push(
        `- **AI Deep-Fit Verdict:** ${ai.verdict.toUpperCase()} — ${ai.fitSummary}`,
      );
      if (ai.strengths.length > 0) {
        lines.push(`- **AI Strengths:** ${ai.strengths.join("; ")}`);
      }
      if (ai.gaps.length > 0) {
        lines.push(`- **AI Gaps:** ${ai.gaps.join("; ")}`);
      }
      lines.push(`- **Tailoring angle:** ${ai.tailoringAngle}`);
    }
    lines.push("");
  });

  return lines.join("\n");
}
