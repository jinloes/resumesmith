import { formatYearMonth, type Resume } from "./model";

function formatRange(startDate: string, endDate: string): string {
  const start = formatYearMonth(startDate).trim();
  const end = formatYearMonth(endDate).trim();
  if (start && end) return `${start} – ${end}`;
  return start || end;
}

export const LINKEDIN_EXPERIENCE_MAX_CHARS = 2_000;
export const LINKEDIN_ABOUT_MAX_CHARS = 2_600;

export type LinkedInBulletsResult = {
  text: string;
  count: number;
  charCount: number;
  overLimit: boolean;
};

export type LinkedInResumeResult = {
  text: string;
  roleCount: number;
  projectCount: number;
  hasAbout: boolean;
  overLimitEntries: string[];
};

/**
 * Normalizes a single highlight into clean plain text suitable for pasting
 * into a LinkedIn Experience or Project description field.
 */
export function normalizeLinkedInBullet(raw: string): string {
  return raw
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^(?:[•▪▸◦‣⁃●○■□◆◇★☆➤➣➔➢✓✔✗✘→⇒\-*–—]\s+|\d+[.)]\s+)/, "")
    .replace(/\*\*([^*]+)\*\*/g, "$1")
    .replace(/__([^_]+)__/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/gi, "$1")
    .trim();
}

/**
 * Formats one role's or project's highlights into LinkedIn-ready plain text
 * (`• ` prefixed lines) and checks LinkedIn's 2,000-character description limit.
 */
export function formatLinkedInBullets(
  bullets: string[],
): LinkedInBulletsResult {
  const cleaned = bullets
    .map((bullet) => normalizeLinkedInBullet(bullet))
    .filter(Boolean);
  const text = cleaned.map((bullet) => `• ${bullet}`).join("\n");
  return {
    text,
    count: cleaned.length,
    charCount: text.length,
    overLimit: text.length > LINKEDIN_EXPERIENCE_MAX_CHARS,
  };
}

/**
 * Formats a resume's About summary, Experience highlights, and Project highlights
 * into plain text ready to copy into a LinkedIn profile (never includes private
 * contact details).
 */
export function formatLinkedInResumeHighlights(
  resume: Resume,
): LinkedInResumeResult {
  const blocks: string[] = [];
  const overLimitEntries: string[] = [];

  const summary = resume.summary.replace(/\s+/g, " ").trim();
  const hasAbout = Boolean(summary);
  if (hasAbout) {
    blocks.push(`ABOUT\n${summary}`);
    if (summary.length > LINKEDIN_ABOUT_MAX_CHARS) {
      overLimitEntries.push(
        `About (${summary.length}/${LINKEDIN_ABOUT_MAX_CHARS} chars)`,
      );
    }
  }

  let roleCount = 0;
  for (const exp of resume.experience) {
    const formatted = formatLinkedInBullets(exp.bullets);
    if (!formatted.count) continue;
    roleCount += 1;
    const title = [exp.role.trim(), exp.company.trim()]
      .filter(Boolean)
      .join(" — ");
    const dates = formatRange(exp.startDate, exp.endDate);
    const heading = [title || `Experience ${roleCount}`, dates && `(${dates})`]
      .filter(Boolean)
      .join(" ");
    blocks.push(`${heading}\n${formatted.text}`);
    if (formatted.overLimit) {
      overLimitEntries.push(
        `${title || `Experience ${roleCount}`} (${formatted.charCount}/${LINKEDIN_EXPERIENCE_MAX_CHARS} chars)`,
      );
    }
  }

  let projectCount = 0;
  for (const proj of resume.projects) {
    const formatted = formatLinkedInBullets(proj.bullets);
    if (!formatted.count) continue;
    projectCount += 1;
    const title = [proj.name.trim(), proj.subtitle.trim()]
      .filter(Boolean)
      .join(" — ");
    const dates = formatRange(proj.startDate, proj.endDate);
    const heading = [title || `Project ${projectCount}`, dates && `(${dates})`]
      .filter(Boolean)
      .join(" ");
    blocks.push(`${heading}\n${formatted.text}`);
    if (formatted.overLimit) {
      overLimitEntries.push(
        `${title || `Project ${projectCount}`} (${formatted.charCount}/${LINKEDIN_EXPERIENCE_MAX_CHARS} chars)`,
      );
    }
  }

  return {
    text: blocks.join("\n\n"),
    roleCount,
    projectCount,
    hasAbout,
    overLimitEntries,
  };
}
