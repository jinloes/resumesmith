import type { Density, Resume, TextSize } from "./schemas";
import { formatEducationDegree } from "./schemas";

const PAGE_POINTS = {
  a4: { width: 595.28, height: 841.89 },
  letter: { width: 612, height: 792 },
} as const;

const DENSITY_METRICS = {
  compact: {
    padding: 30,
    paddingBottom: 34,
    fontSize: 8,
    lineHeight: 1.33,
    nameSize: 19.5,
    headlineSize: 9.5,
    smallSize: 7,
    sectionTop: 9,
    sectionBottom: 3.5,
    entryBottom: 4,
  },
  standard: {
    padding: 40,
    paddingBottom: 44,
    fontSize: 8.5,
    lineHeight: 1.42,
    nameSize: 22,
    headlineSize: 10.5,
    smallSize: 7.5,
    sectionTop: 13,
    sectionBottom: 5,
    entryBottom: 6,
  },
  spacious: {
    padding: 46,
    paddingBottom: 50,
    fontSize: 9,
    lineHeight: 1.5,
    nameSize: 23,
    headlineSize: 11,
    smallSize: 8,
    sectionTop: 16,
    sectionBottom: 6,
    entryBottom: 8,
  },
} as const;

const TEXT_SIZE_STEP: Record<TextSize, number> = {
  small: 0,
  medium: 1,
  large: 2,
};

/** Type and spacing in points, shared by the PDF renderer and the page estimate. */
export function getPdfMetrics(density: Density, textSize: TextSize) {
  const base = DENSITY_METRICS[density];
  const step = TEXT_SIZE_STEP[textSize];
  return {
    ...base,
    fontSize: base.fontSize + step,
    nameSize: base.nameSize + step,
    headlineSize: base.headlineSize + step,
    smallSize: base.smallSize + step,
  };
}

/** Approximate Noto Sans advance width, as a fraction of the font size. */
function charWidth(char: string): number {
  if (char === " ") return 0.26;
  if (/[iljI.,:;'’|!()[\]]/.test(char)) return 0.28;
  if (/[ftr/-]/.test(char)) return 0.37;
  if (/[mwMW%—]/.test(char)) return 0.87;
  if (/[A-Z&+~]/.test(char)) return 0.64;
  return 0.565;
}

function countLines(text: string, widthInEms: number): number {
  let lines = 1;
  let used = 0;
  for (const word of text.trim().split(/\s+/)) {
    let width = 0;
    for (const char of word) width += charWidth(char);
    const needed = used === 0 ? width : used + 0.26 + width;
    if (needed > widthInEms && used > 0) {
      lines += 1;
      used = width;
    } else {
      used = needed;
    }
  }
  return lines;
}

type Entry = {
  subheading: boolean;
  bullets: string[];
  keepTogether: boolean;
};

/**
 * Estimates PDF pagination without rendering, by laying the same blocks out with
 * the same metrics and keep-together rules as `ResumeDocument`.
 */
export function estimatePageCount(resume: Resume): {
  pages: number;
  fillRatioLastPage: number;
} {
  const metrics = getPdfMetrics(resume.density, resume.textSize);
  const page = PAGE_POINTS[resume.pageSize];
  const pageHeight = page.height - metrics.padding - metrics.paddingBottom;
  const contentWidth = page.width - metrics.padding * 2;
  const line = metrics.fontSize * metrics.lineHeight;
  const textEms = contentWidth / metrics.fontSize;
  const bulletEms = (contentWidth - 9) / metrics.fontSize;

  let pages = 1;
  let y = 0;
  const place = (height: number) => {
    if (y > 0 && y + height > pageHeight) {
      pages += 1;
      y = 0;
    }
    y += height;
  };
  const placeText = (text: string, widthInEms: number) => {
    const count = countLines(text, widthInEms);
    for (let index = 0; index < count; index += 1) place(line);
  };
  const placeHeading = () =>
    place(metrics.sectionTop + line + 3.25 + metrics.sectionBottom);
  const bulletHeight = (text: string) => countLines(text, bulletEms) * line + 1;
  const placeEntry = ({ subheading, bullets, keepTogether }: Entry) => {
    const visible = bullets.filter((text) => text.trim());
    const leadCount = !keepTogether
      ? 0
      : visible.length <= 5
        ? visible.length
        : 2;
    place(
      line +
        (subheading ? line + 2 : 0) +
        visible
          .slice(0, leadCount)
          .reduce((sum, text) => sum + bulletHeight(text), 0),
    );
    for (const text of visible.slice(leadCount)) place(bulletHeight(text));
    y += metrics.entryBottom;
  };

  place(
    metrics.nameSize * 1.2 +
      3 +
      metrics.smallSize * metrics.lineHeight +
      (resume.basics.headline.trim()
        ? 4 + metrics.headlineSize * metrics.lineHeight
        : 0) +
      13.2,
  );

  for (const key of resume.sectionOrder) {
    switch (key) {
      case "summary":
        if (!resume.summary.trim()) break;
        placeHeading();
        placeText(resume.summary, textEms);
        break;
      case "experience":
        if (!resume.experience.length) break;
        placeHeading();
        for (const entry of resume.experience) {
          placeEntry({
            subheading: true,
            bullets: entry.bullets,
            keepTogether: true,
          });
        }
        break;
      case "projects":
        if (!resume.projects.length) break;
        placeHeading();
        for (const project of resume.projects) {
          placeEntry({
            subheading: Boolean(project.subtitle.trim() || project.url.trim()),
            bullets: project.bullets,
            keepTogether: true,
          });
        }
        break;
      case "education":
        if (!resume.education.length) break;
        placeHeading();
        for (const entry of resume.education) {
          place(
            formatEducationDegree(entry) || entry.location.trim()
              ? line * 2
              : line,
          );
          y += metrics.entryBottom;
        }
        break;
      case "certifications":
        if (!resume.certifications.length) break;
        placeHeading();
        for (const cert of resume.certifications) {
          place(cert.issuer.trim() || cert.url.trim() ? line * 2 + 2 : line);
          y += metrics.entryBottom - 2;
        }
        break;
      case "skills": {
        const groups = resume.skillGroups.filter(
          (group) =>
            group.category.trim() || group.items.some((item) => item.trim()),
        );
        const flat = resume.skills.filter((skill) => skill.trim());
        if (!groups.length && !flat.length) break;
        placeHeading();
        if (groups.length) {
          for (const group of groups) {
            placeText(`${group.category}: ${group.items.join(", ")}`, textEms);
            y += 2;
          }
        } else {
          placeText(flat.join(", "), textEms);
        }
        break;
      }
      case "custom":
        for (const section of resume.customSections) {
          if (!section.title.trim() && !section.entries.length) continue;
          placeHeading();
          for (const entry of section.entries) {
            placeEntry({
              subheading: Boolean(entry.subheading.trim()),
              bullets: entry.bullets,
              keepTogether: false,
            });
          }
        }
        break;
    }
  }

  return {
    pages,
    fillRatioLastPage: Number(Math.min(1, y / pageHeight).toFixed(2)),
  };
}
