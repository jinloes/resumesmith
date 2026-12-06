import type { CareerLevelTier, JobPosting, Resume } from "./model";

export const CAREER_LEVEL_LABELS: Record<CareerLevelTier, string> = {
  entry: "Entry (L3)",
  mid: "Mid-level (L4)",
  senior: "Senior (L5)",
  staff: "Staff (L6)",
  principal: "Principal+ (L7+)",
  manager: "Engineering Manager",
};

const LEVEL_RANK: Record<CareerLevelTier, number> = {
  entry: 1,
  mid: 2,
  senior: 3,
  staff: 4,
  principal: 5,
  manager: 4,
};

export type CompanyLevelReference = {
  company: string;
  level: string;
  titleEquivalent: string;
};

/**
 * Public Levels.fyi-style benchmark ladders for major tech companies.
 * Displayed locally as estimated equivalents; never scraped live.
 */
const COMPANY_LADDERS: Record<
  string,
  {
    displayName: string;
    tiers: Record<CareerLevelTier, { level: string; title: string }>;
  }
> = {
  stripe: {
    displayName: "Stripe",
    tiers: {
      entry: { level: "L1", title: "Software Engineer (New Grad)" },
      mid: { level: "L2", title: "Software Engineer" },
      senior: { level: "L3", title: "Senior Software Engineer" },
      staff: { level: "L4", title: "Staff Software Engineer" },
      principal: { level: "L5", title: "Principal / Senior Staff Engineer" },
      manager: { level: "M3–M4", title: "Engineering Manager" },
    },
  },
  google: {
    displayName: "Google",
    tiers: {
      entry: { level: "L3", title: "Software Engineer II" },
      mid: { level: "L4", title: "Software Engineer III" },
      senior: { level: "L5", title: "Senior Software Engineer" },
      staff: { level: "L6", title: "Staff Software Engineer" },
      principal: { level: "L7+", title: "Senior Staff / Principal Engineer" },
      manager: { level: "L6 EM", title: "Engineering Manager" },
    },
  },
  meta: {
    displayName: "Meta",
    tiers: {
      entry: { level: "E3", title: "Software Engineer" },
      mid: { level: "E4", title: "Software Engineer" },
      senior: { level: "E5", title: "Senior Software Engineer" },
      staff: { level: "E6", title: "Staff Software Engineer" },
      principal: { level: "E7+", title: "Senior Staff / Principal Engineer" },
      manager: { level: "M1–M2", title: "Engineering Manager" },
    },
  },
  amazon: {
    displayName: "Amazon",
    tiers: {
      entry: { level: "L4", title: "SDE I" },
      mid: { level: "L5", title: "SDE II" },
      senior: { level: "L6", title: "Senior SDE" },
      staff: { level: "L6–L7", title: "Senior / Principal SDE" },
      principal: { level: "L7–L8", title: "Principal / Senior Principal SDE" },
      manager: { level: "L6–L7 SDM", title: "Software Development Manager" },
    },
  },
  microsoft: {
    displayName: "Microsoft",
    tiers: {
      entry: { level: "59–60", title: "Software Engineer" },
      mid: { level: "61–62", title: "Software Engineer II" },
      senior: { level: "63–64", title: "Senior Software Engineer" },
      staff: { level: "65–66", title: "Principal Software Engineer" },
      principal: { level: "67+", title: "Partner / Distinguished Engineer" },
      manager: { level: "64–66 EM", title: "Software Engineering Manager" },
    },
  },
  cloudflare: {
    displayName: "Cloudflare",
    tiers: {
      entry: { level: "IC1 / P1", title: "Software Engineer" },
      mid: { level: "IC2 / P2", title: "Software / Systems Engineer" },
      senior: {
        level: "IC3 / P3",
        title: "Senior Systems / Software Engineer",
      },
      staff: {
        level: "IC4–IC5 / P4–P5",
        title: "Staff / Principal Systems Engineer",
      },
      principal: {
        level: "IC6 / P6",
        title: "Distinguished / Principal Engineer",
      },
      manager: { level: "M3–M4", title: "Engineering Manager" },
    },
  },
  databricks: {
    displayName: "Databricks",
    tiers: {
      entry: { level: "L3", title: "Software Engineer" },
      mid: { level: "L4", title: "Software Engineer" },
      senior: { level: "L5", title: "Senior Software Engineer" },
      staff: { level: "L6", title: "Staff Software Engineer" },
      principal: { level: "L7+", title: "Senior Staff / Principal Engineer" },
      manager: { level: "M4–M5", title: "Engineering Manager" },
    },
  },
  figma: {
    displayName: "Figma",
    tiers: {
      entry: { level: "IC1", title: "Software Engineer" },
      mid: { level: "IC2", title: "Software Engineer" },
      senior: { level: "IC3", title: "Senior Software Engineer" },
      staff: { level: "IC4", title: "Staff Software Engineer" },
      principal: { level: "IC5+", title: "Principal Software Engineer" },
      manager: { level: "EM", title: "Engineering Manager" },
    },
  },
  anthropic: {
    displayName: "Anthropic",
    tiers: {
      entry: { level: "Early IC", title: "Software Engineer" },
      mid: { level: "Mid IC", title: "Software Engineer" },
      senior: {
        level: "Senior IC",
        title: "Senior Software / Research Engineer",
      },
      staff: { level: "Staff IC", title: "Staff Software / Systems Engineer" },
      principal: {
        level: "Principal IC",
        title: "Principal / Member of Technical Staff",
      },
      manager: { level: "EM", title: "Engineering Manager" },
    },
  },
  openai: {
    displayName: "OpenAI",
    tiers: {
      entry: { level: "L3", title: "Software Engineer" },
      mid: { level: "L4", title: "Software Engineer" },
      senior: { level: "L5", title: "Senior Software Engineer" },
      staff: { level: "L6", title: "Staff Software Engineer" },
      principal: { level: "L7+", title: "Principal / Research Engineer" },
      manager: { level: "EM", title: "Engineering Manager" },
    },
  },
  linear: {
    displayName: "Linear",
    tiers: {
      entry: { level: "Flat IC", title: "Product / Software Engineer" },
      mid: { level: "Flat IC", title: "Product / Software Engineer" },
      senior: {
        level: "Senior IC",
        title: "Senior Product / Systems Engineer",
      },
      staff: { level: "Staff IC", title: "Staff Product / Systems Engineer" },
      principal: { level: "Principal IC", title: "Principal Engineer" },
      manager: { level: "EM", title: "Engineering Manager" },
    },
  },
  vercel: {
    displayName: "Vercel",
    tiers: {
      entry: { level: "L2", title: "Software Engineer" },
      mid: { level: "L3", title: "Software Engineer" },
      senior: { level: "L4", title: "Senior Software Engineer" },
      staff: { level: "L5", title: "Staff Software Engineer" },
      principal: { level: "L6+", title: "Principal Software Engineer" },
      manager: { level: "EM", title: "Engineering Manager" },
    },
  },
  notion: {
    displayName: "Notion",
    tiers: {
      entry: { level: "L2", title: "Software Engineer" },
      mid: { level: "L3", title: "Software Engineer" },
      senior: { level: "L4", title: "Senior Software Engineer" },
      staff: { level: "L5", title: "Staff Software Engineer" },
      principal: { level: "L6+", title: "Principal Software Engineer" },
      manager: { level: "EM", title: "Engineering Manager" },
    },
  },
  spotify: {
    displayName: "Spotify",
    tiers: {
      entry: { level: "Engineer I", title: "Associate Software Engineer" },
      mid: { level: "Engineer II", title: "Software Engineer" },
      senior: { level: "Senior", title: "Senior Software Engineer" },
      staff: { level: "Staff", title: "Staff Software Engineer" },
      principal: { level: "Principal", title: "Principal Software Engineer" },
      manager: { level: "EM", title: "Engineering Manager" },
    },
  },
};

export function lookupCompanyLevelEquivalents(
  level: CareerLevelTier,
  companyNames: string[],
): CompanyLevelReference[] {
  const seen = new Set<string>();
  const results: CompanyLevelReference[] = [];
  for (const raw of companyNames) {
    const key = raw
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "");
    const ladder = COMPANY_LADDERS[key];
    if (ladder && !seen.has(key)) {
      seen.add(key);
      const entry = ladder.tiers[level];
      results.push({
        company: ladder.displayName,
        level: entry.level,
        titleEquivalent: entry.title,
      });
    }
  }
  return results;
}

function parseYearFromDate(raw: string): number | null {
  const match = raw.match(/\b(19\d{2}|20\d{2})\b/);
  return match ? Number(match[1]) : null;
}

function estimateYearsOfExperience(resume: Resume): number {
  let earliest = Number.POSITIVE_INFINITY;
  let latest = 0;
  const currentYear = new Date().getFullYear();
  for (const entry of resume.experience) {
    const start = parseYearFromDate(entry.startDate);
    if (start !== null && start < earliest) earliest = start;
    const end = /present|current/i.test(entry.endDate)
      ? currentYear
      : parseYearFromDate(entry.endDate);
    if (end !== null && end > latest) latest = end;
  }
  if (!Number.isFinite(earliest) || latest < earliest) return 0;
  return Math.max(0, latest - earliest);
}

export function inferResumeLevelLocally(resume: Resume): {
  level: CareerLevelTier;
  rationale: string;
  suggestedQuery: string;
} {
  const recentTitles = [
    resume.basics.headline,
    ...resume.experience.slice(0, 2).map((item) => item.role),
  ]
    .join(" ")
    .toLowerCase();
  const years = estimateYearsOfExperience(resume);

  let level: CareerLevelTier;
  if (
    /\b(engineering manager|director|vp of engineering|head of engineering|manager)\b/.test(
      recentTitles,
    )
  ) {
    level = "manager";
  } else if (
    /\b(principal|distinguished|fellow|architect)\b/.test(recentTitles)
  ) {
    level = "principal";
  } else if (/\b(staff|lead|tech lead)\b/.test(recentTitles) || years >= 9) {
    level = "staff";
  } else if (/\b(senior|sr\.?)\b/.test(recentTitles) || years >= 5) {
    level = "senior";
  } else if (
    /\b(intern|junior|jr\.?|entry|associate|new grad)\b/.test(recentTitles) ||
    years <= 1
  ) {
    level = "entry";
  } else {
    level = "mid";
  }

  const isDesign = /\b(designer|design|ux|ui)\b/.test(recentTitles);
  const isProduct = /\b(product manager|product management)\b/.test(
    recentTitles,
  );
  const baseFamily = isDesign
    ? "Product Designer"
    : isProduct
      ? "Product Manager"
      : "Software Engineer";

  const suggestedByLevel: Record<CareerLevelTier, string> = isDesign
    ? {
        entry: "Associate Product Designer, Product Designer",
        mid: "Product Designer, UX Designer",
        senior: "Senior Product Designer, Product Designer",
        staff:
          "Staff Product Designer, Principal Product Designer, Senior Product Designer",
        principal: "Principal Product Designer, Staff Product Designer",
        manager: "Design Manager, Head of Design",
      }
    : isProduct
      ? {
          entry: "Associate Product Manager, Product Manager",
          mid: "Product Manager",
          senior: "Senior Product Manager, Product Manager",
          staff:
            "Staff Product Manager, Group Product Manager, Principal Product Manager",
          principal: "Principal Product Manager, Director of Product",
          manager: "Group Product Manager, Director of Product",
        }
      : {
          entry: "Software Engineer, New Grad Software Engineer",
          mid: "Software Engineer, Backend Engineer, Full Stack Engineer",
          senior:
            "Senior Software Engineer, Software Engineer, Systems Engineer, Backend Engineer",
          staff:
            "Staff Software Engineer, Senior Software Engineer, Systems Engineer, Backend Engineer, Software Engineer",
          principal:
            "Principal Software Engineer, Staff Software Engineer, Senior Software Engineer, Systems Engineer, Software Engineer",
          manager: "Engineering Manager, Software Engineering Manager",
        };

  const rationale =
    years > 0
      ? `Estimated from recent titles and ~${years} years of experience on your resume (baseline ${baseFamily} track).`
      : `Estimated from your current headline and role titles (baseline ${baseFamily} track).`;

  return {
    level,
    rationale,
    suggestedQuery: suggestedByLevel[level],
  };
}

export function detectPostingLevel(
  posting: JobPosting,
): CareerLevelTier | null {
  const title = posting.title.toLowerCase();
  const company = posting.company.toLowerCase();

  if (
    /\b(intern|internship|co-op|new grad|university grad|entry[\s-]level|junior|jr\.?|associate)\b/.test(
      title,
    )
  ) {
    return "entry";
  }
  if (
    /\b(engineering manager|director|vp\b|head of engineering|manager)\b/.test(
      title,
    )
  ) {
    return "manager";
  }
  if (/\b(principal|distinguished|fellow)\b/.test(title)) {
    return "principal";
  }
  if (/\b(staff|lead\b|tech lead)\b/.test(title)) {
    return "staff";
  }
  if (/\b(senior|sr\.?|iii\b|3\b)\b/.test(title)) {
    return "senior";
  }
  if (/\b(ii\b|2\b|mid[\s-]level)\b/.test(title)) {
    return "mid";
  }

  // Company-specific explicit level tokens in title or top of description
  const snippet = `${title} ${posting.description.slice(0, 600).toLowerCase()}`;
  if (company.includes("stripe")) {
    if (/\bl5\b/.test(snippet)) return "principal";
    if (/\bl4\b/.test(snippet)) return "staff";
    if (/\bl3\b/.test(snippet)) return "senior";
    if (/\bl2\b/.test(snippet)) return "mid";
    if (/\bl1\b/.test(snippet)) return "entry";
  } else {
    if (/\b(l7|e7|ic6)\b/.test(snippet)) return "principal";
    if (/\b(l6|e6|ic5)\b/.test(snippet)) return "staff";
    if (/\b(l5|e5|ic4)\b/.test(snippet)) return "senior";
    if (/\b(l4|e4|ic3)\b/.test(snippet)) return "mid";
    if (/\b(l3|e3)\b/.test(snippet)) return "entry";
  }

  return null;
}

export type LevelFitKind =
  "exact" | "adjacent" | "stretch" | "underleveled" | "unspecified";

export type LevelFitEvaluation = {
  kind: LevelFitKind;
  detectedLevel: CareerLevelTier | null;
  label: string;
  scoreDelta: number;
};

export function isInternOrNewGradPosting(posting: JobPosting): boolean {
  return /\b(intern|internship|co-op|new grad|university grad)\b/i.test(
    posting.title,
  );
}

export function evaluateLevelFit(
  targetLevel: CareerLevelTier | null | undefined,
  detectedLevel: CareerLevelTier | null,
  internOrNewGrad = false,
): LevelFitEvaluation {
  if (!targetLevel) {
    return {
      kind: "unspecified",
      detectedLevel,
      label: detectedLevel
        ? `Posting level: ${CAREER_LEVEL_LABELS[detectedLevel]}`
        : "",
      scoreDelta: 0,
    };
  }
  if (internOrNewGrad && targetLevel !== "entry") {
    return {
      kind: "underleveled",
      detectedLevel: "entry",
      label: "Ineligible · Intern / New Grad",
      scoreDelta: -45,
    };
  }
  if (!detectedLevel) {
    return {
      kind: "unspecified",
      detectedLevel,
      label: "",
      scoreDelta: 0,
    };
  }
  if (targetLevel === detectedLevel) {
    return {
      kind: "exact",
      detectedLevel,
      label: `Level match · ${CAREER_LEVEL_LABELS[detectedLevel]}`,
      scoreDelta: 10,
    };
  }
  if (targetLevel === "manager" || detectedLevel === "manager") {
    return {
      kind: "stretch",
      detectedLevel,
      label: `Track shift · ${CAREER_LEVEL_LABELS[detectedLevel]}`,
      scoreDelta: -6,
    };
  }
  const diff = LEVEL_RANK[detectedLevel] - LEVEL_RANK[targetLevel];
  if (diff === 1) {
    return {
      kind: "adjacent",
      detectedLevel,
      label: `Reach +1 · ${CAREER_LEVEL_LABELS[detectedLevel]}`,
      scoreDelta: 4,
    };
  }
  if (diff === -1) {
    return {
      kind: "adjacent",
      detectedLevel,
      label: `Adjacent · ${CAREER_LEVEL_LABELS[detectedLevel]}`,
      scoreDelta: 4,
    };
  }
  if (diff >= 2) {
    return {
      kind: "stretch",
      detectedLevel,
      label: `Stretch · ${CAREER_LEVEL_LABELS[detectedLevel]}`,
      scoreDelta: -10,
    };
  }
  return {
    kind: "underleveled",
    detectedLevel,
    label: `Under-leveled · ${CAREER_LEVEL_LABELS[detectedLevel]}`,
    scoreDelta: -14,
  };
}

export type JobFunctionFamily =
  | "engineering"
  | "design"
  | "product"
  | "data"
  | "sales"
  | "recruiting"
  | "marketing"
  | "finance_legal_ops"
  | "general";

export const JOB_FUNCTION_LABELS: Record<JobFunctionFamily, string> = {
  engineering: "Engineering",
  design: "Design",
  product: "Product",
  data: "Data & ML",
  sales: "Sales & GTM",
  recruiting: "Recruiting & People",
  marketing: "Marketing",
  finance_legal_ops: "Finance, Legal & Ops",
  general: "General",
};

function classifyRoleTitleText(text: string): JobFunctionFamily {
  const lower = text.toLowerCase();

  // Check clearly non-engineering business tracks before generic terms like "engineer"
  // (e.g. "Recruiting Coordinator", "Channel Sales Executive", "GTM Recruiter").
  if (
    /\b(recruiter|recruiting|talent acquisition|sourcer|people operations|human resources|\bhr\b|compensation partner|benefits specialist)\b/.test(
      lower,
    )
  ) {
    return "recruiting";
  }
  if (
    /\b(account executive|sales executive|channel sales|enterprise sales|sales representative|sales manager|sales director|account manager|business development|\bbdr\b|\bsdr\b|customer success|solutions consultant|partnerships|alliances|revenue operations|\bgtm\b)\b/.test(
      lower,
    ) &&
    !/\b(software engineer|systems engineer|backend engineer|frontend engineer|fullstack engineer|full[\s-]stack engineer)\b/.test(
      lower,
    )
  ) {
    return "sales";
  }
  if (
    /\b(marketing|brand manager|demand gen|copywriter|social media|public relations|communications manager|field marketing|event marketing|growth marketing)\b/.test(
      lower,
    )
  ) {
    return "marketing";
  }
  if (
    /\b(accountant|accounting|controller|\btax\b|auditor|financial analyst|fp&a|counsel|attorney|\blegal\b|paralegal|payroll|executive assistant|office manager|workplace|procurement|supply chain|customer support specialist|technical support representative)\b/.test(
      lower,
    )
  ) {
    return "finance_legal_ops";
  }
  if (
    /\b(product designer|ux designer|ui designer|visual designer|interaction designer|content designer|design systems|ux researcher|user researcher|design manager|head of design)\b/.test(
      lower,
    )
  ) {
    return "design";
  }
  if (
    /\b(product manager|product management|product owner|technical program manager|\btpm\b|program manager|project manager)\b/.test(
      lower,
    )
  ) {
    return "product";
  }
  if (
    /\b(data scientist|data analyst|analytics engineer|research scientist|machine learning scientist|quantitative researcher|business intelligence)\b/.test(
      lower,
    )
  ) {
    return "data";
  }
  if (
    /\b(software engineer|systems engineer|backend engineer|frontend engineer|full[\s-]?stack engineer|platform engineer|infrastructure engineer|security engineer|site reliability|\bsre\b|devops|cloud engineer|mobile engineer|ios engineer|android engineer|embedded engineer|firmware engineer|data engineer|ml engineer|ai engineer|developer|programmer|architect|engineering manager|member of technical staff|\bengineer\b)\b/.test(
      lower,
    )
  ) {
    return "engineering";
  }

  return "general";
}

export function detectResumeFunctionFamily(resume: Resume): JobFunctionFamily {
  const titleText = [
    resume.basics.headline,
    ...resume.experience.slice(0, 3).map((entry) => entry.role),
  ].join(" ");
  return classifyRoleTitleText(titleText);
}

export function detectPostingFunctionFamily(
  posting: JobPosting,
): JobFunctionFamily {
  const fromTitle = classifyRoleTitleText(posting.title);
  if (fromTitle !== "general") return fromTitle;
  return classifyRoleTitleText(posting.tags.join(" "));
}

export type FunctionFitEvaluation = {
  compatible: boolean;
  resumeFamily: JobFunctionFamily;
  postingFamily: JobFunctionFamily;
  label: string;
};

export function evaluateFunctionFit(
  resumeFamily: JobFunctionFamily,
  postingFamily: JobFunctionFamily,
): FunctionFitEvaluation {
  if (
    resumeFamily === "general" ||
    postingFamily === "general" ||
    resumeFamily === postingFamily
  ) {
    return {
      compatible: true,
      resumeFamily,
      postingFamily,
      label: "",
    };
  }
  const adjacentPairs: Array<[JobFunctionFamily, JobFunctionFamily]> = [
    ["engineering", "data"],
    ["design", "product"],
  ];
  const isAdjacent = adjacentPairs.some(
    ([a, b]) =>
      (resumeFamily === a && postingFamily === b) ||
      (resumeFamily === b && postingFamily === a),
  );
  if (isAdjacent) {
    return {
      compatible: true,
      resumeFamily,
      postingFamily,
      label: `Adjacent track · ${JOB_FUNCTION_LABELS[postingFamily]}`,
    };
  }
  return {
    compatible: false,
    resumeFamily,
    postingFamily,
    label: `Different track · ${JOB_FUNCTION_LABELS[postingFamily]}`,
  };
}
