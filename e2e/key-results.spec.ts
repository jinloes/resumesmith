import { expect, test, type Page } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { exampleResume } from "../src/model";

async function exportPdf(page: Page) {
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export PDF", exact: true }).click();
  const path = await (await downloadPromise).path();
  if (!path) throw new Error("Missing key results PDF.");
  const loadingTask = getDocument({
    data: new Uint8Array(await readFile(path)),
    useSystemFonts: false,
  });
  const document = await loadingTask.promise;
  const { items } = await (await document.getPage(1)).getTextContent();
  const runs = items.flatMap((item) => ("str" in item ? [item] : []));
  await loadingTask.destroy();
  return {
    text: runs
      .map((run) => run.str + (run.hasEOL ? " " : ""))
      .join("")
      .replace(/\s+/g, " "),
    fontOf: (text: string) =>
      runs.find((run) => run.str.includes(text))?.fontName,
  };
}

test("bolds key results on request without changing the exported text", async ({
  page,
}) => {
  const resume = exampleResume();
  resume.experience[0].role = "Senior Engineer";
  resume.experience[0].bullets = [
    "Cut wait times 18%, saving 12,000 hours in 9 months.",
  ];
  await page.addInitScript(
    (data) => {
      if (!localStorage.getItem("resumesmith.workspace.v1"))
        localStorage.setItem("resumesmith.workspace.v1", JSON.stringify(data));
    },
    { version: 1, activeResumeId: resume.id, resumes: [resume] },
  );
  await page.goto("/");
  const emphasized = page.getByTestId("resume-preview").locator("li strong");
  await expect(emphasized).toHaveCount(0);
  const plain = await exportPdf(page);

  await page.getByRole("tab", { name: "Design", exact: true }).click();
  await page
    .getByRole("group", { name: "Key results" })
    .getByRole("button", { name: /^Bold/ })
    .click();
  await expect(emphasized).toHaveText(["18%", "12,000 hours"]);
  const bold = await exportPdf(page);

  expect(bold.text).toBe(plain.text);
  expect(bold.text).toContain(resume.experience[0].bullets[0]);
  expect(plain.fontOf("18%")).toBe(plain.fontOf("Cut wait"));
  expect(bold.fontOf("18%")).toBe(bold.fontOf("Senior Engineer"));
  expect(bold.fontOf("18%")).not.toBe(bold.fontOf("Cut wait"));

  await expect(
    page.getByText("Autosaved in this browser", { exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(emphasized).toHaveCount(2);
});
