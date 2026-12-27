import { containsStrictResumeSkill, normalizeKeyword } from "./keywords";
import type { Resume } from "./model";

export type SkillEvidence = {
  total: number;
  /** Listed skills that no role, project, or custom section mentions. */
  missing: string[];
  /** Entries that mention at least one listed skill. */
  entryIds: Set<string>;
};

const VENDOR_PREFIX = /^(?:Apache|AWS|Amazon)\s+(?=\S)/;

function listedSkills(resume: Resume): string[] {
  const unique = new Map<string, string>();
  for (const raw of [
    ...resume.skillGroups.flatMap((group) => group.items),
    ...resume.skills,
  ]) {
    const key = normalizeKeyword(raw);
    if (key && !unique.has(key)) unique.set(key, raw.trim());
  }
  return [...unique.values()];
}

/** "AWS (EC2, S3)" is also shown by "AWS", "EC2", or "S3". */
function wordings(skill: string): string[] {
  const [, outside, inside] = /^([^()]+)\(([^()]+)\)$/.exec(skill) ?? [];
  const names = outside
    ? [skill, outside.trim(), ...inside.split(/[,/]/).map((s) => s.trim())]
    : [skill];
  return names.flatMap((name) => {
    if (!/[a-z]{3}$/i.test(name)) return [name];
    return [name, /[^s]s$/.test(name) ? name.slice(0, -1) : `${name}s`];
  });
}

/** "Apache Solr" is shown by "Solr", but "AWS Glue" is not shown by "glue". */
function mentionsWithoutVendor(text: string, skill: string): boolean {
  const name = skill.replace(VENDOR_PREFIX, "");
  if (name === skill) return false;
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|[^A-Za-z0-9])${escaped}($|[^A-Za-z0-9])`).test(text);
}

function mentions(text: string, skill: string): boolean {
  return (
    wordings(skill).some((name) => containsStrictResumeSkill(text, name)) ||
    mentionsWithoutVendor(text, skill)
  );
}

/**
 * Finds which listed skills the resume shows in use. The summary does not
 * count, because it claims a skill without saying where it was used.
 */
export function findSkillEvidence(resume: Resume): SkillEvidence {
  const entries = [
    ...resume.experience.map((entry) => ({
      id: entry.id,
      text: [entry.role, ...entry.bullets].join("\n"),
    })),
    ...resume.projects.map((project) => ({
      id: project.id,
      text: [project.name, project.subtitle, ...project.bullets].join("\n"),
    })),
    ...resume.customSections.flatMap((section) =>
      section.entries.map((entry) => ({
        id: entry.id,
        text: [entry.heading, entry.subheading, ...entry.bullets].join("\n"),
      })),
    ),
  ];
  const skills = listedSkills(resume);
  const entryIds = new Set<string>();
  const missing = skills.filter((skill) => {
    const showing = entries.filter((entry) => mentions(entry.text, skill));
    for (const entry of showing) entryIds.add(entry.id);
    return showing.length === 0;
  });
  return { total: skills.length, missing, entryIds };
}
