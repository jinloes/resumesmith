import { expect, test } from "@playwright/test";
import { readFile } from "node:fs/promises";
import { inflateSync } from "node:zlib";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { exampleResume } from "../src/model";
import { findViolations } from "./axe";

async function extractPdfText(path: string) {
  const loadingTask = getDocument({
    data: new Uint8Array(await readFile(path)),
    useSystemFonts: false,
  });
  const document = await loadingTask.promise;
  const pages: string[] = [];
  const charsBySize = new Map<number, number>();
  for (let pageIndex = 1; pageIndex <= document.numPages; pageIndex++) {
    const content = await (await document.getPage(pageIndex)).getTextContent();
    for (const item of content.items) {
      if (!("str" in item)) continue;
      const size = Number(Math.abs(item.transform[3]).toFixed(2));
      charsBySize.set(size, (charsBySize.get(size) ?? 0) + item.str.length);
    }
    pages.push(
      content.items.map((item) => ("str" in item ? item.str : "")).join(" "),
    );
  }
  const pageCount = document.numPages;
  await loadingTask.destroy();
  const bodyPoints = [...charsBySize].sort((a, b) => b[1] - a[1])[0]?.[0];
  return {
    pageCount,
    bodyPoints,
    text: pages.join(" ").replace(/\s+/g, " ").trim(),
  };
}

/**
 * Lists every glyph whose PDF character map entry holds more than one letter,
 * such as a joined "ffi". pdf.js expands these correctly, so extracted text
 * alone cannot show them, but a weaker parser may keep only the first letter.
 */
async function findJoinedLetters(path: string) {
  const file = await readFile(path);
  const joined = new Set<string>();
  let characterMaps = 0;
  let start = file.indexOf("stream\n");
  while (start !== -1) {
    const end = file.indexOf("endstream", start);
    let content = "";
    try {
      content = inflateSync(file.subarray(start + 7, end)).toString("latin1");
    } catch {
      // Not every stream is compressed; character maps always are.
    }
    if (content.includes("begincmap")) {
      characterMaps++;
      for (const [, hex] of content.matchAll(
        /<([0-9a-f]{4}(?: ?[0-9a-f]{4})+)>/gi,
      )) {
        const letters = Buffer.from(hex.replace(/ /g, ""), "hex")
          .swap16()
          .toString("utf16le");
        if ([...letters].length > 1) joined.add(letters);
      }
    }
    start = file.indexOf("stream\n", end + 9);
  }
  return { characterMaps, joined: [...joined] };
}

test("edits, saves, and reloads a local resume", async ({ page }) => {
  await page.goto("/");
  await page.getByLabel("Full name", { exact: true }).fill("Taylor Example");
  await page
    .getByLabel("Professional headline", { exact: true })
    .fill("Software Engineer");
  await page.getByLabel("Email", { exact: true }).fill("taylor@example.com");
  await page
    .getByLabel("GitHub URL", { exact: true })
    .fill("https://github.com/taylor-example");
  await page.getByLabel("Resume title").fill("Engineering application");
  await expect(page.getByTestId("resume-preview")).toContainText(
    "Taylor Example",
  );
  await expect(page.getByTestId("resume-preview")).toContainText(
    "https://github.com/taylor-example",
  );
  await expect(
    page.getByText("Autosaved in this browser", { exact: true }),
  ).toBeVisible();
  await page.reload();
  await expect(page.getByLabel("Full name", { exact: true })).toHaveValue(
    "Taylor Example",
  );
  await expect(page.getByLabel("Resume title")).toHaveValue(
    "Engineering application",
  );
  await expect(page.getByLabel("GitHub URL", { exact: true })).toHaveValue(
    "https://github.com/taylor-example",
  );
  await page.getByRole("tab", { name: "Tailor & Coach", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Add a highlight in Content first." }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Tailor", exact: true }).click();
  await expect(
    page.getByText("Tailoring needs the desktop app."),
  ).toBeVisible();
  await expect(page.getByRole("button", { name: /^Polish with/ })).toHaveCount(
    0,
  );
});

test("example, design, PDF text, backups, duplicate and delete", async ({
  page,
}, testInfo) => {
  await page.goto("/");
  await page.getByRole("button", { name: "try a fictional example" }).click();
  await expect(page.getByTestId("resume-preview")).toContainText("Alex Morgan");
  const startMonth = page.getByLabel("Start month 1 month", { exact: true });
  const startYear = page.getByLabel("Start month 1 year", { exact: true });
  const endMonth = page.getByLabel("End month 1 month", { exact: true });
  const endYear = page.getByLabel("End month 1 year", { exact: true });
  const currentRole = page.getByLabel("Current role", { exact: true }).first();
  await expect(startMonth).toHaveValue("01");
  await expect(startYear).toHaveValue("2022");
  await expect(currentRole).toBeChecked();
  await expect(endMonth).toBeDisabled();
  await expect(endYear).toBeDisabled();
  await currentRole.uncheck();
  await expect(endMonth).toBeEnabled();
  await expect(endYear).toBeEnabled();
  await startYear.selectOption("2021");
  await startMonth.selectOption("03");
  await endYear.selectOption("2025");
  await endMonth.selectOption("09");
  await expect(page.getByTestId("resume-preview")).toContainText(
    "Mar 2021 – Sep 2025",
  );
  await page.getByRole("tab", { name: "Tailor & Coach", exact: true }).click();
  const coachMenu = page.getByLabel("Highlight to coach");
  await coachMenu.selectOption({ index: 1 });
  await expect(coachMenu).toHaveValue(/::1$/);
  await expect(page.getByText("Coaching needs the desktop app.")).toBeVisible();
  await expect(page.getByRole("button", { name: /^Review with/ })).toHaveCount(
    0,
  );
  await expect(page.getByTestId("resume-preview")).toContainText(
    "Led the end-to-end redesign of a customer onboarding experience",
  );
  await page.getByRole("tab", { name: "Design", exact: true }).click();
  await page
    .getByRole("button", { name: "Modern A crisp", exact: false })
    .click();
  await page.getByRole("button", { name: "indigo accent" }).click();
  await expect(page.getByTestId("resume-preview")).toHaveClass(
    /template-modern/,
  );
  const pdfDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export PDF", exact: true }).click();
  const pdf = await pdfDownload;
  const pdfPath = await pdf.path();
  if (!pdfPath) throw new Error("PDF download has no file.");
  const bytes = new Uint8Array(await readFile(pdfPath));
  expect(new TextDecoder().decode(bytes.slice(0, 5))).toBe("%PDF-");
  const loadingTask = getDocument({ data: bytes, useSystemFonts: false });
  const document = await loadingTask.promise;
  expect(document.numPages).toBeGreaterThan(0);
  const firstPage = await document.getPage(1);
  const content = await firstPage.getTextContent();
  const text = content.items
    .map((item) => ("str" in item ? item.str : ""))
    .join(" ");
  expect(text).toContain("Alex Morgan");
  expect(text).toContain("Senior Product Designer");
  expect(text).toContain("alex@example.com");
  expect(text).toContain("Mar 2021");
  expect(text).toContain("Sep 2025");
  await loadingTask.destroy();

  await page.getByRole("tab", { name: "Content", exact: true }).click();
  await page.screenshot({
    path: testInfo.outputPath("hireloom-studio.png"),
    fullPage: true,
  });
  await page.getByRole("button", { name: "Document actions" }).click();
  const backupDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "Back up workspace" }).click();
  const backup = await backupDownload;
  const path = await backup.path();
  if (!path) throw new Error("Backup has no file.");
  const parsed = JSON.parse(await readFile(path, "utf8")) as {
    version: number;
    resumes: unknown[];
  };
  expect(parsed.version).toBe(2);
  expect(parsed.resumes).toHaveLength(2);
  await page.getByLabel("Import ResumeSmith backup").setInputFiles(path);
  await expect(page.getByRole("status")).toContainText("Imported 2 resumes");
  await page.getByRole("button", { name: "My resumes", exact: false }).click();
  await expect(
    page.getByText("4 local documents", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Duplicate", exact: true })
    .last()
    .click();
  await page.getByRole("button", { name: "Document actions" }).click();
  await page
    .getByRole("button", { name: "Delete resume", exact: true })
    .click();
  await page
    .getByRole("dialog")
    .getByRole("button", { name: "Delete resume", exact: true })
    .click();
  await page.getByRole("button", { name: "My resumes", exact: false }).click();
  await expect(
    page.getByText("4 local documents", { exact: true }),
  ).toBeVisible();
});

test("shows legacy named dates in the month and year dropdowns", async ({
  page,
}) => {
  const resume = exampleResume();
  resume.experience[0].startDate = "January 2011";
  resume.experience[0].endDate = "June 2012";
  await page.addInitScript(
    (data) => {
      localStorage.setItem("resumesmith.workspace.v1", JSON.stringify(data));
    },
    { version: 1, activeResumeId: resume.id, resumes: [resume] },
  );

  await page.goto("/");
  await expect(
    page.getByLabel("Start month 1 month", { exact: true }),
  ).toHaveValue("01");
  await expect(
    page.getByLabel("Start month 1 year", { exact: true }),
  ).toHaveValue("2011");
  await expect(
    page.getByLabel("End month 1 month", { exact: true }),
  ).toHaveValue("06");
  await expect(
    page.getByLabel("End month 1 year", { exact: true }),
  ).toHaveValue("2012");

  await page
    .getByLabel("Start month 1 month", { exact: true })
    .selectOption("02");
  await expect(page.getByTestId("resume-preview")).toContainText(
    "Feb 2011 – Jun 2012",
  );
});

test("exports ATS-friendly headings and reading order without losing content", async ({
  page,
}) => {
  const resume = exampleResume();
  resume.basics = {
    name: "Jordan Rivera",
    headline: "Platform Engineer",
    email: "jordan.rivera@example.com",
    phone: "3035550142",
    location: "Denver, CO",
    website: "jordan.example.com",
    github: "github.com/jordanrivera",
  };
  resume.summary =
    "Builds reliable developer platforms for growing engineering teams.";
  resume.experience = [
    {
      id: "experience-current",
      role: "Senior Platform Engineer",
      company: "Northstar Systems",
      location: "Remote",
      startDate: "2023-02",
      endDate: "Present",
      bullets: [
        "Improved deployment reliability through tested delivery automation.",
        "Partnered with product teams to simplify service ownership.",
      ],
    },
    {
      id: "experience-previous",
      role: "Software Engineer",
      company: "Juniper Works",
      location: "Denver, CO",
      startDate: "2020-05",
      endDate: "2023-01",
      bullets: ["Built observable services with clear operational runbooks."],
    },
  ];
  resume.education = [
    {
      id: "education-primary",
      school: "Colorado State University",
      degreeType: "",
      degree: "B.S. Computer Science",
      location: "",
      graduation: "2020",
    },
  ];
  resume.skills = ["TypeScript", "Rust", "Continuous delivery"];

  await page.addInitScript(
    (data) => {
      localStorage.setItem("resumesmith.workspace.v1", JSON.stringify(data));
    },
    { version: 1, activeResumeId: resume.id, resumes: [resume] },
  );
  await page.goto("/");

  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export PDF", exact: true }).click();
  const path = await (await downloadPromise).path();
  if (!path) throw new Error("Missing ATS compatibility PDF.");

  const { text } = await extractPdfText(path);
  const expectedReadingOrder = [
    "Jordan Rivera",
    "jordan.rivera@example.com",
    "(303) 555-0142",
    "Denver, CO",
    "jordan.example.com",
    "github.com/jordanrivera",
    "Platform Engineer",
    "SUMMARY",
    "Builds reliable developer platforms for growing engineering teams.",
    "EXPERIENCE",
    "Senior Platform Engineer",
    "Northstar Systems",
    "Improved deployment reliability through tested delivery automation.",
    "Partnered with product teams to simplify service ownership.",
    "Software Engineer",
    "Juniper Works",
    "Built observable services with clear operational runbooks.",
    "EDUCATION",
    "Colorado State University",
    "B.S. Computer Science",
    "SKILLS",
    "TypeScript, Rust, Continuous delivery",
  ];

  let previousIndex = -1;
  for (const expected of expectedReadingOrder) {
    const index = text.indexOf(expected, previousIndex + 1);
    expect(
      index,
      `Expected PDF text in reading order: ${expected}`,
    ).toBeGreaterThan(previousIndex);
    previousIndex = index;
  }
});

for (const template of ["modern", "editorial"] as const) {
  test(`stores every letter separately in ${template} PDF text`, async ({
    page,
  }) => {
    const resume = exampleResume();
    resume.template = template;
    resume.basics.name = "Griffin Duffield";
    resume.summary =
      "Staff engineer for fintech workflows, Office365, and Snowflake traffic.";
    resume.experience[0].role = "Staff Workflow Engineer";
    await page.addInitScript(
      (data) => {
        localStorage.setItem("resumesmith.workspace.v1", JSON.stringify(data));
      },
      { version: 1, activeResumeId: resume.id, resumes: [resume] },
    );
    await page.goto("/");

    const downloadPromise = page.waitForEvent("download");
    await page.getByRole("button", { name: "Export PDF", exact: true }).click();
    const path = await (await downloadPromise).path();
    if (!path) throw new Error("Missing joined-letter PDF.");

    const { characterMaps, joined } = await findJoinedLetters(path);
    expect(characterMaps).toBeGreaterThan(0);
    expect(joined).toEqual([]);

    const { text } = await extractPdfText(path);
    for (const expected of [
      resume.basics.name,
      resume.summary,
      resume.experience[0].role,
    ]) {
      expect(text).toContain(expected);
    }
  });
}

test("corrupt saved data is not silently overwritten", async ({ page }) => {
  await page.addInitScript(() =>
    localStorage.setItem("resumesmith.workspace.v1", "{broken"),
  );
  await page.goto("/");
  await expect(page.getByRole("alert")).toContainText(
    "Your saved data has not been changed",
  );
  expect(
    await page.evaluate(() => localStorage.getItem("resumesmith.workspace.v1")),
  ).toBe("{broken");
});

test("rejects malformed imports without changing the current resume", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByLabel("Full name", { exact: true }).fill("Keep My Resume");
  await page.getByLabel("Import ResumeSmith backup").setInputFiles({
    name: "bad.json",
    mimeType: "application/json",
    buffer: Buffer.from('{"version":99}'),
  });
  await expect(page.getByRole("alert")).toContainText(
    "not a supported ResumeSmith workspace",
  );
  await expect(page.getByLabel("Full name", { exact: true })).toHaveValue(
    "Keep My Resume",
  );
});

test("long resumes paginate without losing text or accented names", async ({
  page,
}) => {
  const resume = exampleResume();
  resume.basics.name = "Zoë Núñez";
  resume.experience = Array.from({ length: 8 }, (_, index) => ({
    ...resume.experience[0],
    id: `entry-${index}`,
    role: `Role ${index + 1}`,
    bullets: Array.from(
      { length: 5 },
      (_, bullet) =>
        `Highlight ${index + 1}.${bullet + 1}: ${"Designed accessible, thoughtful tools in collaboration with a multidisciplinary team. ".repeat(3)}`,
    ),
  }));
  resume.skills = ["Final content marker", "Product design", "Accessibility"];
  await page.addInitScript(
    (data) => {
      localStorage.setItem("resumesmith.workspace.v1", JSON.stringify(data));
    },
    { version: 1, activeResumeId: resume.id, resumes: [resume] },
  );
  await page.goto("/");
  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export PDF", exact: true }).click();
  const path = await (await downloadPromise).path();
  if (!path) throw new Error("Missing multi-page PDF.");
  const { pageCount, text } = await extractPdfText(path);
  expect(pageCount).toBeGreaterThan(1);
  expect(text).toContain("Zoë Núñez");
  expect(text).toContain("Highlight 8.5:");
  expect(text).toContain("Final content marker");
});

test("supports projects, categorized skills, US Letter, DOCX export, and local PDF/DOCX resume import", async ({
  page,
}) => {
  await page.goto("/");
  await page.getByRole("button", { name: "try a fictional example" }).click();
  await expect(page.getByTestId("resume-preview")).toContainText("Alex Morgan");

  // Add a Project and a Categorized Skill Group
  const projectsSummary = page
    .locator("summary > span", { hasText: "Projects" })
    .first();
  await projectsSummary.scrollIntoViewIfNeeded();
  await projectsSummary.click();
  await page.getByRole("button", { name: "Add project" }).click();
  await page.getByLabel("Project name 1").fill("ResumeSmith Studio");
  await page
    .getByLabel("Project role or stack 1")
    .fill("Creator · TypeScript, Rust");
  await page
    .getByLabel("Project highlight 1.1", { exact: true })
    .fill("Built local single-column PDF and DOCX resume generation.");

  await page.getByRole("button", { name: "Add skill category" }).click();
  await page.getByLabel("Category heading 1").fill("Systems");
  await page.getByLabel("Category 1 skills").fill("Rust, Tauri, TypeScript");

  // Configure US Letter + Compact density in Design
  await page.getByRole("tab", { name: "Design", exact: true }).click();
  await page.getByRole("button", { name: /US Letter/ }).click();
  await page.getByRole("button", { name: /Compact/ }).click();
  await expect(page.locator(".preview-toolbar")).toContainText("US Letter");
  await expect(page.getByTestId("resume-preview")).toHaveClass(
    /density-compact/,
  );
  await expect(page.getByTestId("resume-preview")).toHaveClass(/page-letter/);
  await page.getByRole("button", { name: /Large.*10 pt in PDF/ }).click();
  await expect(page.getByTestId("resume-preview")).toHaveClass(/text-large/);

  // Export DOCX and PDF, then re-import both locally via Import PDF or DOCX resume
  const docxDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export DOCX", exact: true }).click();
  const docxPath = await (await docxDownload).path();
  if (!docxPath) throw new Error("Missing DOCX download.");

  const pdfDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export PDF", exact: true }).click();
  const pdfPath = await (await pdfDownload).path();
  if (!pdfPath) throw new Error("Missing PDF download.");

  const { text: pdfText, bodyPoints } = await extractPdfText(pdfPath);
  expect(bodyPoints).toBe(10);
  expect(pdfText).toContain("PROJECTS");
  expect(pdfText).toContain("ResumeSmith Studio");
  expect(pdfText).toContain("Systems:");

  // Re-import the DOCX resume locally
  await page.getByLabel("Import PDF or DOCX resume").setInputFiles(docxPath);
  const reviewDialog = page.getByRole("dialog", {
    name: "Review imported resume",
  });
  await expect(reviewDialog).toBeVisible();
  await expect(reviewDialog).toContainText("Alex Morgan");
  await reviewDialog
    .getByRole("button", { name: "Add imported resume" })
    .click();
  await expect(page.getByRole("status")).toContainText("from DOCX");

  // Re-import the PDF resume locally
  await page.getByLabel("Import PDF or DOCX resume").setInputFiles(pdfPath);
  await expect(reviewDialog).toBeVisible();
  await expect(reviewDialog).toContainText("Alex Morgan");
  await reviewDialog
    .getByRole("button", { name: "Add imported resume" })
    .click();
  await expect(page.getByRole("status")).toContainText("from PDF");
});

test("meets WCAG 2.2 AA contrast and ARIA rules across light, dark, menus, and preview-to-editor jump", async ({
  page,
}, testInfo) => {
  await page.goto("/");
  await page.getByRole("button", { name: "try a fictional example" }).click();
  await expect(page.getByTestId("resume-preview")).toContainText("Alex Morgan");

  // Open Quality checks drawer and verify WCAG 2.2 AA in Light mode
  await page.getByRole("button", { name: /Quality checks/ }).click();
  await expect(
    page.getByRole("region", { name: "Resume quality checks" }),
  ).toBeVisible();

  const formatViolations = (
    violations: Awaited<ReturnType<typeof findViolations>>,
  ) =>
    violations.map(
      (v) =>
        `${v.id}: ${v.nodes.map((n) => `${n.target.join(" ")} (${n.failureSummary ?? ""})`).join("; ")}`,
    );

  const lightScan = await findViolations(page);
  expect(formatViolations(lightScan)).toEqual([]);

  // Check the three Tailor & Coach views
  await page.getByRole("tab", { name: "Tailor & Coach", exact: true }).click();
  await page.getByRole("button", { name: "AI settings" }).click();
  await expect(page.getByLabel("Primary AI provider")).toBeVisible();

  await page.getByRole("button", { name: "Tailor", exact: true }).click();
  await page
    .getByLabel("Job description")
    .fill("Senior Designer with Figma, FastAPI, and Kubernetes.");
  await page.getByLabel("Skip kubernetes").click();
  await page.getByLabel("Coach a highlight for fastapi").click();
  await expect(page.getByText("Target keyword:")).toBeVisible();

  // Check PDF proof and Compare preview modes before jumping back to Live sheet
  await page.getByRole("button", { name: "PDF proof" }).click();
  await expect(page.getByTitle("Exact PDF page proof")).toBeVisible();
  await expect(page.getByText(/Verified local PDF output:/)).toBeVisible();

  await page.getByRole("button", { name: "Compare" }).click();
  await expect(page.getByTestId("variant-compare-view")).toBeVisible();

  const copilotScan = await findViolations(page);
  expect(formatViolations(copilotScan)).toEqual([]);

  await page.getByRole("button", { name: "Live sheet" }).click();

  // Click section on live preview to jump back to Content tab and open Education
  await page
    .getByTestId("resume-preview")
    .getByRole("heading", { name: "Education" })
    .click();
  await expect(
    page.getByRole("tab", { name: "Content", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(page.getByLabel("School 1", { exact: true })).toBeVisible();

  // Switch to Dark studio theme + open Document actions menu and verify WCAG 2.2 AA
  await page.getByLabel("Switch to dark studio theme").click();
  await page.getByLabel("Document actions").click();
  await expect(
    page.getByRole("group", { name: "Document actions" }),
  ).toBeVisible();
  await page.screenshot({
    path: testInfo.outputPath("hireloom-studio-dark.png"),
  });

  const darkScan = await findViolations(page);
  expect(formatViolations(darkScan)).toEqual([]);

  await page.keyboard.press("Escape");
  await expect(
    page.getByRole("group", { name: "Document actions" }),
  ).toHaveCount(0);

  // Verify Career Library per-bullet selection & JD match badges in Dark theme
  await page.getByRole("button", { name: /Career library/ }).click();
  await page
    .getByRole("button", { name: /Import from current resume/ })
    .click();
  await page
    .getByLabel("Target job description (optional)")
    .fill("Seeking a Product Designer skilled in Figma and design systems.");
  await page
    .getByRole("button", { name: /Auto-pick JD-matching bullets/ })
    .click();
  await expect(page.getByText(/Matches \d+ JD/).first()).toBeVisible();

  const darkLibraryScan = await findViolations(page);
  expect(formatViolations(darkLibraryScan)).toEqual([]);
});

test("scores pasted job descriptions in Job matches, exports a Markdown report, hands off to Tailor & Coach, and passes WCAG 2.2 AA", async ({
  page,
}, testInfo) => {
  await page.goto("/");
  await page.getByRole("button", { name: "try a fictional example" }).click();
  await expect(page.getByTestId("resume-preview")).toContainText("Alex Morgan");

  await page.getByRole("button", { name: /Job matches/ }).click();
  await expect(page.getByLabel("Job matches workbench")).toBeVisible();

  // Add a low-match sales role (manual drawer opens automatically in browser preview)
  await page.getByLabel("Job title *").fill("Enterprise Account Executive");
  await page.getByLabel("Company", { exact: true }).fill("SalesCo");
  await page.getByLabel("Location", { exact: true }).fill("New York, NY");
  await page
    .getByLabel("Job description *")
    .fill("Drive enterprise SaaS sales using Salesforce and HubSpot.");
  await page.getByRole("button", { name: "Add & score locally" }).click();

  // Reopen Paste JD drawer and add a high-match product design role (including hostile long title/bullets)
  await page.getByRole("button", { name: "Paste JD", exact: true }).click();
  await page
    .getByLabel("Job title *")
    .fill("Senior Product Designer, Design Systems");
  await page.getByLabel("Company", { exact: true }).fill("Morrow Labs");
  await page.getByLabel("Location", { exact: true }).fill("Remote - US");
  await page
    .getByLabel("Job description *")
    .fill(
      "## Responsibilities\n- Lead product design, Figma prototyping, design systems, user research, and WCAG accessibility.\n- Partner with engineering across https://careers.example.com/very-long-unbreakable-job-identifier-0001-0002-0003.",
    );
  await page.getByRole("button", { name: "Add & score locally" }).click();

  // Product design role ranks first in the master list and opens automatically in the detail reader
  const rows = page.locator("article.job-row");
  await expect(rows).toHaveCount(2);
  await expect(rows.first()).toContainText(
    "Senior Product Designer, Design Systems",
  );
  const reader = page.getByLabel(
    /Job details: Senior Product Designer, Design Systems at Morrow Labs/,
  );
  await expect(reader).toBeVisible();
  await expect(reader).toContainText("High match");

  // Save shortlist toggle works
  await reader.getByRole("button", { name: "Save" }).click();
  await expect(page.getByRole("button", { name: "Saved (1)" })).toBeVisible();

  // Capture rendered light-mode workbench and scan WCAG 2.2 AA
  await page.screenshot({
    path: testInfo.outputPath("job-matches-light.png"),
  });
  const formatViolations = (
    violations: Awaited<ReturnType<typeof findViolations>>,
  ) =>
    violations.map(
      (v) =>
        `${v.id}: ${v.nodes.map((n) => `${n.target.join(" ")} (${n.failureSummary ?? ""})`).join("; ")}`,
    );
  const lightJobsScan = await findViolations(page);
  expect(formatViolations(lightJobsScan)).toEqual([]);

  // Switch to dark theme, capture rendered dark workbench, and scan WCAG 2.2 AA
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.getByLabel("Switch to dark studio theme").click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.screenshot({
    path: testInfo.outputPath("job-matches-dark.png"),
  });
  const darkJobsScan = await findViolations(page);
  expect(formatViolations(darkJobsScan)).toEqual([]);

  // Export Markdown match report and verify file contents
  const mdDownload = page.waitForEvent("download");
  await page.getByRole("button", { name: "Export Markdown report" }).click();
  const mdPath = await (await mdDownload).path();
  if (!mdPath) throw new Error("Missing Markdown report download.");
  const reportText = await readFile(mdPath, "utf-8");
  expect(reportText).toContain("# Job Match Report");
  expect(reportText).toContain("Senior Product Designer, Design Systems");
  expect(reportText).toContain("Morrow Labs");

  // Hand off top match straight into Studio Tailor & Coach
  await reader.getByRole("button", { name: "Tailor a copy" }).click();
  await expect(
    page.getByRole("tab", { name: "Tailor & Coach", exact: true }),
  ).toHaveAttribute("aria-selected", "true");
  await expect(page.getByLabel("Job description")).toContainText(
    "Senior Product Designer, Design Systems — Morrow Labs",
  );

  // Pasted and saved jobs survive both a view change and a full reload
  await page.getByRole("button", { name: /Job matches/ }).click();
  await expect(rows).toHaveCount(2);
  await page.reload();
  await page.getByRole("button", { name: /Job matches/ }).click();
  await expect(rows).toHaveCount(2);
  await expect(page.getByRole("button", { name: "Saved (1)" })).toBeVisible();
});
