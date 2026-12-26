// プリセットとして保存するパネル。保存の書き込みは偽物で、結果を届ける時点をテストが決める。
import { act, screen, waitFor } from "@testing-library/react";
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

async function waitForClosed() {
  await waitFor(() =>
    expect(screen.queryByTestId("save-as-preset-name")).not.toBeInTheDocument(),
  );
}

// 距離(m)をこの順に持つ入力中のラウンド。nullは距離が未設定。
function roundWith(distances: (number | null)[]) {
  return (ledger: Parameters<typeof createRound>[0]) => {
    const { roundId } = ledger.records.create({
      preset: null,
      roundDate: "2026-12-10",
    });
    for (const distance of distances) {
      const { distanceId } = ledger.records.addDistance(roundId);
      ledger.records.changeDistance(roundId, distanceId, { distance });
    }
  };
}

function isBusy(button: HTMLElement) {
  return (
    button.hasAttribute("disabled") ||
    button.getAttribute("aria-disabled") === "true"
  );
}

describe("プリセットとして保存", () => {
  it("開くとラウンド名を名前欄に入れる", async () => {
    // Given

    // When
    await openPanel((ledger) => {
      const roundId = createRound(ledger);
      ledger.records.changeConfig(roundId, { name: "ラウンド名" });
    });

    // Then
    expect(screen.getByTestId("save-as-preset-name")).toHaveValue("ラウンド名");
  });

  it("保存すると、表示中の構成を、前後の空白を除いた名前で保存し、閉じる", async () => {
    // Given
    const { user, savePreset } = await openPanel();
    const field = screen.getByTestId("save-as-preset-name");

    // When
    await user.clear(field);
    await user.type(field, "  練習  ");
    await user.click(screen.getByTestId("save-as-preset-confirm"));

    // Then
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

  it("保存の間は、開き直しても次の保存を押せない", async () => {
    // Given
    const { user, savePreset } = await openPanel();
    savePreset.mockImplementationOnce(() => new Promise(() => {}));
    await user.type(screen.getByTestId("save-as-preset-name"), "練習");

    // When
    await user.click(screen.getByTestId("save-as-preset-confirm"));
    await user.click(screen.getByTestId("save-as-preset-trigger"));

    // Then
    expect(isBusy(screen.getByTestId("save-as-preset-confirm"))).toBe(true);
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
    // Given

    // When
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

  it("名前欄の候補は、距離を並び順に「-」で連結し、未設定の距離は「??」とする", async () => {
    // Given

    // When
    await openPanel(roundWith([70, 50, null]));

    // Then
    expect(screen.getByTestId("save-as-preset-name")).toHaveAttribute(
      "placeholder",
      "70-50-??",
    );
  });

  it("名前が空白だけなら、距離構成から作った名前で、距離を連番の位置キーで保存する", async () => {
    // Given
    const { user, savePreset } = await openPanel(roundWith([70, 50]));
    const field = screen.getByTestId("save-as-preset-name");

    // When
    await user.clear(field);
    await user.type(field, "   ");
    await user.click(screen.getByTestId("save-as-preset-confirm"));

    // Then
    expect(savePreset).toHaveBeenCalledWith(
      expect.objectContaining({
        name: "70-50",
        distances: [
          expect.objectContaining({
            position_key: "a",
            distance: 70,
            total_ends: 6,
            arrows_per_end: 6,
            is_marked: true,
          }),
          expect.objectContaining({ position_key: "b", distance: 50 }),
        ],
      }),
    );
  });

  it.each([
    ["上限ちょうど", "あ".repeat(NAME_MAX_LENGTH), true],
    [
      "前後の空白を除いて上限を1文字超える",
      ` ${"あ".repeat(NAME_MAX_LENGTH + 1)} `,
      false,
    ],
    ["絵文字を1文字と数えて上限ちょうど", "🏹".repeat(NAME_MAX_LENGTH), true],
    [
      "絵文字を1文字と数えて上限を1文字超える",
      "🏹".repeat(NAME_MAX_LENGTH + 1),
      false,
    ],
  ])(
    "名前が%sの場合、保存を押すと保存するか: %s",
    async (_label, name, saved) => {
      // Given
      const { user, savePreset } = await openPanel();
      const field = screen.getByTestId("save-as-preset-name");

      // When
      await user.clear(field);
      await user.click(field);
      await user.paste(name);
      await user.click(screen.getByTestId("save-as-preset-confirm"));

      // Then
      expect(savePreset).toHaveBeenCalledTimes(saved ? 1 : 0);
      expect(screen.queryByTestId("save-as-preset-name") === null).toBe(saved);
    },
  );

  it("名前の誤りは、パネルを閉じると消え、開き直すとラウンド名の名前欄になる", async () => {
    // Given
    const { user } = await openPanel((ledger) => {
      const roundId = createRound(ledger);
      ledger.records.changeConfig(roundId, { name: "ラウンド名" });
    });
    const field = screen.getByTestId("save-as-preset-name");
    await user.clear(field);
    await user.click(field);
    await user.paste("あ".repeat(NAME_MAX_LENGTH + 1));
    await user.click(screen.getByTestId("save-as-preset-confirm"));
    const tooLong = t("presetSaveFailure.nameTooLong", {
      max: String(NAME_MAX_LENGTH),
    });
    const shownBefore = screen.queryByText(tooLong) !== null;

    // When
    await user.click(screen.getByTestId("save-as-preset-trigger"));
    await waitForClosed();
    await user.click(screen.getByTestId("save-as-preset-trigger"));

    // Then
    expect(shownBefore).toBe(true);
    expect(await screen.findByTestId("save-as-preset-name")).toHaveValue(
      "ラウンド名",
    );
    expect(screen.queryByText(tooLong)).not.toBeInTheDocument();
  });

  // ラウンド名を持つラウンドで、応答をテストが届ける保存を「練習」の名前で始める。
  async function startSaving() {
    const view = await openPanel((ledger) => {
      const roundId = createRound(ledger);
      ledger.records.changeConfig(roundId, { name: "ラウンド名" });
    });
    const response = Promise.withResolvers<FetchResult<null>>();
    view.savePreset.mockImplementationOnce(() => response.promise);
    const field = screen.getByTestId("save-as-preset-name");
    await view.user.clear(field);
    await view.user.type(field, "練習");
    await view.user.click(screen.getByTestId("save-as-preset-confirm"));
    await waitForClosed();
    return { ...view, finish: response.resolve };
  }

  it("保存の間に開き直すと、名前欄はラウンド名に置き換わらず、保存中の名前になる", async () => {
    // Given
    const { user } = await startSaving();

    // When
    await user.click(screen.getByTestId("save-as-preset-trigger"));

    // Then
    expect(await screen.findByTestId("save-as-preset-name")).toHaveValue(
      "練習",
    );
  });

  it("保存の間に開き直して打ち直し、閉じてまた開いてから失敗すると、打ち直した名前と保存できなかった旨を示す", async () => {
    // Given
    const { user, finish } = await startSaving();
    await user.click(screen.getByTestId("save-as-preset-trigger"));
    await user.clear(screen.getByTestId("save-as-preset-name"));
    await user.type(screen.getByTestId("save-as-preset-name"), "別の名前");
    await user.click(screen.getByTestId("save-as-preset-trigger"));
    await waitForClosed();
    await user.click(screen.getByTestId("save-as-preset-trigger"));

    // When
    await act(async () => finish({ status: "error" }));

    // Then
    expect(
      await screen.findByText(t("presetSaveFailure.saveFailed")),
    ).toBeInTheDocument();
    expect(screen.getByTestId("save-as-preset-name")).toHaveValue("別の名前");
  });

  it("保存の間に開き直して名前を入れ直しても、成功ではパネルを閉じず、名前を保ち、保存を押せるようにする", async () => {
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
    await user.click(screen.getByTestId("save-as-preset-confirm"));
    await user.click(screen.getByTestId("save-as-preset-trigger"));
    await user.clear(screen.getByTestId("save-as-preset-name"));
    await user.type(screen.getByTestId("save-as-preset-name"), "別の名前");
    const busyWhileSaving = isBusy(
      screen.getByTestId("save-as-preset-confirm"),
    );

    // When
    await act(async () => finish({ status: "ok", data: null }));

    // Then
    expect(busyWhileSaving).toBe(true);
    expect(screen.getByTestId("save-as-preset-name")).toHaveValue("別の名前");
    expect(isBusy(screen.getByTestId("save-as-preset-confirm"))).toBe(false);
  });

  it.each(["offline", "error"] as const)(
    "保存が失敗(%s)すると、パネルを開き、その保存の名前と保存できなかった旨を示す",
    async (status) => {
      // Given
      const { user, savePreset } = await openPanel();
      savePreset.mockResolvedValueOnce({ status });
      await user.type(screen.getByTestId("save-as-preset-name"), "練習");

      // When
      await user.click(screen.getByTestId("save-as-preset-confirm"));

      // Then
      expect(
        await screen.findByText(t("presetSaveFailure.saveFailed")),
      ).toBeInTheDocument();
      expect(screen.getByTestId("save-as-preset-name")).toHaveValue("練習");
      expect(isBusy(screen.getByTestId("save-as-preset-confirm"))).toBe(false);
      // 欄に起因しない失敗は、欄を赤くしない。
      expect(screen.getByTestId("save-as-preset-name")).not.toBeInvalid();
    },
  );
});
