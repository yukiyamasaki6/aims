import type { Page } from "@playwright/test";
import { translatorFor } from "@/i18n/translator-test-helpers";

const roundsText = translatorFor("rounds");

// ホームとチームの詳細の、見出しを持つ区画。
export function sectionOf(
  page: Page,
  heading: "homeInProgressHeading" | "recentActivityHeading",
) {
  return page.locator("section").filter({
    has: page.getByRole("heading", { name: roundsText(heading) }),
  });
}
