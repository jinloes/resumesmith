/** One resume with three highlights, stubbed coaching replies, and helpers. */
import { beforeEach, vi } from "vitest";
import { fireEvent, screen } from "@testing-library/react";
import { exampleResume, type Resume } from "../model";
import { openTab, platform, press, stage, workspace } from "./appHarness";

export const FIRST = "Built the onboarding flow with the research team.";
export const SECOND = "Maintained the design system for product teams.";
export const MEASURED = "Cut support tickets by 40% with clearer setup steps.";
export const WORDING = "Led the onboarding flow with the research team.";
export const REWRITE = "Built an onboarding flow that cut setup time by half.";
export const QUESTIONS = ["What changed for customers?", "What was your part?"];

export let resume: Resume;

beforeEach(() => {
  const base = exampleResume();
  resume = {
    ...base,
    title: "First resume",
    jobDescription: "",
    experience: [
      {
        ...base.experience[0],
        role: "Designer",
        bullets: [FIRST, MEASURED, SECOND],
      },
    ],
    projects: [],
  };
  workspace.resumes = [resume];
  workspace.activeResumeId = resume.id;
  vi.mocked(platform.analyzeAccomplishment).mockImplementation(
    async (target) => ({
      target,
      action: { status: "clear", feedback: "Your action is specific." },
      project: { status: "clear", feedback: "The project is specific." },
      result: { status: "missing", feedback: "Say what changed." },
      rewrite: WORDING,
      questions: QUESTIONS,
    }),
  );
  vi.mocked(platform.refineAccomplishment).mockImplementation(
    async (target, _questions, answers) => ({
      target,
      answers,
      rewrite: REWRITE,
    }),
  );
});

export const preview = () => screen.getByTestId("resume-preview");
export const menu = () => screen.getByLabelText("Highlight to coach");
export const choose = (bulletIndex: number) =>
  fireEvent.change(menu(), {
    target: { value: `${resume.experience[0].id}::${bulletIndex}` },
  });
export const place = () => (menu() as HTMLSelectElement).value.split("::")[1];
export const typeAnswer = (value: string, question = QUESTIONS[0]) =>
  fireEvent.change(screen.getByLabelText(question), { target: { value } });
export const answerField = () => screen.getByLabelText(QUESTIONS[0]);
export const reviewNow = async () => {
  press(/^Review (again )?with/);
  await stage("This has no result yet");
};
export const rewriteNow = async (answer = "Setup time halved.") => {
  typeAnswer(answer);
  press(/^Rewrite with/);
  await stage("Does this say what you did?");
};
export const wording = () =>
  screen.getByRole("region", { name: "Suggested rewrite" });
export const editHighlight = async (label: string, value: string) => {
  await openTab("Content");
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
  await openTab("Tailor & Coach");
};
export const aiCallCount = () =>
  vi.mocked(platform.analyzeAccomplishment).mock.calls.length +
  vi.mocked(platform.refineAccomplishment).mock.calls.length;
export function hold<T>() {
  let resolve: (value: T) => void = () => undefined;
  let reject: (reason: unknown) => void = () => undefined;
  const promise = new Promise<T>((yes, no) => {
    resolve = yes;
    reject = no;
  });
  return { promise, resolve, reject };
}
export const target = (bullet: string, bulletIndex: number) => ({
  resumeId: resume.id,
  experienceId: resume.experience[0].id,
  bulletIndex,
  role: "Designer",
  bullet,
});
