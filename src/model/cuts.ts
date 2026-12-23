import { z } from "zod";
import { truncateToBytes } from "../jobMatcher";
import { estimatePageCount } from "./pdfLayout";
import type { Resume } from "./schemas";

export const MAX_CUT_SUGGESTIONS = 60;
export const MAX_CUT_REASON_CHARS = 200;
const MAX_TITLE_BYTES = 120;
const TRIMMED_SUFFIX = " (trimmed)";

export type PageTarget = 1 | 2;

const cutSuggestionSchema = z.strictObject({
  section: z.enum(["experience", "projects"]),
  entryId: z.string().min(1),
  bulletIndex: z.number().int().nonnegative(),
  reason: z
    .string()
    .refine((text) => text.trim().length > 0)
    // Count characters the way the native check does, not UTF-16 units.
    .refine((text) => [...text].length <= MAX_CUT_REASON_CHARS),
});

const cutProposalSchema = z.strictObject({
  cuts: z.array(cutSuggestionSchema).min(1).max(MAX_CUT_SUGGESTIONS),
});

export type CutSuggestion = z.infer<typeof cutSuggestionSchema>;
export type CutProposal = z.infer<typeof cutProposalSchema>;
export type CutPosition = Omit<CutSuggestion, "reason">;

/** Entry IDs are unique only within their own section. */
function entryKey(section: CutPosition["section"], entryId: string): string {
  return `${section}:${entryId}`;
}

export function cutKey(cut: CutPosition): string {
  return `${entryKey(cut.section, cut.entryId)}:${cut.bulletIndex}`;
}

/** The job or project a suggestion points to, with the highlight's own text. */
export function describeCut(
  resume: Resume,
  cut: CutPosition,
): { label: string; text: string } | null {
  if (cut.section === "experience") {
    const entry = resume.experience.find((item) => item.id === cut.entryId);
    const text = entry?.bullets[cut.bulletIndex];
    if (!entry || !text?.trim()) return null;
    return {
      label: `${entry.role || "Untitled role"}${entry.company ? ` · ${entry.company}` : ""}`,
      text,
    };
  }
  const project = resume.projects.find((item) => item.id === cut.entryId);
  const text = project?.bullets[cut.bulletIndex];
  if (!project || !text?.trim()) return null;
  return { label: `Project: ${project.name || "Untitled project"}`, text };
}

export function validateCutProposal(
  value: unknown,
  resume: Resume,
): CutProposal {
  const parsed = cutProposalSchema.safeParse(value);
  if (!parsed.success) {
    throw new Error(
      "AI returned cut suggestions in an unexpected format. Nothing has been changed; try again.",
    );
  }
  const { cuts } = parsed.data;
  if (
    new Set(cuts.map(cutKey)).size !== cuts.length ||
    cuts.some((cut) => !describeCut(resume, cut))
  ) {
    throw new Error(
      "AI suggested cutting a highlight twice, or one that is not on this resume. Nothing has been changed; try again.",
    );
  }
  return parsed.data;
}

export function resumeWithoutCuts(
  resume: Resume,
  cuts: readonly CutPosition[],
): Resume {
  const removed = new Set(cuts.map(cutKey));
  const keep =
    (section: CutPosition["section"], entryId: string) =>
    (_: string, bulletIndex: number) =>
      !removed.has(cutKey({ section, entryId, bulletIndex }));
  return {
    ...resume,
    experience: resume.experience.map((entry) => ({
      ...entry,
      bullets: entry.bullets.filter(keep("experience", entry.id)),
    })),
    projects: resume.projects.map((project) => ({
      ...project,
      bullets: project.bullets.filter(keep("projects", project.id)),
    })),
  };
}

/**
 * Ticks suggestions in the AI's order until the estimate fits, never taking an
 * entry's last highlight. Checks after each one, because keep-together rules mean
 * removing a highlight can occasionally add a page.
 */
export function selectCutsForPages(
  resume: Resume,
  cuts: readonly CutPosition[],
  target: PageTarget,
): boolean[] {
  const remaining = new Map<string, number>();
  for (const section of ["experience", "projects"] as const) {
    for (const entry of resume[section]) {
      remaining.set(
        entryKey(section, entry.id),
        entry.bullets.filter((text) => text.trim()).length,
      );
    }
  }
  const selection = cuts.map(() => false);
  const selected: CutPosition[] = [];
  let pages = estimatePageCount(resume).pages;
  for (const [index, cut] of cuts.entries()) {
    if (pages <= target) break;
    const key = entryKey(cut.section, cut.entryId);
    const left = remaining.get(key) ?? 0;
    if (left <= 1) continue;
    remaining.set(key, left - 1);
    selection[index] = true;
    selected.push(cut);
    pages = estimatePageCount(resumeWithoutCuts(resume, selected)).pages;
  }
  return selection;
}

export function trimmedResumeTitle(title: string): string {
  return `${truncateToBytes(title, MAX_TITLE_BYTES - TRIMMED_SUFFIX.length)}${TRIMMED_SUFFIX}`;
}
