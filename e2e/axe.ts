import AxeBuilder from "@axe-core/playwright";
import { expect, type Page } from "@playwright/test";

/**
 * WCAG 2.2 AA violations on the page as it is now.
 *
 * Axe normally opens a second page for every scan to combine results from
 * frames. Legacy mode skips that and takes less than half as long, but cannot
 * look inside frames from other sites. The app has none, and the check below
 * fails if a scanned screen ever gains a frame.
 */
export async function findViolations(page: Page) {
  expect(
    page.frames(),
    "Scan this screen without legacy mode: it has a frame",
  ).toHaveLength(1);
  const { violations } = await new AxeBuilder({ page })
    .setLegacyMode()
    .withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"])
    .analyze();
  return violations;
}
