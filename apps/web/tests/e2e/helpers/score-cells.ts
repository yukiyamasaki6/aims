import { expect, type Page } from "@playwright/test";
import { translatorFor } from "@/i18n/translator-test-helpers";

const roundsText = translatorFor("rounds");

// エンドのマス(距離・エンド・マスの番号は1始まり)。
export function cell(
  page: Page,
  distance: number,
  end: number,
  shotNumber: number,
) {
  return page.getByTestId(`shot-cell-${distance}-${end}-${shotNumber}`);
}

// 記録した射手の番号を表示しているマスの期待。点数と射手の番号を別々に照合する。
export type NumberedScore = { score: string; shooter: number };

function escapeRegExp(text: string) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// エンドの各マスの点数を、マスの番号順に確かめる。nullは空のマス。
// 文字列は点数だけを表示するマス(ラウンドの記録の射手の番号が1種類)で、文字が点数と一致する。
// NumberedScoreは射手の番号を表示するマス(2種類以上)で、読み上げの名前が点数と「射手N」からなる(間の空白は問わない)。
export async function expectCells(
  page: Page,
  distance: number,
  end: number,
  scores: (string | NumberedScore | null)[],
) {
  for (const [index, expected] of scores.entries()) {
    const target = cell(page, distance, end, index + 1);
    if (expected === null) {
      await expect(target).toHaveAttribute("data-empty", "true");
    } else if (typeof expected === "string") {
      await expect(target).not.toHaveAttribute("data-empty", "true");
      await expect(target).toHaveText(expected);
    } else {
      await expect(target).not.toHaveAttribute("data-empty", "true");
      const shooter = roundsText("shooterLabel", {
        number: String(expected.shooter),
      });
      await expect(target).toHaveAccessibleName(
        new RegExp(
          `^${escapeRegExp(expected.score)}\\s*${escapeRegExp(shooter)}$`,
        ),
      );
    }
  }
}

// 指しているマスは、そのマスだけである。
export async function expectPointedCell(
  page: Page,
  distance: number,
  end: number,
  shotNumber: number,
) {
  const pointed = page.locator('[data-ring="cell"]');
  await expect(pointed).toHaveCount(1);
  await expect(pointed).toHaveAttribute(
    "data-testid",
    `shot-cell-${distance}-${end}-${shotNumber}`,
  );
}
