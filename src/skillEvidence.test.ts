import { describe, expect, it } from "vitest";
import { auditResume } from "./audit";
import { exampleResume, type Resume } from "./model";
import { findSkillEvidence } from "./skillEvidence";

function resumeWith(skills: string[], bullets: string[]): Resume {
  const resume = exampleResume();
  resume.skills = skills;
  resume.skillGroups = [];
  resume.projects = [];
  resume.customSections = [];
  resume.experience = [{ ...resume.experience[0], role: "Engineer", bullets }];
  return resume;
}

const missing = (skill: string, bullet: string) =>
  findSkillEvidence(resumeWith([skill], [bullet])).missing.length === 1;

describe("skill evidence", () => {
  it("recognizes a skill however the highlight words it", () => {
    for (const [skill, bullet] of [
      ["Go", "Built services (Go, Docker)."],
      ["Kubernetes", "Moved workloads to kubernetes."],
      ["Apache Solr", "Redesigned Solr search APIs."],
      ["AWS Lambda", "Moved batch jobs to Lambda."],
      ["AWS (EC2, S3)", "Stored driver files in S3."],
      ["Design systems", "Built a shared design system."],
      ["REST API", "Hardened REST APIs."],
      ["C++", "Wrote a state cache (C++)."],
    ]) {
      expect(missing(skill, bullet), `${skill}: ${bullet}`).toBe(false);
    }
  });

  it("does not count lookalike words as evidence", () => {
    for (const [skill, bullet] of [
      ["Go", "Led the go-to-market launch."],
      ["R", "Partnered with R&D."],
      ["Java", "Rewrote the JavaScript client."],
      ["AWS Glue", "Wrote glue code between services."],
      ["Docker", "Improved deployment speed."],
    ]) {
      expect(missing(skill, bullet), `${skill}: ${bullet}`).toBe(true);
    }
  });

  it("counts projects and custom sections, but not the summary", () => {
    const resume = resumeWith(
      ["Rust", "Python", "Terraform"],
      ["Improved deployment speed."],
    );
    resume.summary = "Engineer who writes Terraform.";
    resume.projects = [
      {
        id: "project",
        name: "Log viewer",
        subtitle: "Rust",
        url: "",
        startDate: "",
        endDate: "",
        bullets: [],
      },
    ];
    resume.customSections = [
      {
        id: "volunteering",
        title: "Volunteering",
        entries: [
          {
            id: "class",
            heading: "Python tutor",
            subheading: "",
            date: "",
            bullets: [],
          },
        ],
      },
    ];
    expect(findSkillEvidence(resume)).toEqual({
      total: 3,
      missing: ["Terraform"],
      entryIds: new Set(["project", "class"]),
    });
  });

  it("counts a skill once when it is both listed and grouped", () => {
    const resume = resumeWith(["python"], ["Improved deployment speed."]);
    resume.skillGroups = [
      { id: "languages", category: "Languages", items: ["Python"] },
    ];
    expect(findSkillEvidence(resume)).toMatchObject({
      total: 1,
      missing: ["Python"],
    });
  });
});

describe("skills backed by experience check", () => {
  const find = (resume: Resume) =>
    auditResume(resume).items.find((item) => item.id === "skills-evidence");
  const skills = ["Java", "Kafka", "Redis", "Python", "Docker"];

  it("lists unmentioned skills and opens Coach on a role that names none", () => {
    const resume = resumeWith(skills, ["Built a Kafka pipeline."]);
    resume.experience.push({
      ...resume.experience[0],
      id: "no-tools",
      role: "Senior Engineer",
      company: "Northstar Systems",
      bullets: ["", "Built a view.", "Built an API.", "Built a dashboard."],
    });
    const item = find(resume);
    expect(item).toMatchObject({
      status: "info",
      targetView: "coach",
      missingSkills: ["Java", "Redis", "Python", "Docker"],
      coachTarget: {
        experienceId: "no-tools",
        bulletIndex: 1,
        bullet: "Built a view.",
      },
    });
    expect(item?.detail).toContain("1 of 5 listed skills");
    expect(item?.detail).toContain(
      "None in: Senior Engineer · Northstar Systems.",
    );
  });

  it("passes once half the skills are shown, and still lists the rest", () => {
    const item = find(
      resumeWith(skills, ["Built a pipeline (Java, Kafka, Redis)."]),
    );
    expect(item?.status).toBe("pass");
    expect(item?.missingSkills).toEqual(["Python", "Docker"]);
  });

  it("stays quiet with few skills or no highlights", () => {
    expect(find(resumeWith(skills.slice(0, 4), ["Built it."]))).toBeUndefined();
    expect(find(resumeWith(skills, [""]))).toBeUndefined();
  });
});
