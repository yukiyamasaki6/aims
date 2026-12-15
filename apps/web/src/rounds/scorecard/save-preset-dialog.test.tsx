// プリセットとして保存するパネル。保存の書き込みは偽物で、結果を届ける時点をテストが決める。
import { act, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { FetchResult } from "@/action";
import { translatorFor } from "@/i18n/translator-test-helpers";
import {
  type FakeViewport,
  installFakeViewport,
} from "@/shell/fake-viewport-test-helpers";
import { resetIndexedDb } from "../ledger/record-storage-test-helpers";
import { NAME_MAX_LENGTH } from "../rules";
import {
  CREATED_ROUND_ID,
  createRound,
  renderScorecard,
  roundPathOf,
} from "./scorecard-render-test-helpers";

vi.mock("next/navigation", () => ({
  usePathname: () => window.location.pathname,
}));
vi.mock("./round-path", () => ({
  roundIdOfPath: (pathname: string) =>
    /^\/rounds\/(id-\d+)$/.exec(pathname)?.[1] ?? null,
}));

const t = translatorFor("rounds");

let viewport: FakeViewport;

beforeEach(() => {
  resetIndexedDb();
  viewport = installFakeViewport();
  Element.prototype.scrollBy = vi.fn();
});

afterEach(() => {
  viewport.restore();
  window.history.replaceState(null, "", "/");
});

async function openPanel(
  prepare: NonNullable<
    Parameters<typeof renderScorecard>[0]
  >["prepare"] = createRound,
) {
  const view = await renderScorecard({
    path: roundPathOf(CREATED_ROUND_ID),
    prepare,
  });
  await view.user.click(await screen.findByTestId("save-as-preset-trigger"));
  await screen.findByTestId("save-as-preset-name");
  return view;
}

describe("プリセットとして保存", () => {
  it("開くとラウンド名を名前欄に入れ、保存すると表示中の構成で保存し、閉じる", async () => {
    // Given
    const { user, savePreset } = await openPanel((ledger) => {
      const roundId = createRound(ledger);
      ledger.records.changeConfig(roundId, { name: "ラウンド名" });
    });
    const prefilled = screen.getByTestId("save-as-preset-name");
    const initialName = (prefilled as HTMLInputElement).value;

    // When
    await user.clear(prefilled);
    await user.type(prefilled, "  練習  ");
    await user.click(screen.getByTestId("save-as-preset-confirm"));

    // Then
    expect(initialName).toBe("ラウンド名");
    expect(savePreset).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "練習",
        format: "outdoor",
        bowType: "recurve",
        distances: [
          expect.objectContaining({ position_key: "a", distance: 70 }),
        ],
      }),
    );
    expect(screen.queryByTestId("save-as-preset-name")).not.toBeInTheDocument();
  });

  it("保存の間は次の保存を押せず、失敗するとパネルを開いて保存できなかった旨を示す", async () => {
    // Given
    const { user, savePreset } = await openPanel();
    let finish: (result: FetchResult<null>) => void = () => {};
    savePreset.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    await user.type(screen.getByTestId("save-as-preset-name"), "練習");

    // When
    await user.click(screen.getByTestId("save-as-preset-confirm"));
    await user.click(screen.getByTestId("save-as-preset-trigger"));
    const whileSaving = screen.getByTestId("save-as-preset-confirm");
    const busy =
      whileSaving.hasAttribute("disabled") ||
      whileSaving.getAttribute("aria-disabled") === "true";
    await user.click(screen.getByTestId("save-as-preset-trigger"));
    await act(async () => finish({ status: "offline" }));

    // Then
    expect(busy).toBeTruthy();
    const failure = await screen.findByText(t("presetSaveFailure.saveFailed"));
    // 欄に起因しない失敗は、欄を赤くせず、ボタンの下に出す。
    expect(
      screen
        .getByTestId("save-as-preset-confirm")
        .compareDocumentPosition(failure),
    ).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(screen.getByTestId("save-as-preset-name")).not.toBeInvalid();
    expect(screen.getByTestId("save-as-preset-name")).toHaveValue("練習");
  });

  it("名前が上限を超えると、上限の文字数を示して保存しない", async () => {
    // Given
    const { user, savePreset } = await openPanel();

    // When
    await user.type(
      screen.getByTestId("save-as-preset-name"),
      "あ".repeat(NAME_MAX_LENGTH + 1),
    );
    await user.click(screen.getByTestId("save-as-preset-confirm"));

    // Then
    expect(
      screen.getByText(
        t("presetSaveFailure.nameTooLong", { max: String(NAME_MAX_LENGTH) }),
      ),
    ).toBeInTheDocument();
    expect(screen.getByTestId("save-as-preset-name")).toBeInvalid();
    expect(savePreset).not.toHaveBeenCalled();
  });

  it("距離が無ければ、押す前から理由を示し、保存を押せない", async () => {
    // Given / When
    const { user, savePreset } = await openPanel((ledger) =>
      ledger.records.create({ preset: null, roundDate: "2026-12-10" }),
    );
    await user.click(screen.getByTestId("save-as-preset-confirm"));

    // Then
    expect(
      screen.getByText(t("presetSaveFailure.noDistances")),
    ).toBeInTheDocument();
    expect(savePreset).not.toHaveBeenCalled();
  });
});
