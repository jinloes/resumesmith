import {
  estimatePageCount,
  formatEducationDegree,
  getPdfMetrics,
  jobKeywords,
  projectRoleLabel,
  resumeTotalSkillCount,
  type AprTarget,
  type Resume,
  type SectionKey,
} from "./model";
import { findSkillEvidence } from "./skillEvidence";

export const MAX_BULLET_RECOMMENDED_CHARS = 220;
export const APPROACHING_BULLET_CHARS = 180;
export const SHORTEN_BULLET_FEEDBACK =
  "Shorten to under 220 characters (1–2 lines) while keeping the core action and metrics.";

export type AuditCategory =
  "Completeness" | "Impact & Verbs" | "Formatting & Length" | "Role Alignment";

export type AuditStatus = "pass" | "warn" | "info";

export type AuditFinding = {
  location: string;
  excerpt: string;
  reason?: string;
  section: SectionKey;
  entryId: string;
  aprTarget?: AprTarget;
  overLength?: boolean;
};

export type AuditItem = {
  id: string;
  category: AuditCategory;
  status: AuditStatus;
  label: string;
  detail: string;
  targetTab: "content" | "copilot" | "style";
  /** Which view to open when the target is Tailor & Coach. */
  targetView?: "coach" | "tailor";
  /** The highlight Coach opens on, instead of the first without a result. */
  coachTarget?: AprTarget;
  findings?: AuditFinding[];
  missingSkills?: string[];
};

export type ResumeAudit = {
  passed: number;
  total: number;
  warnings: number;
  items: AuditItem[];
};

const WEAK_OPENERS = [
  /^responsible\s+for\b/i,
  /^helped\s+(?:with|to)?\b/i,
  /^worked\s+(?:on|with)\b/i,
  /^assisted\s+(?:with|in)?\b/i,
  /^tasked\s+with\b/i,
  /^duties\s+included\b/i,
  /^participated\s+in\b/i,
  /^involved\s+in\b/i,
  /^was\s+responsible\b/i,
];

const FIRST_PERSON = /(?:^|[^a-zA-Z])(?:I|me|my|myself|we|our)(?:$|[^a-zA-Z])/;

const MANUAL_BULLET_PREFIX =
  /^\s*(?:[•▪▸◦‣⁃●○■□◆◇★☆➤➣➔➢✓✔✗✘→⇒\-*–—]\s+|\d+[.)]\s+)/;
const EMBEDDED_BREAK_OR_TAB = /[\r\n\t]/;
const MARKDOWN_SYNTAX =
  /(?:\*\*[^*\n]+\*\*|__[^_\n]+__|`[^`\n]+`|\[[^\]]+\]\(https?:\/\/[^)]+\))/i;
const RAW_URL = /(?:^|\s)(?:https?:\/\/|www\.)\S+/i;
const DECORATIVE_GLYPH =
  /(?:[\p{Extended_Pictographic}\u2190-\u21FF\u2500-\u25FF\u2600-\u27BF]|\uFE0F)/u;
const PIPE_TABLE_LIKE = /(?:\|[^|]+){2,}/;

function hasHiddenControlChar(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (
      (code <= 0x1f && code !== 0x09 && code !== 0x0a && code !== 0x0d) ||
      code === 0x7f ||
      (code >= 0x200b && code <= 0x200d) ||
      code === 0xfeff
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Checks a single highlight bullet for formatting patterns that commonly break
 * or garble Applicant Tracking System (ATS) text extraction.
 */
export function findBulletAtsIssues(bullet: string): string[] {
  if (!bullet.trim()) return [];
  const issues: string[] = [];
  if (MANUAL_BULLET_PREFIX.test(bullet)) {
    issues.push("manual bullet prefix");
  }
  if (EMBEDDED_BREAK_OR_TAB.test(bullet)) {
    issues.push("embedded line breaks or tabs");
  }
  if (MARKDOWN_SYNTAX.test(bullet)) {
    issues.push("Markdown syntax");
  }
  if (RAW_URL.test(bullet)) {
    issues.push("raw URL");
  }
  if (DECORATIVE_GLYPH.test(bullet)) {
    issues.push("emojis, arrows, or decorative symbols");
  }
  if (PIPE_TABLE_LIKE.test(bullet)) {
    issues.push("pipe-separated columns");
  }
  if (hasHiddenControlChar(bullet)) {
    issues.push("hidden control characters");
  }
  return issues;
}

const SUMMARY_FILLER_PATTERNS: { pattern: RegExp; label: string }[] = [
  {
    pattern:
      /\b(?:looking\s+for|seeking)\s+(?:a\s+)?(?:new\s+)?(?:position|role|opportunity|job|challenge)\b/i,
    label: "objective filler (“Looking for / Seeking a role…”)",
  },
  {
    pattern: /^\s*objective\s*:/i,
    label: "outdated “Objective:” prefix",
  },
  {
    pattern:
      /\b(?:hard-?working|self-?motivated|team\s+player|go-?getter|detail-?oriented\s+professional|results-?driven\s+professional)\b/i,
    label: "generic buzzword filler",
  },
];

const DOMAIN_ACRONYM_EXPANSIONS: Record<string, string> = {
  DLP: "Data Loss Prevention",
  CSPM: "Cloud Security Posture Management",
  CPQ: "Configure, Price, Quote",
  IAM: "Identity and Access Management",
  RBAC: "Role-Based Access Control",
  SIEM: "Security Information and Event Management",
  SOAR: "Security Orchestration, Automation, and Response",
  EDR: "Endpoint Detection and Response",
  XDR: "Extended Detection and Response",
  CASB: "Cloud Access Security Broker",
  SASE: "Secure Access Service Edge",
  ZTNA: "Zero Trust Network Access",
  ETL: "Extract, Transform, Load",
  CDC: "Change Data Capture",
  RAG: "Retrieval-Augmented Generation",
  KYC: "Know Your Customer",
  AML: "Anti-Money Laundering",
  ACH: "Automated Clearing House",
  MTTR: "Mean Time to Recovery",
  SLO: "Service Level Objective",
  SLA: "Service Level Agreement",
  OIDC: "OpenID Connect",
  SAML: "Security Assertion Markup Language",
  SCIM: "System for Cross-domain Identity Management",
  WAF: "Web Application Firewall",
};

// "targeting 3,700 escalations" is a goal, so its numbers are not a result.
const GOAL_CLAUSE =
  /\b(?:(?:targeting|aiming\s+for)\s+(?:an?\s+|about\s+|over\s+|up\s+to\s+)?[~$€£]?\d|(?:aiming|projected|expected|estimated)\s+to\b)(?:(?!,\s|;).)*/gi;
const PRODUCT_BEFORE = /\s[A-Z][\w+#.]*\s(?:\d[\d.]*\s(?:to|and|or)\s)?$/;
const YEAR_BEFORE =
  /(?:\b(?:in|since|until|during|from|by|early|mid|late|january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sept?|oct|nov|dec)|\b(?:19|20)\d{2}\s?(?:to|and|[–-]))\s?$/i;

/** Whether a highlight states a goal without a measured result. */
export function statesOnlyGoal(bullet: string): boolean {
  return bullet.search(GOAL_CLAUSE) >= 0 && !hasMeasuredResult(bullet);
}

/** Whether a highlight states a measured result or scale, rather than only a goal. */
export function hasMeasuredResult(bullet: string): boolean {
  const text = bullet.replace(GOAL_CLAUSE, " ");
  if (/\b(?:doubl|tripl|quadrupl|halv)(?:ed|ing)\b/i.test(text)) return true;
  for (const match of text.matchAll(/\d+(?:[.,]\d+)*/g)) {
    const number = match[0];
    const before = text.slice(0, match.index);
    const after = text
      .slice(match.index + number.length)
      .replace(/^\s?[–-]\s?\d+(?:[.,]\d+)*/, "");
    if (/[$€£]\s?$/.test(before)) return true;
    // Part of a name or fraction: S3, v1.0, HTTP/2, GPT-4, 24/7.
    if (/(?:[\w./]|[A-Za-z]-)$/.test(before) || /^\/\d/.test(after)) continue;
    if (/^\s?(?:%|percent\b)/.test(after)) return true;
    // Dynamics 365, Java 17+, Java 8 to 17.
    if (PRODUCT_BEFORE.test(before)) continue;
    if (/^(?:19|20)\d{2}$/.test(number) && YEAR_BEFORE.test(before)) continue;
    if (
      number.includes(",") ||
      /^\s?(?:\+|x\b|[kmb]\b|ms\b)/i.test(after) ||
      /^(?:\s+|-)[A-Za-z]/.test(after) ||
      /\b(?:team|group|pod|staff)\s+of\s+$/i.test(before)
    ) {
      return true;
    }
  }
  return false;
}

const AUDIT_MONTH_INDEX: Record<string, number> = {
  jan: 0,
  january: 0,
  feb: 1,
  february: 1,
  mar: 2,
  march: 2,
  apr: 3,
  april: 3,
  may: 4,
  jun: 5,
  june: 5,
  jul: 6,
  july: 6,
  aug: 7,
  august: 7,
  sep: 8,
  sept: 8,
  september: 8,
  oct: 9,
  october: 9,
  nov: 10,
  november: 10,
  dec: 11,
  december: 11,
};

function parseSortableYearMonth(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (trimmed.toLowerCase() === "present") {
    const now = new Date();
    return now.getFullYear() * 12 + now.getMonth();
  }
  const ym = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(trimmed);
  if (ym) return Number(ym[1]) * 12 + (Number(ym[2]) - 1);
  const named = /^([A-Za-z]+)\.?\s+(\d{4})$/.exec(trimmed);
  if (named) {
    const month = AUDIT_MONTH_INDEX[named[1].toLowerCase()];
    if (month !== undefined) return Number(named[2]) * 12 + month;
  }
  const yearOnly = /^(\d{4})$/.exec(trimmed);
  if (yearOnly) return Number(yearOnly[1]) * 12;
  return null;
}

type IndexedBullet = {
  text: string;
  location: string;
  section: SectionKey;
  entryId: string;
  aprTarget?: AprTarget;
};

function truncateExcerpt(text: string, max = 110): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1).trimEnd()}…` : flat;
}

function collectIndexedBullets(resume: Resume): IndexedBullet[] {
  const out: IndexedBullet[] = [];
  resume.experience.forEach((entry, expIndex) => {
    const label = [entry.role.trim(), entry.company.trim()]
      .filter(Boolean)
      .join(" · ");
    entry.bullets.forEach((raw, bulletIndex) => {
      const text = raw.trim();
      if (!text) return;
      out.push({
        text,
        location: label
          ? `Highlight ${expIndex + 1}.${bulletIndex + 1} (${label})`
          : `Highlight ${expIndex + 1}.${bulletIndex + 1}`,
        section: "experience",
        entryId: entry.id,
        aprTarget: {
          resumeId: resume.id,
          experienceId: entry.id,
          bulletIndex,
          role: entry.role,
          bullet: raw,
        },
      });
    });
  });
  resume.projects.forEach((project, projIndex) => {
    const label = project.name.trim();
    project.bullets.forEach((raw, bulletIndex) => {
      const text = raw.trim();
      if (!text) return;
      out.push({
        text,
        location: label
          ? `Project ${projIndex + 1}.${bulletIndex + 1} (${label})`
          : `Project highlight ${projIndex + 1}.${bulletIndex + 1}`,
        section: "projects",
        entryId: project.id,
        aprTarget: {
          resumeId: resume.id,
          experienceId: project.id,
          bulletIndex,
          role: projectRoleLabel(project),
          bullet: raw,
        },
      });
    });
  });
  resume.customSections.forEach((section, secIndex) => {
    section.entries.forEach((entry, entryIndex) => {
      const label = [section.title.trim(), entry.heading.trim()]
        .filter(Boolean)
        .join(" · ");
      entry.bullets.forEach((raw, bulletIndex) => {
        const text = raw.trim();
        if (!text) return;
        out.push({
          text,
          location: label
            ? `Detail ${secIndex + 1}.${entryIndex + 1}.${bulletIndex + 1} (${label})`
            : `Detail ${secIndex + 1}.${entryIndex + 1}.${bulletIndex + 1}`,
          section: "custom",
          entryId: section.id,
        });
      });
    });
  });
  return out;
}

function toFinding(
  bullet: IndexedBullet,
  reason?: string,
  overLength?: boolean,
): AuditFinding {
  return {
    location: bullet.location,
    excerpt: truncateExcerpt(bullet.text),
    reason,
    section: bullet.section,
    entryId: bullet.entryId,
    aprTarget: bullet.aprTarget,
    overLength,
  };
}

/**
 * Deterministic, local resume quality checks across Completeness, Impact & Verbs,
 * Formatting & Length, and Role Alignment. Never claims a proprietary ATS hiring score.
 */
export function auditResume(resume: Resume): ResumeAudit {
  const items: AuditItem[] = [];
  const indexedBullets = collectIndexedBullets(resume);
  const bullets = indexedBullets.map((b) => b.text);

  // 1. Completeness
  const hasNameAndEmail = Boolean(
    resume.basics.name.trim() &&
    /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(resume.basics.email.trim()),
  );
  items.push({
    id: "contact-essentials",
    category: "Completeness",
    status: hasNameAndEmail ? "pass" : "warn",
    label: "Name and valid email",
    detail: hasNameAndEmail
      ? "Header includes full name and a valid email address."
      : "Add your full name and a valid email address in Personal details.",
    targetTab: "content",
  });

  const hasLocationAndPhone = Boolean(
    resume.basics.phone.trim() && resume.basics.location.trim(),
  );
  const missingContactExtras = [
    !resume.basics.location.trim() ? "city/state" : null,
    !resume.basics.phone.trim() ? "phone number" : null,
  ].filter(Boolean);
  items.push({
    id: "contact-location-phone",
    category: "Completeness",
    status: hasLocationAndPhone ? "pass" : "info",
    label: "Location and phone in header",
    detail: hasLocationAndPhone
      ? "Header includes both city/state and phone number for recruiter searches and ATS forms."
      : `Consider adding your ${missingContactExtras.join(" and ")} in Personal details to help local recruiter searches and ATS autofill.`,
    targetTab: "content",
  });

  const headlineTrimmed = resume.basics.headline.trim();
  const hasHeadline = Boolean(headlineTrimmed);
  const headlineTooLong =
    headlineTrimmed.length > 90 || /[.!?]\s+\S/.test(headlineTrimmed);
  items.push({
    id: "headline",
    category: "Completeness",
    status: !hasHeadline || headlineTooLong ? "warn" : "pass",
    label: "Concise target role headline",
    detail: !hasHeadline
      ? "Add a concise professional headline matching the role you want."
      : headlineTooLong
        ? "Keep your headline to a short title (under 90 characters) so ATS classifiers don't mistake it for a second summary."
        : "Professional headline clearly frames your target role.",
    targetTab: "content",
  });

  const summaryLen = resume.summary.trim().length;
  const summaryGood = summaryLen >= 40 && summaryLen <= 650;
  items.push({
    id: "summary-length",
    category: "Completeness",
    status: summaryGood ? "pass" : "warn",
    label: "Focused profile summary",
    detail:
      summaryLen === 0
        ? "Write a 2–4 line summary connecting your real background to what's next."
        : summaryLen < 40
          ? "Expand your summary slightly (aim for 40–500 characters)."
          : summaryLen > 650
            ? "Trim your summary under ~650 characters so recruiters reach your experience fast."
            : "Summary length is concise and scannable.",
    targetTab: "content",
  });

  if (summaryLen > 0) {
    const matchedFiller = SUMMARY_FILLER_PATTERNS.filter(({ pattern }) =>
      pattern.test(resume.summary),
    ).map(({ label }) => label);
    items.push({
      id: "summary-filler",
      category: "Completeness",
      status: matchedFiller.length === 0 ? "pass" : "warn",
      label: "Substantive summary without filler",
      detail:
        matchedFiller.length === 0
          ? "Summary focuses on concrete experience without objective or buzzword filler."
          : `Remove ${matchedFiller.join(" and ")} from your summary—lead with your scope, domain impact, and core strengths instead.`,
      targetTab: "content",
    });
  }

  const hasWorkOrProjects =
    resume.experience.some(
      (entry) =>
        entry.role.trim() &&
        entry.company.trim() &&
        entry.bullets.some((b) => b.trim()),
    ) ||
    resume.projects.some(
      (proj) => proj.name.trim() && proj.bullets.some((b) => b.trim()),
    );
  items.push({
    id: "experience-or-projects",
    category: "Completeness",
    status: hasWorkOrProjects ? "pass" : "warn",
    label: "Experience or project accomplishments",
    detail: hasWorkOrProjects
      ? "Includes concrete experience or project highlights."
      : "Add at least one experience role or project with accomplishment bullets.",
    targetTab: "content",
  });

  const degreeTypePattern =
    /\b(b\.?s\.?|b\.?a\.?|b\.?f\.?a\.?|b\.?eng\.?|b\.?sc\.?|bachelor(?:'s)?|m\.?s\.?|m\.?a\.?|m\.?b\.?a\.?|m\.?eng\.?|m\.?sc\.?|master(?:'s)?|ph\.?d\.?|doctorate|d\.?phil\.?|j\.?d\.?|m\.?d\.?|associate(?:'s)?|a\.?a\.?|a\.?s\.?|diploma|certificate|ged)\b/i;
  const vagueDegrees = resume.education.filter((edu) => {
    const formatted = formatEducationDegree(edu);
    return formatted && !degreeTypePattern.test(formatted);
  });
  if (resume.education.length > 0) {
    items.push({
      id: "education-degree-type",
      category: "Completeness",
      status: vagueDegrees.length === 0 ? "pass" : "warn",
      label: "Explicit degree credentials",
      detail:
        vagueDegrees.length === 0
          ? "Education entries include explicit degree types for ATS degree filters."
          : `${vagueDegrees.length} education ${vagueDegrees.length === 1 ? "entry omits" : "entries omit"} a degree type (e.g., “B.S. in Computer Science” or “Bachelor of Science”). Many ATS filters match explicitly on degree credentials.`,
      targetTab: "content",
    });
  }

  const totalSkills = resumeTotalSkillCount(resume);
  items.push({
    id: "skills-coverage",
    category: "Completeness",
    status: totalSkills >= 5 ? "pass" : totalSkills >= 3 ? "info" : "warn",
    label: "Relevant skills listed",
    detail:
      totalSkills >= 5
        ? `${totalSkills} skills listed${resume.skillGroups.length ? " with categorized groups" : ""}.`
        : totalSkills >= 3
          ? `${totalSkills} skills listed; grouping 5+ skills by category improves scanability.`
          : "Add at least 3–5 skills you can discuss confidently in interviews.",
    targetTab: "content",
  });

  if (totalSkills >= 5 && indexedBullets.length > 0) {
    const { total, missing, entryIds } = findSkillEvidence(resume);
    const shown = total - missing.length;
    const enoughShown = shown / total >= 0.5;
    const rolesNamingNone = resume.experience.filter(
      (entry) =>
        entry.bullets.filter((b) => b.trim()).length >= 3 &&
        !entryIds.has(entry.id),
    );
    const roleNames = rolesNamingNone
      .map((entry) =>
        [entry.role.trim(), entry.company.trim()].filter(Boolean).join(" · "),
      )
      .filter(Boolean);
    items.push({
      id: "skills-evidence",
      category: "Completeness",
      // Never a warning: a skill can be shown in words this check can't match.
      status: enoughShown ? "pass" : "info",
      label: "Skills backed by experience",
      detail: [
        `${shown} of ${total} listed skills appear in your experience or projects.`,
        roleNames.length ? `None in: ${roleNames.join("; ")}.` : "",
        enoughShown
          ? ""
          : "Name the tools you used in the highlight they belong to, and remove skills you can't back up.",
      ]
        .filter(Boolean)
        .join(" "),
      targetTab: enoughShown ? "content" : "copilot",
      targetView: enoughShown ? undefined : "coach",
      coachTarget: indexedBullets.find(
        (b) => b.entryId === rolesNamingNone[0]?.id,
      )?.aprTarget,
      missingSkills: missing.length ? missing : undefined,
    });
  }

  // 2. Impact & Verbs
  if (indexedBullets.length > 0) {
    const weakBullets = indexedBullets.filter((b) =>
      WEAK_OPENERS.some((pattern) => pattern.test(b.text)),
    );
    const weakCount = weakBullets.length;
    items.push({
      id: "strong-action-verbs",
      category: "Impact & Verbs",
      status: weakCount === 0 ? "pass" : "warn",
      label: "Strong leading action verbs",
      detail:
        weakCount === 0
          ? "No bullets open with passive phrases like “Responsible for” or “Helped with”."
          : `${weakCount} bullet${weakCount === 1 ? "" : "s"} start with passive phrasing (“Responsible for”, “Worked on”, “Helped”). Lead with your direct action or use Coach.`,
      targetTab: weakCount === 0 ? "content" : "copilot",
      targetView: weakCount === 0 ? undefined : "coach",
      findings: weakCount
        ? weakBullets.map((b) => toFinding(b, "passive opener"))
        : undefined,
    });

    const unmeasuredBullets = indexedBullets.filter(
      (b) => !hasMeasuredResult(b.text),
    );
    const measuredCount = indexedBullets.length - unmeasuredBullets.length;
    const enoughMeasured = measuredCount / indexedBullets.length >= 0.4;
    const rolesWithoutNumbers = resume.experience
      .filter((entry) => {
        const written = entry.bullets.filter((b) => b.trim());
        return written.length >= 3 && !written.some(hasMeasuredResult);
      })
      .map((entry) =>
        [entry.role.trim(), entry.company.trim()].filter(Boolean).join(" · "),
      )
      .filter(Boolean);
    items.push({
      id: "supported-outcomes",
      category: "Impact & Verbs",
      status: enoughMeasured ? "pass" : "warn",
      label: "Measured results & scale",
      detail: [
        `${measuredCount} of ${bullets.length} bullets include a measured result or scale.`,
        rolesWithoutNumbers.length
          ? `None in: ${rolesWithoutNumbers.join("; ")}.`
          : "",
        enoughMeasured
          ? ""
          : "Use Coach to surface real numbers—never invent metrics. Goals (“targeting…”) don't count as results.",
      ]
        .filter(Boolean)
        .join(" "),
      targetTab: enoughMeasured ? "content" : "copilot",
      targetView: enoughMeasured ? undefined : "coach",
      findings: enoughMeasured
        ? undefined
        : unmeasuredBullets.map((b) => toFinding(b, "no measured result")),
    });

    const verbCounts = new Map<string, number>();
    for (const b of bullets) {
      const firstWord = b
        .replace(/^[^a-zA-Z]+/, "")
        .split(/\s+/)[0]
        ?.toLowerCase();
      if (firstWord && firstWord.length > 2) {
        verbCounts.set(firstWord, (verbCounts.get(firstWord) ?? 0) + 1);
      }
    }
    const repeated = [...verbCounts.entries()]
      .filter(([, count]) => count >= 3)
      .map(([word, count]) => `“${word}” (${count}×)`);
    items.push({
      id: "verb-variety",
      category: "Impact & Verbs",
      status: repeated.length === 0 ? "pass" : "info",
      label: "Varied bullet starters",
      detail:
        repeated.length === 0
          ? "Opening action verbs are varied across accomplishments."
          : `Repeated opening verbs: ${repeated.join(", ")}. Varying verbs keeps your story engaging.`,
      targetTab: "content",
    });

    const pronounBullets = indexedBullets.filter((b) =>
      FIRST_PERSON.test(b.text),
    );
    const summaryPronouns = FIRST_PERSON.test(resume.summary);
    items.push({
      id: "pronoun-free",
      category: "Impact & Verbs",
      status: pronounBullets.length === 0 && !summaryPronouns ? "pass" : "info",
      label: "Implied first-person voice",
      detail:
        pronounBullets.length === 0 && !summaryPronouns
          ? "Uses standard resume voice without “I”, “my”, or “we”."
          : "Consider removing first-person pronouns (“I”, “my”, “we”) for crisp resume style.",
      targetTab: "content",
      findings: pronounBullets.length
        ? pronounBullets.map((b) => toFinding(b, "first-person pronoun"))
        : undefined,
    });
  }

  const nowMonths = new Date().getFullYear() * 12 + new Date().getMonth();
  const verboseOlderRoles = resume.experience.filter((entry) => {
    const endMonths = parseSortableYearMonth(entry.endDate);
    if (endMonths === null) return false;
    const yearsAgo = (nowMonths - endMonths) / 12;
    const nonEmptyBullets = entry.bullets.filter((b) => b.trim()).length;
    return yearsAgo >= 10 && nonEmptyBullets >= 4;
  });
  if (verboseOlderRoles.length > 0) {
    items.push({
      id: "older-role-balance",
      category: "Formatting & Length",
      status: "info",
      label: "Focus depth on recent roles",
      detail: `${verboseOlderRoles.length} role${verboseOlderRoles.length === 1 ? "" : "s"} from 10+ years ago ${verboseOlderRoles.length === 1 ? "has" : "have"} 4+ bullets (${verboseOlderRoles.map((e) => e.company.trim() || e.role.trim() || "older role").join(", ")}). Trimming older roles to 2–3 high-impact bullets keeps recruiter focus on your recent work.`,
      targetTab: "content",
    });
  }

  const fullResumeText = [
    resume.basics.headline,
    resume.summary,
    ...bullets,
    ...resume.skills,
    ...resume.skillGroups.flatMap((g) => [g.category, ...g.items]),
  ].join("\n");
  const unexpandedAcronyms = Object.entries(DOMAIN_ACRONYM_EXPANSIONS)
    .filter(([acronym, expansion]) => {
      const usedAsWord = new RegExp(`\\b${acronym}\\b`).test(fullResumeText);
      if (!usedAsWord) return false;
      const alreadyExpanded = new RegExp(
        expansion.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
        "i",
      ).test(fullResumeText);
      return !alreadyExpanded;
    })
    .map(([acronym, expansion]) => `${expansion} (${acronym})`);
  if (unexpandedAcronyms.length > 0) {
    items.push({
      id: "acronym-expansion",
      category: "Formatting & Length",
      status: "info",
      label: "Spell out specialized acronyms once",
      detail: `Consider spelling out ${unexpandedAcronyms.slice(0, 4).join(", ")}${unexpandedAcronyms.length > 4 ? ` (+${unexpandedAcronyms.length - 4} more)` : ""} once in your summary or first relevant highlight so both ATS keyword filters and non-technical recruiters match them.`,
      targetTab: "content",
    });
  }

  // 3. Formatting & Length
  const atsBulletMatches = indexedBullets
    .map((b) => ({ bullet: b, issues: findBulletAtsIssues(b.text) }))
    .filter((entry) => entry.issues.length > 0);
  const atsIssueKinds = [
    ...new Set(atsBulletMatches.flatMap((entry) => entry.issues)),
  ];
  items.push({
    id: "ats-friendly-bullets",
    category: "Formatting & Length",
    status:
      bullets.length === 0
        ? "info"
        : atsBulletMatches.length === 0
          ? "pass"
          : "warn",
    label: "ATS-friendly highlight bullets",
    detail:
      bullets.length === 0
        ? "Keep highlights plain single-line text without manual bullet symbols, Markdown, or emojis."
        : atsBulletMatches.length === 0
          ? "All highlights use clean, plain single-line text that ATS parsers can read reliably."
          : `${atsBulletMatches.length} highlight${atsBulletMatches.length === 1 ? " has" : "s have"} ATS-unfriendly formatting (${atsIssueKinds.join(", ")}). Use plain single-line text so ATS parsers extract every keyword cleanly.`,
    targetTab: "content",
    findings: atsBulletMatches.length
      ? atsBulletMatches.map((entry) =>
          toFinding(entry.bullet, entry.issues.join(", ")),
        )
      : undefined,
  });

  const longBullets = indexedBullets.filter(
    (b) => b.text.length > MAX_BULLET_RECOMMENDED_CHARS,
  );
  const tinyBullets = indexedBullets.filter((b) => b.text.length < 25);
  const lengthFindings = [
    ...longBullets.map((b) =>
      toFinding(
        b,
        `${b.text.length} chars (max ${MAX_BULLET_RECOMMENDED_CHARS})`,
        true,
      ),
    ),
    ...tinyBullets.map((b) => toFinding(b, `${b.text.length} chars (min 25)`)),
  ];
  items.push({
    id: "bullet-length",
    category: "Formatting & Length",
    status:
      bullets.length > 0 && longBullets.length === 0 && tinyBullets.length === 0
        ? "pass"
        : bullets.length === 0
          ? "info"
          : "warn",
    label: "1–2 line bullet length",
    detail:
      bullets.length === 0
        ? "Add accomplishment bullets (aim for 50–200 characters each)."
        : longBullets.length > 0
          ? `${longBullets.length} bullet${longBullets.length === 1 ? " exceeds" : "s exceed"} 220 characters; split or tighten to 1–2 lines.`
          : tinyBullets.length > 0
            ? `${tinyBullets.length} bullet${tinyBullets.length === 1 ? " is" : "s are"} under 25 characters; add project context and impact.`
            : "All bullets fall within a readable 1–2 line range.",
    targetTab: "content",
    findings: lengthFindings.length ? lengthFindings : undefined,
  });

  // Date chronology & gaps check
  let invertedDates = 0;
  const ranges: { start: number; end: number }[] = [];
  for (const exp of resume.experience) {
    const s = parseSortableYearMonth(exp.startDate);
    const e = parseSortableYearMonth(exp.endDate);
    if (s !== null && e !== null) {
      if (e < s) invertedDates++;
      else ranges.push({ start: s, end: e });
    }
  }
  ranges.sort((a, b) => a.start - b.start);
  let largestGapMonths = 0;
  let maxEndSoFar = ranges[0]?.end ?? null;
  for (let i = 1; i < ranges.length; i++) {
    if (
      maxEndSoFar !== null &&
      ranges[i].start - maxEndSoFar > largestGapMonths
    ) {
      largestGapMonths = ranges[i].start - maxEndSoFar;
    }
    if (maxEndSoFar === null || ranges[i].end > maxEndSoFar) {
      maxEndSoFar = ranges[i].end;
    }
  }
  items.push({
    id: "date-consistency",
    category: "Formatting & Length",
    status: invertedDates > 0 ? "warn" : largestGapMonths > 6 ? "info" : "pass",
    label: "Timeline consistency",
    detail:
      invertedDates > 0
        ? `${invertedDates} experience entry has an end date earlier than its start date.`
        : largestGapMonths > 6
          ? `Detected a ${largestGapMonths}-month gap between roles—fine if intentional; add context if relevant.`
          : "Experience dates are chronologically consistent.",
    targetTab: "content",
  });

  const pagination = estimatePageCount(resume);
  const sparseSpillover =
    pagination.pages > 1 && pagination.fillRatioLastPage < 0.28;
  items.push({
    id: "page-fit",
    category: "Formatting & Length",
    status: sparseSpillover ? "warn" : "pass",
    label: `${resume.pageSize === "letter" ? "US Letter" : "A4"} page fit`,
    detail: sparseSpillover
      ? `Content spills onto page ${pagination.pages} (~${Math.round(pagination.fillRatioLastPage * 100)}% full). Try Compact density in Design or trim 2–3 bullets.`
      : `Estimated ${pagination.pages} page${pagination.pages === 1 ? "" : "s"} (${resume.density} density) without awkward trailing spillover.`,
    targetTab: "style",
  });

  items.push({
    id: "resume-length",
    category: "Formatting & Length",
    status: pagination.pages > 2 ? "warn" : "pass",
    label: "Two pages or fewer",
    detail:
      pagination.pages > 2
        ? `About ${pagination.pages} pages. Outside academic, medical, or federal applications, most recruiters expect one or two—trim older roles first. In the desktop app, Tailor & Coach can suggest which highlights to cut.`
        : `About ${pagination.pages} page${pagination.pages === 1 ? "" : "s"}, a length recruiters expect.`,
    targetTab: "content",
  });

  const bodyPoints = getPdfMetrics(resume.density, resume.textSize).fontSize;
  items.push({
    id: "text-size",
    category: "Formatting & Length",
    status: bodyPoints >= 10 ? "pass" : "info",
    label: "Readable PDF text size",
    detail:
      bodyPoints >= 10
        ? `PDF body text is ${bodyPoints} pt.`
        : `PDF body text is ${bodyPoints} pt; 10 pt or more is easier to read. Change Text size in Design if the length allows.`,
    targetTab: "style",
  });

  // 4. Role Alignment
  if (resume.jobDescription.trim()) {
    const keywords = jobKeywords(resume).filter((k) => !k.skipped);
    const matched = keywords.filter((k) => k.matched).length;
    const missing = keywords.length - matched;
    items.push({
      id: "jd-keyword-alignment",
      category: "Role Alignment",
      status:
        keywords.length === 0
          ? "info"
          : missing === 0 || matched / keywords.length >= 0.6
            ? "pass"
            : "warn",
      label: "Job description keyword triage",
      detail:
        keywords.length === 0
          ? "Job description added; review your summary and bullets against its core requirements."
          : `${matched} of ${keywords.length} active role terms matched (${missing} untriaged—add skills you truly have or skip irrelevant ones in Tailor).`,
      targetTab: "copilot",
      targetView: "tailor",
    });
  }

  const passed = items.filter((item) => item.status === "pass").length;
  const warnings = items.filter((item) => item.status === "warn").length;
  return {
    passed,
    total: items.length,
    warnings,
    items,
  };
}
