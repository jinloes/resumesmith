import { expect, test } from "@playwright/test";
import { exampleResume } from "../src/model";
import { findViolations } from "./axe";

test("lists skills no role mentions and coaches a role that names none", async ({
  page,
}) => {
  const resume = exampleResume();
  const [current, previous] = resume.experience;
  current.bullets = ["Built a Kafka pipeline."];
  previous.role = "Senior Engineer";
  previous.company = "Northstar Systems";
  previous.bullets = [
    "Built a transaction view.",
    "Designed a blocking API.",
    "Launched a payments dashboard.",
  ];
  resume.skills = ["Kafka", "Java", "Redis", "Python", "Docker"];
  await page.addInitScript(
    (data) => {
      localStorage.setItem("resumesmith.workspace.v1", JSON.stringify(data));
    },
    { version: 1, activeResumeId: resume.id, resumes: [resume] },
  );
  await page.goto("/");
  await page.getByRole("button", { name: /Quality checks/ }).click();

  const check = page
    .getByRole("listitem")
    .filter({ hasText: "Skills backed by experience" });
  await expect(check).toContainText("1 of 5 listed skills");
  await expect(check).toContainText(
    "None in: Senior Engineer · Northstar Systems.",
  );
  const missing = check.getByText("Java, Redis, Python, Docker");
  await expect(missing).toBeHidden();
  await check.getByText("Show 4 skills not mentioned").click();
  await expect(missing).toBeVisible();

  expect(await findViolations(page)).toEqual([]);

  await check.getByRole("button", { name: "Open", exact: true }).click();
  await expect(
    page.getByLabel("Highlight to coach").locator("option:checked"),
  ).toContainText("Built a transaction view.");
});
