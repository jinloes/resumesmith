import AxeBuilder from "@axe-core/playwright";
import process from "node:process";
import { expect, test, type Locator, type Page } from "@playwright/test";
import {
  aiCalls,
  fictionalResume,
  installNativeStub,
  type NativeStubOptions,
} from "./nativeStub";

const SIZES = {
  wide: { width: 1440, height: 940 },
  small: { width: 1024, height: 720 },
} as const;
const TWO_PROVIDERS = { verifierProvider: "gemini" } as const;
/** Longer than the app's guard against accidental presses. */
const PAST_GUARD = 600;

type Setup = NativeStubOptions & {
  size?: keyof typeof SIZES;
  theme?: "light" | "dark";
  system?: "light" | "dark";
  divider?: number;
};

async function openStudio(page: Page, setup: Setup = {}) {
  const { size = "wide", theme = "light", divider = 40, ...stub } = setup;
  await page.setViewportSize(SIZES[size]);
  await page.emulateMedia({ colorScheme: setup.system ?? theme });
  await page.addInitScript(
    (preferences) =>
      localStorage.setItem(
        "resumesmith.ui-prefs.v1",
        JSON.stringify(preferences),
      ),
    {
      theme,
      editorWidthPct: divider,
      previewZoom: 100,
      sidebarCollapsed: false,
      aiPromoDismissed: false,
    },
  );
  await installNativeStub(page, stub);
  await page.goto("/");
  await expect(page.locator("html")).toHaveAttribute("data-theme", theme);
}

const openAssistant = async (page: Page, setup: Setup = {}) => {
  await openStudio(page, setup);
  await page.getByRole("tab", { name: "Tailor & Coach", exact: true }).click();
  await expect(main(page)).toBeEnabled();
};
const main = (page: Page) => page.locator(".coach-bar-main button");
const heading = (page: Page, name: string | RegExp) =>
  page.getByRole("heading", { level: 3, name });
const openView = (page: Page, name: string) =>
  page
    .getByRole("button", { name: new RegExp(`^${name}( result waiting)?$`) })
    .click();

/** Presses as a person would: not within the guard after a button changes. */
async function press(page: Page, button: Locator) {
  await expect(button).toBeEnabled();
  await page.waitForTimeout(PAST_GUARD);
  await button.click();
}

const layout = (page: Page) =>
  page.evaluate(() => {
    const box = (selector: string) =>
      document.querySelector(selector)!.getBoundingClientRect();
    return {
      paneHeight: box(".assistant-panel").height,
      barHeight: box(".coach-bar").height,
      mainTop: box(".coach-bar-main").top,
    };
  });

function expectSamePlace(
  now: Awaited<ReturnType<typeof layout>>,
  before: Awaited<ReturnType<typeof layout>>,
) {
  for (const key of ["paneHeight", "barHeight", "mainTop"] as const) {
    expect(Math.abs(now[key] - before[key]), key).toBeLessThanOrEqual(1);
  }
}

/** The stage starts at its top with its heading in view and focused. */
async function expectStageInView(page: Page, name: string | RegExp) {
  const title = heading(page, name);
  await expect(title).toBeVisible();
  await expect(title).toBeFocused();
  const visible = await title.evaluate((element) => {
    const body = element.closest(".coach-body")!;
    const box = element.getBoundingClientRect();
    const frame = body.getBoundingClientRect();
    return {
      scrollTop: body.scrollTop,
      inside: box.top >= frame.top && box.bottom <= frame.bottom,
    };
  });
  expect(visible).toEqual({ scrollTop: 0, inside: true });
  await expect(page.locator(".coach-bar")).toBeInViewport({ ratio: 1 });
}

/** Scans a stage at both supported sizes. */
async function expectNoViolations(page: Page, stage: string) {
  for (const size of ["small", "wide"] as const) {
    await page.setViewportSize(SIZES[size]);
    // Let the 160ms arrival finish, so contrast is measured at rest.
    await page.waitForTimeout(250);
    const { violations } = await new AxeBuilder({ page })
      .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
      .analyze();
    expect(
      violations.map(
        ({ id, nodes }) =>
          `${stage}, ${size}: ${id}: ${nodes.map((node) => node.target.join(" ")).join("; ")}`,
      ),
    ).toEqual([]);
  }
}

/** On a Mac, WebKit skips buttons unless Option is held, as Safari does. */
const pressTab = (page: Page) =>
  page.keyboard.press(
    process.platform === "darwin" &&
      page.context().browser()?.browserType().name() === "webkit"
      ? "Alt+Tab"
      : "Tab",
  );

/** The next Tab reaches the first control after the focused heading or menu. */
async function expectNextTab(page: Page, route: string) {
  const next = await page.evaluateHandle(() => {
    const from = document.activeElement!;
    return [
      ...document.querySelectorAll<HTMLElement>(
        ".coach-root :is(button, select, textarea, input, summary, a[href])",
      ),
    ].find(
      (element) =>
        from.compareDocumentPosition(element) &
          Node.DOCUMENT_POSITION_FOLLOWING &&
        !element.closest("[aria-hidden]") &&
        element.checkVisibility({ visibilityProperty: true }) &&
        !element.matches(":disabled, [type=radio]:not(:checked)"),
    );
  });
  await pressTab(page);
  expect(
    await next.evaluate((element) => element === document.activeElement),
    route,
  ).toBe(true);
}

for (const size of ["wide", "small"] as const) {
  for (const providers of ["one", "two"] as const) {
    const settings = providers === "two" ? TWO_PROVIDERS : {};

    test(`coaching stays in place with ${providers} provider(s), ${size}`, async ({
      page,
    }) => {
      test.slow();
      await openAssistant(page, {
        size,
        settings,
        delays: { analyze_accomplishment: 900 },
      });
      const ready = await layout(page);
      await press(page, main(page));
      await expectStageInView(page, "Reading your highlight");
      await expect(main(page)).toHaveCount(0);
      expectSamePlace(await layout(page), ready);

      await expectStageInView(page, "Your result is still a goal");
      expectSamePlace(await layout(page), ready);
      await page
        .getByLabel(/What has changed so far/)
        .fill("Time to alert fell from 40 minutes to 6 minutes.");
      expectSamePlace(await layout(page), ready);
      await press(page, main(page));
      await expectStageInView(page, "Does this say what you did?");
      expectSamePlace(await layout(page), ready);
      await press(page, main(page));
      await expectStageInView(page, "Your resume is updated");
      await expect(page.locator(".notice")).toHaveCount(0);
    });

    test(`a failure stays in place with ${providers} provider(s), ${size}`, async ({
      page,
    }) => {
      await openAssistant(page, {
        size,
        settings,
        errors: {
          analyze_accomplishment: `Bad reply. ${"Detail. ".repeat(80)}`,
        },
      });
      const ready = await layout(page);
      await press(page, main(page));
      await expect(page.locator(".coach-bar [role=alert]")).toBeVisible();
      expectSamePlace(await layout(page), ready);
      await expect(page.locator(".notice")).toHaveCount(0);
      await page.getByRole("button", { name: "Details", exact: true }).click();
      await expect(
        page.getByRole("region", { name: "Details" }),
      ).toBeInViewport({ ratio: 1 });
      expectSamePlace(await layout(page), ready);
    });
  }

  test(`shortening and every tailoring task show their result in place, ${size}`, async ({
    page,
  }) => {
    test.slow();
    const base = fictionalResume();
    const long = `${base.experience[0].bullets[1]} ${"It also covered on-call handover notes. ".repeat(4)}`;
    base.experience[0].bullets[1] = long.trim();
    // Long enough to need cutting.
    base.experience.push(
      ...Array.from({ length: 7 }, (_, job) => ({
        ...base.experience[1],
        id: `older-${job}`,
        role: `Earlier role ${job}`,
        bullets: Array.from(
          { length: 6 },
          (_, index) =>
            `Item ${job}.${index} replaced a manual process, documented the approach and trained the people who rely on it every day.`,
        ),
      })),
    );
    await openStudio(page, { size, resume: base });
    await page
      .getByRole("button", { name: "Shorten (≤220), highlight 1.2" })
      .click();
    await expectStageInView(page, "Shorten to 220 characters or less");
    await press(page, main(page));
    await expectStageInView(page, "Does this say what you did?");
    await expect(page.getByText(/^\d+ of 220 characters$/)).toBeVisible();

    await openView(page, "Tailor");
    const title = heading(page, "What should change?");
    await expect(title).toBeVisible();
    const offset = await title.evaluate(
      (element) =>
        element.getBoundingClientRect().top -
        document.querySelector(".assistant-panel")!.getBoundingClientRect().top,
    );
    expect(offset).toBeLessThanOrEqual(90);
    for (const [task, result] of [
      ["Whole resume", "Does this say what you did?"],
      ["Summary only", "Which summary fits best?"],
      ["One role or project", "Does this say what you did?"],
      ["Length", "What can the shorter copy leave out?"],
    ]) {
      await page.getByRole("radio", { name: new RegExp(task) }).check();
      if (task === "Length") {
        await page.getByLabel("Shorten to").selectOption("1");
      }
      const inputs = await layout(page);
      await press(page, main(page));
      await expectStageInView(page, result);
      expectSamePlace(await layout(page), inputs);
      await page.getByRole("button", { name: "Back", exact: true }).click();
      await expect(title).toBeFocused();
    }
  });
}

test("a result never takes focus from someone typing elsewhere", async ({
  page,
}) => {
  await openStudio(page, {
    size: "small",
    delays: { analyze_accomplishment: 1_500 },
  });
  const footerHeight = () =>
    page
      .locator(".editor-footer")
      .evaluate((element) => element.getBoundingClientRect().height);
  const idleFooter = await footerHeight();
  await page.getByRole("tab", { name: "Tailor & Coach", exact: true }).click();
  await press(page, main(page));
  await page.getByRole("tab", { name: "Content", exact: true }).click();
  await expect(page.getByText(/^Working with GitHub Copilot/)).toBeVisible();
  expect(await footerHeight()).toBe(idleFooter);
  const name = page.getByLabel("Full name", { exact: true });
  await name.fill("Sam S");
  await expect(page.getByText(/ready to review/)).toBeVisible();
  await expect(name).toBeFocused();
  await page.keyboard.type("ample");
  await expect(name).toHaveValue("Sam Sample");
  await page.getByRole("button", { name: "Review", exact: true }).click();
  await expectStageInView(page, "Your result is still a goal");
});

test("a request never changes the footer's height, whatever the provider and pane width", async ({
  page,
}) => {
  test.slow();
  await openAssistant(page, {
    size: "small",
    settings: { primaryProvider: "ollama", verifierEnabled: false },
    delays: { analyze_accomplishment: 60_000 },
  });
  const tab = (name: string) =>
    page.getByRole("tab", { name, exact: true }).click();
  const divider = page.getByRole("separator", { name: /Resize editor/ });
  const heights = async () => {
    const found: number[] = [];
    await tab("Content");
    await divider.focus();
    for (let step = 0; step < 10; step += 1) {
      await page.keyboard.press("ArrowLeft");
    }
    for (let step = 0; step < 10; step += 1) {
      found.push(
        await page
          .locator(".editor-footer")
          .evaluate((element) => element.getBoundingClientRect().height),
      );
      await page.keyboard.press("ArrowRight");
    }
    return found;
  };
  const idle = await heights();
  await tab("Tailor & Coach");
  await press(page, main(page));
  const busy = await heights();
  await expect(
    page.getByRole("button", { name: "Cancel request" }),
  ).toBeVisible();
  expect(busy).toEqual(idle);
});

for (const size of ["wide", "small"] as const) {
  test(`the bar has room for its longest line at every pane width, ${size}`, async ({
    page,
  }) => {
    test.slow();
    await openAssistant(page, {
      size,
      settings: TWO_PROVIDERS,
      resume: { jobDescription: "Build Rust services." },
      delays: { refine_accomplishment: 1_500 },
    });
    /** Pixels by which the text shown is taller than the copies that hold its place. */
    const overflow = () =>
      page.evaluate(() => {
        const heights = (selector: string) =>
          [...document.querySelectorAll(`.coach-bar-message ${selector}`)].map(
            (element) => element.getBoundingClientRect().height,
          );
        return (
          Math.max(...heights("p:not([aria-hidden])")) -
          Math.max(...heights("p[aria-hidden]"))
        );
      });
    const divider = page.getByRole("separator", { name: /Resize editor/ });
    const expectRoom = async (stage: string) => {
      await divider.focus();
      for (let step = 0; step < 10; step += 1) {
        await page.keyboard.press("ArrowLeft");
      }
      for (let step = 0; step < 11; step += 1) {
        const at = await divider.getAttribute("aria-valuenow");
        expect(await overflow(), `${stage}, ${at}%`).toBeLessThanOrEqual(0.5);
        await page.keyboard.press("ArrowRight");
      }
    };

    await press(page, main(page));
    await page.getByLabel(/What has changed so far/).fill("It got faster.");
    await press(page, main(page));
    await expect(heading(page, "Does this say what you did?")).toBeVisible();
    await page.getByText("Ask for a different version").click();
    await page.getByLabel("What should be different?").fill("Shorter.");
    await expectRoom("longest rewrite line");
    await press(page, main(page));
    await page.getByRole("button", { name: "Cancel" }).click();
    await expect(page.getByText(/^Cancelled\. Sends/).last()).toBeVisible();
    await expectRoom("cancelled rewrite");
    await openView(page, "Tailor");
    await page.getByText("Set the tone").click();
    await page.getByLabel("How should the wording read?").fill("Plain words.");
    await expectRoom("whole resume");
  });
}

test("two highlights in a row work by keyboard alone", async ({ page }) => {
  test.slow();
  await openAssistant(page);
  const pressEnterOnMain = async () => {
    await expect(main(page)).toBeEnabled();
    await page.waitForTimeout(PAST_GUARD);
    const isFocused = () =>
      main(page).evaluate((button) => button === document.activeElement);
    for (let tabs = 0; tabs < 20 && !(await isFocused()); tabs += 1) {
      await pressTab(page);
    }
    await expect(main(page)).toBeFocused();
    await page.keyboard.press("Enter");
  };
  await pressEnterOnMain();
  for (let round = 0; round < 2; round += 1) {
    await expect(
      heading(page, "Your result is still a goal").or(
        heading(page, "Your result needs more detail"),
      ),
    ).toBeFocused();
    // The first Tab after a new stage reaches its first control.
    await page.keyboard.press("Tab");
    await expect(page.getByLabel(/What has changed so far/)).toBeFocused();
    await page.keyboard.type("Time to alert fell to 6 minutes.");
    await page.keyboard.press("Enter");
    expect((await aiCalls(page)).length).toBe(round * 2 + 1);
    await pressEnterOnMain();
    await expect(heading(page, "Does this say what you did?")).toBeFocused();
    await pressEnterOnMain();
    await expect(heading(page, "Your resume is updated")).toBeFocused();
    if (round === 0) {
      const before = (await aiCalls(page)).length;
      await pressEnterOnMain();
      await expect(
        heading(page, "Find what would make this stronger"),
      ).toBeFocused();
      expect((await aiCalls(page)).length).toBe(before);
      await pressEnterOnMain();
    }
  }
});

test("every route opens its view with focus on its target, and Tab goes on from there", async ({
  page,
}) => {
  test.slow();
  const resume = fictionalResume({
    jobDescription: "Requires GraphQL, Kubernetes, Terraform and Rust.",
  });
  resume.experience[0].bullets.push(
    `Helped with on-call. ${"It also covered handover notes. ".repeat(7)}`.trim(),
  );
  await openAssistant(page, { resume });
  const tab = (name: string) =>
    page.getByRole("tab", { name, exact: true }).click();
  const button = (name: string | RegExp) =>
    page.getByRole("button", { name }).first();
  const openCheck = (label: RegExp) =>
    page
      .getByRole("listitem")
      .filter({ hasText: label })
      .getByRole("button", { name: "Open", exact: true })
      .click();
  const arrive = async (route: string, target: Locator) => {
    await expect(target, route).toBeFocused();
    await expectNextTab(page, route);
  };
  /** Leaves the other view open, so the route has to change it. */
  const startFrom = async (view: "Coach" | "Tailor", then?: string) => {
    await tab("Tailor & Coach");
    await openView(page, view);
    if (then) await tab(then);
  };
  const ready = heading(page, "Find what would make this stronger");
  const inputs = heading(page, "What should change?");
  await button(/Quality checks/).click();

  await startFrom("Tailor", "Content");
  await button("Coach this highlight, 1.3").click();
  await arrive("Coach in Content", ready);
  await expect(page.getByLabel("Highlight to coach")).toHaveValue(/::2$/);

  await startFrom("Tailor", "Content");
  await button("Shorten (≤220), highlight 1.4").click();
  await arrive("Shorten in Content", heading(page, /^Shorten to 220/));

  await startFrom("Tailor");
  await button(/^Shorten \(≤220\), Highlight 1\.4/).click();
  await arrive("Shorten in Quality checks", heading(page, /^Shorten to 220/));

  await startFrom("Tailor");
  await openCheck(/Measured results/);
  await arrive("Measured results", ready);

  await startFrom("Tailor");
  await openCheck(/Strong leading action verbs/);
  await arrive("Strong verbs", ready);

  await startFrom("Coach");
  await openCheck(/Job description keyword/);
  await arrive("Keyword check", page.getByText("Keyword targeting"));

  await button(/^Coach a highlight for/).click();
  await arrive("Keyword", page.getByLabel("Highlight to coach"));

  await startFrom("Coach", "Content");
  await button(/Tailor & coach with AI/).click();
  await arrive("Summary", inputs);

  await startFrom("Coach");
  await button(/Job matches/).click();
  await button("Paste JD").click();
  await page.getByLabel("Job title *").fill("Platform Engineer");
  await page.getByLabel("Company", { exact: true }).fill("Example Rail");
  await page.getByLabel("Job description *").fill("Build Rust services.");
  await button("Add & score locally").click();
  await button("Tailor this resume").click();
  await arrive("Tailor this resume", inputs);

  await startFrom("Coach");
  await button(/Job matches/).click();
  await button("Tailor a copy").click();
  await arrive("Tailor a copy", inputs);
  expect(await aiCalls(page)).toEqual([]);
});

test("accidental presses send nothing and change nothing", async ({ page }) => {
  test.slow();
  await openAssistant(page, {
    errors: { analyze_accomplishment: "Unexpected reply" },
  });
  // Straight after the button appears, and as a double click.
  await page.evaluate(() => {
    const button = (selector: string, name: string) =>
      [...document.querySelectorAll<HTMLElement>(selector)].find((item) =>
        item.textContent?.startsWith(name),
      )!;
    button(".coach-nav button", "Tailor").click();
    return new Promise<void>((resolve) =>
      requestAnimationFrame(() => {
        button(".coach-bar-main button", "Polish with").click();
        resolve();
      }),
    );
  });
  await expect(heading(page, "What should change?")).toBeVisible();
  expect(await aiCalls(page)).toHaveLength(0);
  await openView(page, "Coach");
  await expect(main(page)).toBeEnabled();
  await page.waitForTimeout(PAST_GUARD);
  await main(page).dblclick();
  await expect(page.locator(".coach-bar [role=alert]")).toBeVisible();
  expect(await aiCalls(page)).toHaveLength(1);

  // Holding Enter on Try again brings the send button back, and stops there.
  await page.getByRole("button", { name: "Try again" }).focus();
  await page.keyboard.down("Enter");
  await expect(
    page.getByRole("button", { name: /^Review with/ }),
  ).toBeFocused();
  for (let repeat = 0; repeat < 8; repeat += 1) {
    await page.waitForTimeout(100);
    await page.keyboard.down("Enter");
  }
  await page.keyboard.up("Enter");
  expect(await aiCalls(page)).toHaveLength(1);
});

test("a press meant for Cancel cannot use a rewrite that just arrived", async ({
  page,
}) => {
  await openAssistant(page, { delays: { refine_accomplishment: 1_000 } });
  await press(page, main(page));
  await page.getByLabel(/What has changed so far/).fill("It got faster.");
  // Pressed from the page as it appears: a slow machine would miss the guard.
  const pressed = page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const observer = new MutationObserver(() => {
          const use = [...document.querySelectorAll("button")].find(
            (button) => button.textContent === "Use this rewrite",
          );
          if (!use) return;
          observer.disconnect();
          use.click();
          resolve();
        });
        observer.observe(document.body, { childList: true, subtree: true });
      }),
  );
  await press(page, main(page));
  const cancel = page.getByRole("button", { name: "Cancel" });
  await expect(cancel).toBeVisible();
  const box = (await cancel.boundingBox())!;
  await pressed;
  // Still deciding: the change is only marked, and nothing was applied.
  await expect(heading(page, "Does this say what you did?")).toBeVisible();
  await expect(page.locator(".sheet-mark del").first()).toBeVisible();
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await page.waitForTimeout(200);
  expect(await aiCalls(page)).toHaveLength(2);
  await expect(heading(page, "Your resume is updated")).toHaveCount(0);
});

for (const size of ["wide", "small"] as const) {
  for (const theme of ["light", "dark"] as const) {
    test(`nothing overflows at any divider position, ${size} ${theme}`, async ({
      page,
    }) => {
      test.slow();
      await openAssistant(page, {
        size,
        theme,
        settings: {
          primaryProvider: "ollama",
          verifierProvider: "gemini",
        },
        errors: { refine_accomplishment: "Unexpected reply" },
      });
      await openView(page, "Tailor");
      await press(page, main(page));
      await expect(heading(page, "Does this say what you did?")).toBeVisible();
      await openView(page, "Coach");
      await press(page, main(page));
      await page.getByLabel(/What has changed so far/).fill("It got faster.");
      await press(page, main(page));
      await expect(page.locator(".coach-bar [role=alert]")).toBeVisible();

      const divider = page.getByRole("separator", { name: /Resize editor/ });
      const measure = () =>
        page.evaluate(() => {
          const lines = (element: Element) =>
            Math.round(
              element.getBoundingClientRect().height /
                parseFloat(getComputedStyle(element).lineHeight),
            );
          const frame = document
            .querySelector(".coach-root")!
            .getBoundingClientRect();
          const buttons = [
            ...document.querySelectorAll(
              ".coach-nav button, .coach-bar button, .coach-arrow",
            ),
          ].map((element) => element.getBoundingClientRect());
          return {
            pane: Math.round(frame.width),
            alertLines: lines(
              document.querySelector(
                ".coach-bar-message p:not([aria-hidden])",
              )!,
            ),
            outside: buttons.filter(
              (box) =>
                box.left < frame.left - 0.5 || box.right > frame.right + 0.5,
            ).length,
            overlapping: buttons.filter((one, index) =>
              buttons.some(
                (other, position) =>
                  position > index &&
                  one.left < other.right - 1 &&
                  other.left < one.right - 1 &&
                  one.top < other.bottom - 1 &&
                  other.top < one.bottom - 1,
              ),
            ).length,
            tooShort: buttons.filter((box) => box.height < 24).length,
            scrolls: [...document.querySelectorAll(".coach-nav button")].filter(
              (element) => element.scrollWidth > element.clientWidth + 1,
            ).length,
            sideways:
              document.querySelector(".coach-body")!.scrollWidth -
              document.querySelector(".coach-body")!.clientWidth,
          };
        });
      for (const position of [28, 40, 58]) {
        await divider.focus();
        for (;;) {
          const now = Number(await divider.getAttribute("aria-valuenow"));
          if (Math.abs(now - position) < 3) break;
          await page.keyboard.press(
            now > position ? "ArrowLeft" : "ArrowRight",
          );
        }
        const result = await measure();
        expect(result, `${position}%`).toMatchObject({
          outside: 0,
          overlapping: 0,
          tooShort: 0,
          scrolls: 0,
          sideways: 0,
        });
        expect(result.alertLines, `${position}%`).toBeLessThanOrEqual(2);
        expect(result.pane).toBeGreaterThanOrEqual(299);
      }
      await expect(
        page.getByRole("button", { name: "Coach result waiting" }),
      ).toBeVisible();
      await expect(
        page.getByRole("button", { name: "Tailor result waiting" }),
      ).toBeVisible();
    });
  }
}

test("a long result keeps its count and action in view, clear of focus", async ({
  page,
}) => {
  await openAssistant(page, { size: "small", settings: TWO_PROVIDERS });
  await openView(page, "Tailor");
  await press(page, main(page));
  await expect(heading(page, "Does this say what you did?")).toBeVisible();
  const toggles = page.getByRole("button", { name: /^Include / });
  const count = await toggles.count();
  for (const index of [0, Math.floor(count / 2), count - 1]) {
    await toggles.nth(index).focus();
    const clear = await toggles.nth(index).evaluate((element) => {
      const box = element.getBoundingClientRect();
      const bar = document.querySelector(".coach-bar")!.getBoundingClientRect();
      return box.bottom <= bar.top + 1;
    });
    expect(clear).toBe(true);
    await expect(main(page)).toBeInViewport({ ratio: 1 });
    await expect(page.getByText(`${count} of ${count} selected`)).toBeVisible();
  }
});

test("wraps long unbroken text in every result", async ({ page }) => {
  test.slow();
  const resume = fictionalResume();
  const token = "x".repeat(140);
  resume.summary = `Keeps ${token} running.`;
  resume.experience[0].bullets = [
    `Kept ${token} running.`,
    `Moved ${token} to a new host.`,
    `Wrote ${token} from scratch.`,
  ];
  resume.experience.push(
    ...Array.from({ length: 6 }, (_, job) => ({
      ...resume.experience[1],
      id: `older-${job}`,
      bullets: Array.from({ length: 6 }, () => `Ran the ${token} job.`),
    })),
  );
  await openAssistant(page, { size: "small", divider: 28, resume });
  const sideways = () =>
    page
      .locator(".coach-body")
      .evaluate((element) => element.scrollWidth - element.clientWidth);
  expect(await sideways()).toBe(0);
  await openView(page, "Tailor");
  for (const task of ["Whole resume", "One role or project", "Length"]) {
    await page.getByRole("radio", { name: new RegExp(task) }).check();
    if (task === "Length") {
      await page.getByLabel("Shorten to").selectOption("1");
    }
    await press(page, main(page));
    await page.getByRole("button", { name: "Back", exact: true }).waitFor();
    expect(await sideways(), task).toBe(0);
    await page.getByRole("button", { name: "Back", exact: true }).click();
  }
});

test("says when the provider is not set up, and offers AI settings", async ({
  page,
}) => {
  await openStudio(page, { copilotAvailable: false });
  await page.getByRole("tab", { name: "Tailor & Coach", exact: true }).click();
  await expect(
    page.getByText("GitHub Copilot isn't set up yet."),
  ).toBeVisible();
  await page.getByRole("button", { name: "Open AI settings" }).click();
  await expect(page.getByLabel("Primary AI provider")).toBeVisible();
});

test("fits a very long highlight and five questions", async ({ page }) => {
  const resume = fictionalResume();
  resume.experience[0].bullets[1] = "Building alerts for the risk team. "
    .repeat(57)
    .trim();
  await openAssistant(page, {
    size: "small",
    resume,
    questions: Array.from(
      { length: 5 },
      (_, index) =>
        `Question ${index + 1}: what changed for the people who use this, and how do you know?`,
    ),
  });
  await expect(
    heading(page, "Find what would make this stronger"),
  ).toBeInViewport();
  await page.getByRole("button", { name: "Show full highlight" }).click();
  await page.getByRole("button", { name: "Show less" }).click();
  await press(page, main(page));
  await expectStageInView(page, /^Your result/);
  const last = page.getByLabel(/^Question 5/);
  await last.fill("One line.\n".repeat(8));
  const grown = await last.evaluate(
    (element) => element.scrollHeight <= element.clientHeight + 1,
  );
  expect(grown).toBe(true);
  await expect(main(page)).toBeInViewport({ ratio: 1 });
});

for (const theme of ["light", "dark"] as const) {
  test(`every stage passes WCAG 2.2 AA in the ${theme} theme under the opposite system theme`, async ({
    page,
  }) => {
    test.setTimeout(240_000);
    await openAssistant(page, {
      theme,
      system: theme === "light" ? "dark" : "light",
      settings: TWO_PROVIDERS,
      delays: { analyze_accomplishment: 12_000 },
      errors: { generate_resume: "Unexpected reply" },
    });
    const scan = (stage: string) => expectNoViolations(page, stage);
    await page.getByRole("button", { name: "What stays private" }).click();
    await scan("ready");
    await page.keyboard.press("Escape");
    await press(page, main(page));
    await expect(heading(page, "Reading your highlight")).toBeVisible();
    await scan("working");
    await expect(heading(page, "Your result is still a goal")).toBeVisible({
      timeout: 30_000,
    });
    await scan("answer");
    const borders = await page.evaluate(() => {
      const token = (name: string) => {
        const probe = document.createElement("i");
        probe.style.color = `var(${name})`;
        document.body.append(probe);
        const value = getComputedStyle(probe).color;
        probe.remove();
        return value;
      };
      const border = (selector: string, side: "left" | "top" | "bottom") =>
        getComputedStyle(document.querySelector(selector)!).getPropertyValue(
          `border-${side}-color`,
        );
      return {
        actual: [
          border(".coach-quote", "left"),
          border(".coach-bar", "top"),
          border(".coach-nav", "bottom"),
          border(".coach-question textarea", "top"),
        ],
        expected: [
          token("--accent-ui"),
          token("--border-subtle"),
          token("--border-subtle"),
          token("--border-control"),
        ],
      };
    });
    expect(borders.actual).toEqual(borders.expected);
    await page.getByLabel(/What has changed so far/).fill("It got faster.");
    await press(page, main(page));
    await expect(heading(page, "Does this say what you did?")).toBeVisible();
    await scan("decide");
    await page.getByText("Ask for a different version").click();
    await scan("different version");
    await press(page, page.getByRole("button", { name: "Keep this rewrite" }));
    await page.getByRole("button", { name: "Change answers" }).click();
    await page.getByLabel(/What has changed so far/).fill("It got cheaper.");
    await page.getByRole("button", { name: "Back to the rewrite" }).click();
    await expect(
      heading(page, "Your answers changed after this rewrite"),
    ).toBeVisible();
    await scan("answers changed");
    await page.getByRole("button", { name: "Change answers" }).click();
    await page.getByLabel(/What has changed so far/).fill("It got faster.");
    await page.getByRole("button", { name: "Back to the rewrite" }).click();
    await press(page, main(page));
    await expect(heading(page, "Your resume is updated")).toBeVisible();
    await scan("done");
    await openView(page, "Tailor");
    await scan("tailor inputs");
    await press(page, main(page));
    await expect(page.locator(".coach-bar [role=alert]")).toBeVisible();
    await scan("tailor failed");
    await page.getByRole("button", { name: "Try again" }).click();
    await page.getByRole("radio", { name: /Summary only/ }).check();
    await press(page, main(page));
    await expect(heading(page, "Which summary fits best?")).toBeVisible();
    await scan("tailor summaries");
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await page.getByRole("radio", { name: /One role or project/ }).check();
    await press(page, main(page));
    await expect(heading(page, "Does this say what you did?")).toBeVisible();
    await scan("tailor role");
    await press(page, main(page));
    await expect(heading(page, "Your resume is updated")).toBeVisible();
    await scan("tailor finished");
  });
}

for (const theme of ["light", "dark"] as const) {
  test(`shortening, out-of-date, failed and list results pass WCAG 2.2 AA in the ${theme} theme`, async ({
    page,
  }) => {
    test.setTimeout(240_000);
    const resume = fictionalResume();
    const long = `${resume.experience[0].bullets[1]} ${"It also covered on-call handover notes. ".repeat(4)}`;
    resume.experience[0].bullets[1] = long.trim();
    await openStudio(page, {
      theme,
      resume,
      errors: { suggest_bullet_cuts: "Unexpected reply" },
      verificationWarning: "The fact check could not run.",
    });
    const scan = (stage: string) => expectNoViolations(page, stage);
    await page
      .getByRole("button", { name: "Shorten (≤220), highlight 1.2" })
      .click();
    await scan("shorten");
    await press(page, main(page));
    await expect(page.getByText(/^\d+ of 220 characters$/)).toBeVisible();
    await scan("shortened, not checked");

    await page.getByRole("button", { name: "Get a full review" }).click();
    await press(page, main(page));
    await expect(heading(page, "Your result is still a goal")).toBeVisible();
    await page.getByRole("tab", { name: "Content", exact: true }).click();
    await page
      .getByLabel("Highlight 1.2", { exact: true })
      .fill("Building a fraud alert service.");
    await page
      .getByRole("tab", { name: "Tailor & Coach", exact: true })
      .click();
    await expect(
      heading(page, "This highlight changed after the review"),
    ).toBeVisible();
    await scan("highlight changed");

    await page.getByRole("button", { name: /My resumes/ }).click();
    await page.getByRole("button", { name: "Duplicate" }).click();
    const openResume = (name: string) =>
      page.getByRole("button", { name, exact: true }).click();
    await openResume("Sam Sample");
    await page
      .getByRole("tab", { name: "Tailor & Coach", exact: true })
      .click();
    await page.getByLabel("Highlight to coach").selectOption({ index: 1 });
    await openResume("Sam Sample (copy)");
    await expect(
      heading(page, "This review is for “Sam Sample”"),
    ).toBeVisible();
    await scan("another resume");

    await openView(page, "Tailor");
    await press(page, main(page));
    await expect(heading(page, "Does this say what you did?")).toBeVisible();
    await scan("whole resume");
    await page.getByRole("button", { name: "Back", exact: true }).click();
    await page.getByRole("radio", { name: /Length/ }).check();
    await scan("length");
    await openView(page, "AI settings");
    await scan("AI settings");
  });
}

test("a coaching failure and a cut list pass WCAG 2.2 AA in both themes", async ({
  page,
}) => {
  test.setTimeout(240_000);
  const resume = fictionalResume();
  resume.experience.push(
    ...Array.from({ length: 8 }, (_, job) => ({
      ...resume.experience[1],
      id: `older-${job}`,
      bullets: Array.from(
        { length: 6 },
        () =>
          "Replaced a manual process, documented the approach and trained the people who rely on it every day.",
      ),
    })),
  );
  await openAssistant(page, {
    resume,
    errors: { analyze_accomplishment: "Unexpected reply" },
  });
  const scanBoth = async (stage: string) => {
    await expectNoViolations(page, `${stage}, light`);
    await page.getByLabel("Switch to dark studio theme").click();
    await expectNoViolations(page, `${stage}, dark`);
    await page.getByLabel("Switch to light studio theme").click();
  };
  await press(page, main(page));
  await expect(page.locator(".coach-bar [role=alert]")).toBeVisible();
  await scanBoth("coach failed");
  await openView(page, "Tailor");
  await page.getByRole("radio", { name: /Length/ }).check();
  await page.getByLabel("Shorten to").selectOption("1");
  await press(page, main(page));
  await expect(
    heading(page, "What can the shorter copy leave out?"),
  ).toBeVisible();
  await scanBoth("cut list");
  await page.getByRole("tab", { name: "Content", exact: true }).click();
  await page.getByLabel("Full name").fill("Sam Example");
  await page.getByRole("tab", { name: "Tailor & Coach", exact: true }).click();
  await expect(page.getByText(/^Your resume changed/).first()).toBeVisible();
  await scanBoth("cut list, out of date");
});

test("marks the change on the live sheet, and only there", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await openAssistant(page);
  const sheet = page.getByTestId("resume-preview");
  await expect(sheet.locator(".sheet-mark")).toHaveText(/^Building a fraud/);
  await press(page, main(page));
  await page.getByLabel(/What has changed so far/).fill("It got faster.");
  await press(page, main(page));
  await expect(sheet.locator(".sheet-mark del").first()).toBeVisible();
  await expect(sheet.locator(".sheet-mark ins").first()).toBeVisible();
  expect(
    await sheet
      .locator(".sheet-mark ins")
      .first()
      .evaluate((element) => getComputedStyle(element).animationName),
  ).toBe("none");
  await page.getByRole("button", { name: "Compare" }).click();
  await expect(page.locator(".sheet-mark")).toHaveCount(0);
  await page.getByRole("button", { name: "Live sheet" }).click();
  await openView(page, "Tailor");
  await expect(sheet.locator(".sheet-mark")).toHaveCount(0);
  await expect(sheet).toContainText("Building a fraud alert service");
});

for (const theme of ["light", "dark"] as const) {
  test(`fact-check labels use the control border in ${theme}`, async ({
    page,
  }) => {
    await openAssistant(page, { theme });
    await openView(page, "Tailor");
    await press(page, main(page));
    const label = page.locator(".coach-body .grounding-pill").first();
    await expect(label).toBeVisible();
    const colors = await label.evaluate((element) => {
      const probe = document.createElement("i");
      probe.style.color = "var(--border-control)";
      element.append(probe);
      const control = getComputedStyle(probe).color;
      probe.remove();
      return [getComputedStyle(element).borderTopColor, control];
    });
    expect(colors[0]).toBe(colors[1]);
  });
}

test("every border follows the theme, no text is under 12px, and labels sit close", async ({
  page,
}) => {
  test.slow();
  await openAssistant(page, {
    theme: "dark",
    verificationWarning: "The fact check could not run.",
    resume: {
      jobDescription: "Requires GraphQL, Kubernetes, Terraform and Rust.",
    },
  });
  // Polled below, because buttons fade between colors after a press.
  const problems = () =>
    page.evaluate(() => {
      const tokens = [
        "--border-subtle",
        "--border-control",
        "--accent-ui",
        "--status-ok-border",
        "--status-warn-border",
        "--status-err-border",
      ].map((name) => {
        const probe = document.createElement("i");
        probe.style.color = `var(${name})`;
        document.body.append(probe);
        const value = getComputedStyle(probe).color;
        probe.remove();
        return value;
      });
      const found = new Set<string>();
      for (const element of document.querySelectorAll(
        ".coach-body *, .coach-bar *",
      )) {
        const style = getComputedStyle(element);
        if (!element.getClientRects().length) continue;
        const name = `${element.tagName.toLowerCase()}.${element.getAttribute("class") ?? ""}`;
        for (const side of ["top", "right", "bottom", "left"]) {
          const color = style.getPropertyValue(`border-${side}-color`);
          if (
            parseFloat(style.getPropertyValue(`border-${side}-width`)) > 0 &&
            !tokens.includes(color) &&
            color !== "rgba(0, 0, 0, 0)" &&
            !element.matches("input, .button")
          ) {
            found.add(`${name} border ${color}`);
          }
        }
        const hasText = [...element.childNodes].some(
          (node) => node.nodeType === 3 && node.textContent?.trim(),
        );
        if (hasText && parseFloat(style.fontSize) < 12) {
          found.add(`${name} ${style.fontSize}`);
        }
      }
      return [...found];
    });
  await press(page, main(page));
  await expect(heading(page, "Your result is still a goal")).toBeVisible();
  for (const summary of await page.locator(".coach-more > summary").all()) {
    await summary.click();
  }
  await expect.poll(problems).toEqual([]);
  await openView(page, "Tailor");
  await page.getByText("Set the tone").click();
  await page.getByLabel("Skip terraform").click();
  await expect.poll(problems).toEqual([]);
  const labelGaps = await page
    .locator(".coach-body .field > label")
    .evaluateAll((labels) =>
      labels.map((label) =>
        Math.round(
          label.nextElementSibling!.getBoundingClientRect().top -
            label.getBoundingClientRect().bottom,
        ),
      ),
    );
  expect(labelGaps.length).toBeGreaterThan(0);
  expect(labelGaps).toEqual(labelGaps.map(() => 6));
  await press(page, main(page));
  await expect(heading(page, "Does this say what you did?")).toBeVisible();
  await page
    .getByRole("button", { name: "Include summary suggestion" })
    .click();
  await expect.poll(problems).toEqual([]);
});

test("typing in a long answer does not scroll the stage back", async ({
  page,
}) => {
  await openAssistant(page, { size: "small" });
  await press(page, main(page));
  const answer = page.locator(".coach-question textarea").last();
  const lines = Array.from({ length: 14 }, (_, line) => `Fictional ${line}.`);
  await answer.fill(lines.join("\n"));
  await answer.press("End");
  const body = page.locator(".coach-body");
  const top = () => body.evaluate((element) => Math.round(element.scrollTop));
  await body.evaluate((element) => element.scrollTo(0, element.scrollHeight));
  const before = await top();
  expect(before).toBeGreaterThan(0);
  for (const key of "abcdef") {
    await answer.press(key);
    await page.evaluate(() => new Promise(requestAnimationFrame));
    expect(await top()).toBe(before);
  }
});
