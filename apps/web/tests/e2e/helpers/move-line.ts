import type { Page } from "@playwright/test";
import { expect } from "../fixtures";

// 画面の一番上の待ちの線が描かれているか。透明や幅の無い線も、Playwrightは見えると扱うため、幅と不透明度で判断する。
const isDrawn = (page: Page) =>
  page.getByTestId("move-line").evaluate((line) => {
    const bar = line.firstElementChild as HTMLElement;
    return (
      bar.getBoundingClientRect().width > 0 &&
      Number(getComputedStyle(bar).opacity) > 0
    );
  });

export const expectMoveLine = (page: Page) =>
  expect
    .poll(() => isDrawn(page), { message: "待ちの線が見えること" })
    .toBe(true);

export const expectNoMoveLine = (page: Page) =>
  expect
    .poll(() => isDrawn(page), { message: "待ちの線が消えること" })
    .toBe(false);
