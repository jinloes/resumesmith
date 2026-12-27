import {
  extractJobKeywords,
  normalizeKeyword,
  type JobKeyword,
} from "../keywords";
import type { Resume } from "./schemas";

export type { JobKeyword };

export function resumeTotalSkillCount(resume: Resume): number {
  const unique = new Set<string>();
  for (const skill of resume.skills) {
    const trimmed = skill.trim().toLowerCase();
    if (trimmed) unique.add(trimmed);
  }
  for (const group of resume.skillGroups) {
    for (const item of group.items) {
      const trimmed = item.trim().toLowerCase();
      if (trimmed) unique.add(trimmed);
    }
  }
  return unique.size;
}

export function findUngroupedSkills(resume: Resume): string[] {
  const grouped = new Set<string>();
  for (const group of resume.skillGroups) {
    for (const item of group.items) {
      const trimmed = item.trim().toLowerCase();
      if (trimmed) grouped.add(trimmed);
    }
  }
  const seen = new Set<string>();
  const ungrouped: string[] = [];
  for (const raw of resume.skills) {
    const trimmed = raw.trim();
    if (!trimmed) continue;
    const lower = trimmed.toLowerCase();
    if (!grouped.has(lower) && !seen.has(lower)) {
      seen.add(lower);
      ungrouped.push(trimmed);
    }
  }
  return ungrouped;
}

export function resumeReadiness(resume: Resume) {
  return [
    {
      label: "Name and email",
      complete: Boolean(
        resume.basics.name.trim() &&
        /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(resume.basics.email),
      ),
    },
    {
      label: "Professional headline",
      complete: Boolean(resume.basics.headline.trim()),
    },
    { label: "A clear summary", complete: resume.summary.trim().length >= 40 },
    {
      label: "Experience with highlights",
      complete:
        resume.experience.some(
          (entry) =>
            entry.company.trim() &&
            entry.role.trim() &&
            entry.bullets.some((text) => text.trim()),
        ) ||
        resume.projects.some(
          (project) =>
            project.name.trim() && project.bullets.some((text) => text.trim()),
        ),
    },
    {
      label: "At least three skills",
      complete: resumeTotalSkillCount(resume) >= 3,
    },
  ];
}

export function jobKeywords(resume: Resume): JobKeyword[] {
  return extractJobKeywords(resume);
}

export function skipJobKeyword(resume: Resume, term: string): Resume {
  const normalized = normalizeKeyword(term);
  if (
    !normalized ||
    resume.skippedKeywords.includes(normalized) ||
    resume.skippedKeywords.length >= 200
  ) {
    return resume;
  }
  return {
    ...resume,
    skippedKeywords: [...resume.skippedKeywords, normalized],
    updatedAt: new Date().toISOString(),
  };
}

export function restoreJobKeyword(resume: Resume, term: string): Resume {
  const normalized = normalizeKeyword(term);
  return {
    ...resume,
    skippedKeywords: resume.skippedKeywords.filter(
      (item) => item !== normalized,
    ),
    updatedAt: new Date().toISOString(),
  };
}

export function addKeywordToSkills(resume: Resume, term: string): Resume {
  const cleaned = term.trim().slice(0, 100);
  if (!cleaned) return resume;
  const lower = cleaned.toLowerCase();
  const alreadyPresent =
    resume.skills.some((skill) => skill.trim().toLowerCase() === lower) ||
    resume.skillGroups.some((group) =>
      group.items.some((item) => item.trim().toLowerCase() === lower),
    );
  const nextSkipped = resume.skippedKeywords.filter(
    (item) => item !== normalizeKeyword(cleaned),
  );
  if (alreadyPresent || resume.skills.length >= 100) {
    return nextSkipped.length !== resume.skippedKeywords.length
      ? {
          ...resume,
          skippedKeywords: nextSkipped,
          updatedAt: new Date().toISOString(),
        }
      : resume;
  }
  const nonEmptySkills = resume.skills.filter((skill) => skill.trim());
  return {
    ...resume,
    skills: [...nonEmptySkills, cleaned],
    skippedKeywords: nextSkipped,
    updatedAt: new Date().toISOString(),
  };
}

const phoneSeparator = "[\\s./\\-\u2010-\u2015\u2212\u00b7]*";
const northAmericanPhone = new RegExp(
  `^(\\+?1)?${phoneSeparator}\\(?([2-9]\\d{2})\\)?${phoneSeparator}([2-9]\\d{2})${phoneSeparator}(\\d{4})$`,
);

/**
 * Formats a US/Canada number as `(650) 555-0123`, keeping a typed country code
 * as `+1`. Other numbers are returned unchanged because their grouping depends
 * on the country.
 */
export function formatPhoneNumber(value: string): string {
  const match = northAmericanPhone.exec(value.trim());
  if (!match) return value;
  const [, countryCode, area, exchange, line] = match;
  return `${countryCode ? "+1 " : ""}(${area}) ${exchange}-${line}`;
}

/**
 * Validates and normalizes an external HTTP/HTTPS URL for safe linking in PDF,
 * DOCX, and preview surfaces. Rejects unsafe schemes (`javascript:`, `data:`,
 * `file:`, etc.), credentials, control characters, and plain email addresses.
 */
export function normalizeExternalUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 500) return null;
  for (let i = 0; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i);
    if (code <= 0x20 || code === 0x7f) return null;
  }

  const firstSlash = trimmed.indexOf("/");
  const firstColon = trimmed.indexOf(":");
  const hasExplicitScheme =
    firstColon > 0 && (firstSlash === -1 || firstColon < firstSlash);

  if (hasExplicitScheme) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
        return null;
      }
      if (!parsed.hostname || parsed.username || parsed.password) {
        return null;
      }
      return parsed.href;
    } catch {
      return null;
    }
  }

  if (trimmed.includes("@")) return null;
  if (
    !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+(?:[/?#].*)?$/i.test(
      trimmed,
    )
  ) {
    return null;
  }
  try {
    const parsed = new URL(`https://${trimmed}`);
    if (
      !parsed.hostname.includes(".") ||
      !/\.[a-z]{2,}$/i.test(parsed.hostname) ||
      parsed.username ||
      parsed.password
    ) {
      return null;
    }
    return parsed.href;
  } catch {
    return null;
  }
}

export function countPdfPages(bytes: Uint8Array): number {
  const raw = new TextDecoder("latin1").decode(bytes);
  const matches = raw.match(/\/Type\s*\/Page\b(?!s)/g);
  return Math.max(1, matches ? matches.length : 1);
}
