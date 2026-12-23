import { z } from "zod";

export const JOB_FINDER_PREFS_KEY = "resumesmith.job-finder.v1";
export const MAX_ATS_BOARDS = 150;
export const MAX_JOB_SEARCH_LIMIT = 500;
export const MAX_JOB_AI_CANDIDATES = 5;

export const atsBoardKindSchema = z.enum([
  "greenhouse",
  "lever",
  "ashby",
  "workday",
  "amazon",
  "apple",
  "netflix",
  "atlassian",
]);
export type AtsBoardKind = z.infer<typeof atsBoardKindSchema>;

export const jobSourceKindSchema = z.enum([
  "greenhouse",
  "lever",
  "ashby",
  "workday",
  "amazon",
  "apple",
  "netflix",
  "atlassian",
  "adzuna",
  "jsearch",
  "himalayas",
  "remotive",
  "arbeitnow",
  "manual",
]);
export type JobSourceKind = z.infer<typeof jobSourceKindSchema>;

export const jobAggregatorKindSchema = z.enum(["adzuna", "jsearch"]);
export type JobAggregatorKind = z.infer<typeof jobAggregatorKindSchema>;

export const jobAggregatorCredentialStatusSchema = z
  .object({
    provider: jobAggregatorKindSchema,
    configured: z.boolean(),
    hasStoredKey: z.boolean(),
    hasEnvKey: z.boolean(),
  })
  .strict();
export type JobAggregatorCredentialStatus = z.infer<
  typeof jobAggregatorCredentialStatusSchema
>;

export const ATS_BOARD_LABELS: Record<AtsBoardKind, string> = {
  greenhouse: "Greenhouse",
  lever: "Lever",
  ashby: "Ashby",
  workday: "Workday",
  amazon: "Amazon",
  apple: "Apple",
  netflix: "Netflix",
  atlassian: "Atlassian",
};

export const JOB_SOURCE_LABELS: Record<JobSourceKind, string> = {
  greenhouse: "Greenhouse",
  lever: "Lever",
  ashby: "Ashby",
  workday: "Workday",
  amazon: "Amazon Jobs",
  apple: "Apple Jobs",
  netflix: "Netflix Jobs",
  atlassian: "Atlassian Jobs",
  adzuna: "Adzuna",
  jsearch: "JSearch",
  himalayas: "Himalayas",
  remotive: "Remotive",
  arbeitnow: "Arbeitnow",
  manual: "Pasted JD",
};

const ATS_SLUG_PATTERN = /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,79}$/;

export function validateAtsSlug(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 80) {
    return "Board slug must be 1–80 characters.";
  }
  if (trimmed.includes("..")) {
    return "Board slug cannot contain '..'.";
  }
  if (!ATS_SLUG_PATTERN.test(trimmed)) {
    return "Use only letters, numbers, hyphens, underscores, or dots (starting with a letter or number).";
  }
  return null;
}

export const atsBoardTargetSchema = z
  .object({
    kind: atsBoardKindSchema,
    slug: z
      .string()
      .trim()
      .min(1)
      .max(80)
      .refine((value) => validateAtsSlug(value) === null, "Invalid ATS slug"),
    label: z.string().trim().max(120).optional(),
  })
  .strict();

export type AtsBoardTarget = z.infer<typeof atsBoardTargetSchema>;

export const jobSearchRequestSchema = z
  .object({
    query: z.string().max(500),
    location: z.string().max(500),
    remoteOnly: z.boolean(),
    includeAdzuna: z.boolean().default(false),
    includeJsearch: z.boolean().default(false),
    includeHimalayas: z.boolean().default(true),
    includeRemotive: z.boolean(),
    includeArbeitnow: z.boolean(),
    atsBoards: z.array(atsBoardTargetSchema).max(MAX_ATS_BOARDS),
    limit: z.number().int().min(1).max(MAX_JOB_SEARCH_LIMIT),
  })
  .strict();

export type JobSearchRequest = z.infer<typeof jobSearchRequestSchema>;

export const jobPostingSchema = z
  .object({
    id: z.string().min(1).max(240),
    source: jobSourceKindSchema,
    sourceLabel: z.string().max(200),
    title: z.string().min(1).max(240),
    company: z.string().max(200),
    location: z.string().max(200),
    remote: z.boolean(),
    url: z.string().max(2_000),
    publishedAt: z.string().max(60),
    description: z.string().max(20_000),
    tags: z.array(z.string().max(80)).max(24),
  })
  .strict();

export type JobPosting = z.infer<typeof jobPostingSchema>;

export const MAX_SHORTLIST_JOBS = 100;

/** Jobs that outlive a search: everything pasted, plus search results the user saved. */
export const jobShortlistSchema = z
  .object({
    version: z.literal(1),
    postings: z.array(jobPostingSchema).max(MAX_SHORTLIST_JOBS),
    savedIds: z.array(z.string().min(1).max(240)).max(MAX_SHORTLIST_JOBS),
  })
  .strict()
  .superRefine(({ postings, savedIds }, ctx) => {
    const postingIds = new Set(postings.map((posting) => posting.id));
    const saved = new Set(savedIds);
    if (postingIds.size !== postings.length || saved.size !== savedIds.length) {
      ctx.addIssue({
        code: "custom",
        message: "Saved jobs contain duplicate ids.",
      });
    }
    if (savedIds.some((id) => !postingIds.has(id))) {
      ctx.addIssue({
        code: "custom",
        message: "Saved jobs reference a missing posting.",
      });
    }
    if (postings.some((p) => p.source !== "manual" && !saved.has(p.id))) {
      ctx.addIssue({
        code: "custom",
        message: "Saved jobs contain a search result that is not saved.",
      });
    }
  });

export type JobShortlist = z.infer<typeof jobShortlistSchema>;

export function emptyJobShortlist(): JobShortlist {
  return { version: 1, postings: [], savedIds: [] };
}

export const jobSourceStatusSchema = z
  .object({
    source: jobSourceKindSchema,
    label: z.string().max(200),
    fetchedCount: z.number().int().min(0),
    matchedCount: z.number().int().min(0),
    error: z.string().max(1000).nullable().optional(),
  })
  .strict();

export type JobSourceStatus = z.infer<typeof jobSourceStatusSchema>;

export const jobSearchResponseSchema = z
  .object({
    postings: z.array(jobPostingSchema).max(MAX_JOB_SEARCH_LIMIT),
    sources: z.array(jobSourceStatusSchema).max(165),
    truncated: z.boolean(),
  })
  .strict();

export type JobSearchResponse = z.infer<typeof jobSearchResponseSchema>;

export const jobMatchAiCandidateSchema = z
  .object({
    jobId: z.string().min(1).max(100),
    title: z.string().min(1).max(500),
    company: z.string().max(500),
    location: z.string().max(500),
    description: z.string().max(16_000),
  })
  .strict();

export type JobMatchAiCandidate = z.infer<typeof jobMatchAiCandidateSchema>;

export const jobFitVerdictSchema = z.enum(["strong", "good", "stretch"]);
export type JobFitVerdict = z.infer<typeof jobFitVerdictSchema>;

export const jobMatchAiItemSchema = z
  .object({
    jobId: z.string().min(1).max(100),
    verdict: jobFitVerdictSchema,
    fitSummary: z.string().min(1).max(2_000),
    strengths: z.array(z.string().max(500)).max(6),
    gaps: z.array(z.string().max(500)).max(6),
    tailoringAngle: z.string().min(1).max(2_000),
  })
  .strict();

export type JobMatchAiItem = z.infer<typeof jobMatchAiItemSchema>;

export const jobMatchAiReportSchema = z
  .object({
    items: z.array(jobMatchAiItemSchema).min(1).max(MAX_JOB_AI_CANDIDATES),
  })
  .strict();

export type JobMatchAiReport = z.infer<typeof jobMatchAiReportSchema>;

export const careerLevelTierSchema = z.enum([
  "entry",
  "mid",
  "senior",
  "staff",
  "principal",
  "manager",
]);
export type CareerLevelTier = z.infer<typeof careerLevelTierSchema>;

export const companyLevelMappingSchema = z
  .object({
    company: z.string().min(1).max(120),
    level: z.string().min(1).max(120),
    titleEquivalent: z.string().min(1).max(200),
    rationale: z.string().min(1).max(500),
  })
  .strict();
export type CompanyLevelMapping = z.infer<typeof companyLevelMappingSchema>;

export const jobSearchProfileSchema = z
  .object({
    targetLevel: careerLevelTierSchema,
    levelLabel: z.string().min(1).max(500),
    levelRationale: z.string().min(1).max(2_000),
    suggestedQueries: z.array(z.string().min(1).max(120)).min(1).max(8),
    coreSkills: z.array(z.string().min(1).max(100)).max(12),
    companyLevels: z.array(companyLevelMappingSchema).max(12),
  })
  .strict();
export type JobSearchProfile = z.infer<typeof jobSearchProfileSchema>;

export function validateJobMatchAiReport(
  raw: unknown,
  expectedJobIds: string[],
): JobMatchAiReport {
  const parsed = jobMatchAiReportSchema.parse(raw);
  const expected = new Set(expectedJobIds);
  if (parsed.items.length !== expected.size) {
    throw new Error(
      "AI job match report returned a mismatched number of job evaluations.",
    );
  }
  const seen = new Set<string>();
  for (const item of parsed.items) {
    if (!expected.has(item.jobId) || seen.has(item.jobId)) {
      throw new Error(
        `AI job match report returned an unknown or duplicate jobId: ${item.jobId}`,
      );
    }
    seen.add(item.jobId);
  }
  return parsed;
}

export const STARTER_ATS_PRESETS: AtsBoardTarget[] = [
  // Big Tech (Direct Portals & Workday)
  { kind: "apple", slug: "apple", label: "Apple" },
  { kind: "amazon", slug: "amazon", label: "Amazon / AWS" },
  { kind: "netflix", slug: "netflix", label: "Netflix" },
  { kind: "atlassian", slug: "atlassian", label: "Atlassian" },
  {
    kind: "workday",
    slug: "nvidia.wd5.NVIDIAExternalCareerSite",
    label: "Nvidia",
  },
  {
    kind: "workday",
    slug: "salesforce.wd12.External_Career_Site",
    label: "Salesforce",
  },
  {
    kind: "workday",
    slug: "salesforce.wd12.Slack",
    label: "Slack",
  },
  {
    kind: "workday",
    slug: "adobe.wd5.external_experienced",
    label: "Adobe",
  },
  { kind: "workday", slug: "paypal.wd1.jobs", label: "PayPal" },
  {
    kind: "workday",
    slug: "crowdstrike.wd5.crowdstrikecareers",
    label: "CrowdStrike",
  },
  { kind: "workday", slug: "workday.wd5.Workday", label: "Workday" },
  { kind: "workday", slug: "intel.wd1.External", label: "Intel" },
  { kind: "workday", slug: "cisco.wd5.Cisco_Careers", label: "Cisco" },
  { kind: "workday", slug: "ebay.wd5.apply", label: "eBay" },
  { kind: "workday", slug: "zoom.wd5.Zoom", label: "Zoom" },
  {
    kind: "workday",
    slug: "broadcom.wd1.External_Career",
    label: "Broadcom",
  },
  {
    kind: "workday",
    slug: "capitalone.wd12.Capital_One",
    label: "Capital One",
  },
  { kind: "workday", slug: "hpe.wd5.Jobsathpe", label: "HPE" },
  { kind: "workday", slug: "hp.wd5.ExternalCareerSite", label: "HP" },
  { kind: "workday", slug: "marvell.wd1.MarvellCareers", label: "Marvell" },
  {
    kind: "workday",
    slug: "cadence.wd1.External_Careers",
    label: "Cadence",
  },
  { kind: "workday", slug: "autodesk.wd1.Ext", label: "Autodesk" },
  {
    kind: "workday",
    slug: "zillow.wd5.Zillow_Group_External",
    label: "Zillow",
  },
  // Frontier AI & ML
  { kind: "ashby", slug: "openai", label: "OpenAI" },
  { kind: "greenhouse", slug: "anthropic", label: "Anthropic" },
  { kind: "ashby", slug: "perplexity", label: "Perplexity" },
  { kind: "greenhouse", slug: "scaleai", label: "Scale AI" },
  { kind: "greenhouse", slug: "coreweave", label: "CoreWeave" },
  { kind: "ashby", slug: "sierra", label: "Sierra" },
  { kind: "greenhouse", slug: "gleanwork", label: "Glean" },
  { kind: "greenhouse", slug: "togetherai", label: "Together AI" },
  { kind: "greenhouse", slug: "sambanovasystems", label: "SambaNova" },
  { kind: "greenhouse", slug: "c3iot", label: "C3.ai" },
  { kind: "ashby", slug: "writer", label: "Writer" },
  { kind: "ashby", slug: "cohere", label: "Cohere" },
  { kind: "ashby", slug: "elevenlabs", label: "ElevenLabs" },
  { kind: "ashby", slug: "harvey", label: "Harvey" },
  { kind: "ashby", slug: "modal", label: "Modal" },
  { kind: "ashby", slug: "character", label: "Character.AI" },
  { kind: "ashby", slug: "replit", label: "Replit" },
  // Cloud, Data, Security & Developer Platforms
  { kind: "greenhouse", slug: "databricks", label: "Databricks" },
  { kind: "ashby", slug: "snowflake", label: "Snowflake" },
  { kind: "greenhouse", slug: "cloudflare", label: "Cloudflare" },
  { kind: "greenhouse", slug: "purestorage", label: "Pure Storage" },
  { kind: "greenhouse", slug: "rubrik", label: "Rubrik" },
  { kind: "greenhouse", slug: "datadog", label: "Datadog" },
  { kind: "greenhouse", slug: "mongodb", label: "MongoDB" },
  { kind: "greenhouse", slug: "elastic", label: "Elastic" },
  { kind: "ashby", slug: "temporal", label: "Temporal" },
  { kind: "greenhouse", slug: "cribl", label: "Cribl" },
  { kind: "greenhouse", slug: "fastly", label: "Fastly" },
  { kind: "greenhouse", slug: "launchdarkly", label: "LaunchDarkly" },
  { kind: "greenhouse", slug: "cockroachlabs", label: "Cockroach Labs" },
  { kind: "ashby", slug: "neon", label: "Neon" },
  { kind: "greenhouse", slug: "okta", label: "Okta" },
  { kind: "greenhouse", slug: "zscaler", label: "Zscaler" },
  { kind: "greenhouse", slug: "netskope", label: "Netskope" },
  { kind: "greenhouse", slug: "boxinc", label: "Box" },
  { kind: "greenhouse", slug: "gitlab", label: "GitLab" },
  { kind: "greenhouse", slug: "vercel", label: "Vercel" },
  { kind: "ashby", slug: "supabase", label: "Supabase" },
  { kind: "ashby", slug: "posthog", label: "PostHog" },
  { kind: "ashby", slug: "linear", label: "Linear" },
  { kind: "greenhouse", slug: "figma", label: "Figma" },
  { kind: "ashby", slug: "notion", label: "Notion" },
  { kind: "greenhouse", slug: "airtable", label: "Airtable" },
  { kind: "greenhouse", slug: "asana", label: "Asana" },
  { kind: "ashby", slug: "zapier", label: "Zapier" },
  { kind: "greenhouse", slug: "twilio", label: "Twilio" },
  { kind: "greenhouse", slug: "intercom", label: "Intercom" },
  { kind: "greenhouse", slug: "hubspotjobs", label: "HubSpot" },
  { kind: "ashby", slug: "vanta", label: "Vanta" },
  { kind: "greenhouse", slug: "mixpanel", label: "Mixpanel" },
  { kind: "greenhouse", slug: "samsara", label: "Samsara" },
  { kind: "greenhouse", slug: "verkada", label: "Verkada" },
  { kind: "greenhouse", slug: "motive", label: "Motive" },
  { kind: "greenhouse", slug: "lattice", label: "Lattice" },
  { kind: "lever", slug: "coupa", label: "Coupa" },
  { kind: "greenhouse", slug: "squarespace", label: "Squarespace" },
  // Fintech & Enterprise
  { kind: "greenhouse", slug: "stripe", label: "Stripe" },
  { kind: "greenhouse", slug: "coinbase", label: "Coinbase" },
  { kind: "greenhouse", slug: "block", label: "Block" },
  { kind: "greenhouse", slug: "ripple", label: "Ripple" },
  { kind: "greenhouse", slug: "carta", label: "Carta" },
  { kind: "ashby", slug: "plaid", label: "Plaid" },
  { kind: "ashby", slug: "ramp", label: "Ramp" },
  { kind: "greenhouse", slug: "brex", label: "Brex" },
  { kind: "greenhouse", slug: "affirm", label: "Affirm" },
  { kind: "greenhouse", slug: "chime", label: "Chime" },
  { kind: "greenhouse", slug: "robinhood", label: "Robinhood" },
  { kind: "greenhouse", slug: "toast", label: "Toast" },
  { kind: "greenhouse", slug: "sofi", label: "SoFi" },
  { kind: "greenhouse", slug: "gusto", label: "Gusto" },
  { kind: "greenhouse", slug: "faire", label: "Faire" },
  { kind: "greenhouse", slug: "flexport", label: "Flexport" },
  { kind: "greenhouse", slug: "checkr", label: "Checkr" },
  { kind: "lever", slug: "wealthfront", label: "Wealthfront" },
  { kind: "ashby", slug: "benchling", label: "Benchling" },
  { kind: "greenhouse", slug: "flatironhealth", label: "Flatiron Health" },
  { kind: "lever", slug: "ro", label: "Ro" },
  { kind: "lever", slug: "palantir", label: "Palantir" },
  // Consumer, Social, Gaming & Autonomous / Aerospace
  { kind: "greenhouse", slug: "airbnb", label: "Airbnb" },
  { kind: "greenhouse", slug: "doordashusa", label: "DoorDash" },
  { kind: "greenhouse", slug: "lyft", label: "Lyft" },
  { kind: "greenhouse", slug: "pinterest", label: "Pinterest" },
  { kind: "greenhouse", slug: "instacart", label: "Instacart" },
  { kind: "greenhouse", slug: "reddit", label: "Reddit" },
  { kind: "greenhouse", slug: "dropbox", label: "Dropbox" },
  { kind: "greenhouse", slug: "discord", label: "Discord" },
  { kind: "greenhouse", slug: "roku", label: "Roku" },
  { kind: "greenhouse", slug: "roblox", label: "Roblox" },
  { kind: "greenhouse", slug: "riotgames", label: "Riot Games" },
  { kind: "greenhouse", slug: "twitch", label: "Twitch" },
  { kind: "lever", slug: "spotify", label: "Spotify" },
  { kind: "greenhouse", slug: "duolingo", label: "Duolingo" },
  { kind: "greenhouse", slug: "coursera", label: "Coursera" },
  { kind: "greenhouse", slug: "nextdoor", label: "Nextdoor" },
  { kind: "ashby", slug: "quora", label: "Quora" },
  { kind: "greenhouse", slug: "upwork", label: "Upwork" },
  { kind: "greenhouse", slug: "stitchfix", label: "Stitch Fix" },
  { kind: "greenhouse", slug: "waymo", label: "Waymo" },
  { kind: "lever", slug: "zoox", label: "Zoox" },
  { kind: "greenhouse", slug: "nuro", label: "Nuro" },
  { kind: "greenhouse", slug: "archer", label: "Archer Aviation" },
  { kind: "greenhouse", slug: "planetlabs", label: "Planet Labs" },
  { kind: "greenhouse", slug: "andurilindustries", label: "Anduril" },
  { kind: "greenhouse", slug: "spacex", label: "SpaceX" },
];

export type JobFinderPreferences = JobSearchRequest;

export function defaultJobFinderPreferences(): JobFinderPreferences {
  return {
    query: "",
    location: "",
    remoteOnly: false,
    includeAdzuna: false,
    includeJsearch: false,
    includeHimalayas: true,
    includeRemotive: true,
    includeArbeitnow: false,
    atsBoards: STARTER_ATS_PRESETS.map((preset) => ({ ...preset })),
    limit: 250,
  };
}

const LEGACY_20_STARTER_SLUGS =
  "greenhouse:stripe,greenhouse:anthropic,ashby:openai,greenhouse:databricks,greenhouse:figma,greenhouse:cloudflare,greenhouse:datadog,greenhouse:airbnb,greenhouse:coinbase,greenhouse:vercel,ashby:linear,ashby:notion,ashby:ramp,ashby:plaid,greenhouse:reddit,greenhouse:dropbox,greenhouse:discord,greenhouse:robinhood,greenhouse:gusto,lever:spotify";

function isLegacyMinimalStarterBoards(boards: AtsBoardTarget[]): boolean {
  const keys = boards.map((b) => `${b.kind}:${b.slug}`).join(",");
  const hasAnyBigTechDirect = boards.some(
    (b) => b.kind === "amazon" || b.kind === "workday",
  );
  const hasApple = boards.some((b) => b.kind === "apple");
  const hasPureStorage = boards.some((b) => b.slug === "purestorage");
  return (
    keys === "greenhouse:stripe,greenhouse:cloudflare,ashby:linear" ||
    keys === LEGACY_20_STARTER_SLUGS ||
    (boards.length === 68 &&
      !hasAnyBigTechDirect &&
      keys.startsWith("ashby:openai,greenhouse:anthropic,")) ||
    (boards.length === 81 &&
      !hasApple &&
      keys.startsWith(
        "amazon:amazon,workday:nvidia.wd5.NVIDIAExternalCareerSite,",
      )) ||
    (boards.length === 88 &&
      !hasPureStorage &&
      keys.startsWith("apple:apple,amazon:amazon,netflix:netflix,"))
  );
}

export function loadJobFinderPreferences(): JobFinderPreferences {
  try {
    const storage =
      typeof window !== "undefined" ? window.localStorage : undefined;
    const raw = storage?.getItem(JOB_FINDER_PREFS_KEY);
    if (!raw) return defaultJobFinderPreferences();
    const parsed = jobSearchRequestSchema.safeParse(JSON.parse(raw));
    if (parsed.success) {
      // Seamlessly upgrade older untouched starter watchlists to the expanded preset list.
      if (isLegacyMinimalStarterBoards(parsed.data.atsBoards)) {
        return {
          ...parsed.data,
          includeHimalayas: true,
          atsBoards: STARTER_ATS_PRESETS.map((preset) => ({ ...preset })),
          limit: Math.max(parsed.data.limit, 250),
        };
      }
      return parsed.data;
    }
  } catch {
    // Fall back to safe defaults if localStorage is unavailable or invalid.
  }
  return defaultJobFinderPreferences();
}

export function saveJobFinderPreferences(prefs: JobFinderPreferences): void {
  try {
    const storage =
      typeof window !== "undefined" ? window.localStorage : undefined;
    if (!storage) return;
    const valid = jobSearchRequestSchema.parse(prefs);
    storage.setItem(JOB_FINDER_PREFS_KEY, JSON.stringify(valid));
  } catch {
    // Ignore storage quota / privacy mode failures for non-essential search prefs.
  }
}
