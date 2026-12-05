import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { PresetSavingResult } from "@/features/rounds/application/preset-saving";
import type { PresetToSave } from "@/features/rounds/domain/preset-save";
import type { Distance } from "@/features/rounds/domain/scorecard-types";
import type { TargetFaceOption } from "@/features/rounds/domain/target-face";
import { createFakeRoundProcedures } from "@/features/rounds/ui/round-stores-test-helpers";
import { RoundProceduresProvider } from "@/features/rounds/ui/rounds-context";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { SavePresetDialog } from "./save-preset-dialog";

// 輪を1つだけ持つ的。的の表示は輪を持つ的を前提にする。
const SINGLE_RING_SPOTS = [
  {
    center_x: 0,
    center_y: 0,
    target_face_rings: [
      {
        radius: 1,
        color: "#FFFFFF",
        line_color: null,
        z_index: 1,
        score_str: "M",
        score_int: 0,
      },
    ],
  },
];

const roundsText = translatorFor("rounds");

// 保存の手続き(サインインの確認、書き込み、再取得)は、偽の手続きの入れ物のsavePresetで受ける。手続きの規則は手続きのテスト、実物の結線はスコアカードのテストが確かめる。
const procedures = createFakeRoundProcedures();
const savePreset = procedures.presetSaving.savePreset;

const targetFace: TargetFaceOption = {
  id: "face-x",
  placement: "single",
  size: 122,
  format: "outdoor",
  bow_type: ["recurve"],
  target_face_spots: SINGLE_RING_SPOTS,
};

const distanceA: Distance = {
  id: "distance-a",
  position_key: "a",
  distance: 70,
  total_ends: 6,
  arrows_per_end: 6,
  target_face_id: targetFace.id,
  is_marked: true,
};

const distanceB: Distance = {
  id: "distance-b",
  position_key: "b",
  distance: 50,
  total_ends: 6,
  arrows_per_end: 6,
  target_face_id: targetFace.id,
  is_marked: true,
};

// 次の1回の保存を、結果を渡すまで保留する。保存中の開閉と、結果が届く時期を検証できるようにする。
function holdSave() {
  const pending = Promise.withResolvers<PresetSavingResult>();
  savePreset.mockReturnValueOnce(pending.promise);
  return async (result: PresetSavingResult) => {
    await act(async () => {
      pending.resolve(result);
      await pending.promise;
    });
  };
}

const FAILED: PresetSavingResult = { status: "failed", error: "saveFailed" };

function setup(
  overrides: Partial<Parameters<typeof SavePresetDialog>[0]> = {},
) {
  const user = userEvent.setup();
  render(
    <RoundProceduresProvider procedures={procedures}>
      <button type="button" data-testid="outside" />
      <SavePresetDialog
        roundName="午前練習"
        format="outdoor"
        bowType="recurve"
        distances={[distanceB, distanceA]}
        targetFaces={[targetFace]}
        {...overrides}
      />
    </RoundProceduresProvider>,
    { wrapper: IntlTestProvider },
  );
  return { user };
}

const trigger = () => screen.getByTestId("save-as-preset-trigger");
const nameInput = () => screen.getByTestId("save-as-preset-name");
const queryNameInput = () => screen.queryByTestId("save-as-preset-name");
const confirmButton = () => screen.getByTestId("save-as-preset-confirm");

async function expectClosed() {
  await waitFor(() => expect(queryNameInput()).not.toBeInTheDocument());
}

// 開いて名前を入れ直し、保存を押す。
async function saveAs(user: ReturnType<typeof userEvent.setup>, name: string) {
  await user.click(trigger());
  await user.clear(nameInput());
  await user.type(nameInput(), name);
  await user.click(confirmButton());
}

beforeEach(() => {
  vi.clearAllMocks();
  savePreset.mockResolvedValue({ status: "saved" });
});

describe("SavePresetDialog", () => {
  describe("開く", () => {
    it("名前欄にラウンド名を事前入力し、距離構成から生成した名前をプレースホルダーにする", async () => {
      // Given
      const { user } = setup();

      // When
      await user.click(screen.getByTestId("save-as-preset-trigger"));

      // Then
      const name = screen.getByTestId("save-as-preset-name");
      expect(name).toHaveValue("午前練習");
      expect(name).toHaveAttribute("placeholder", "70-50");
    });

    it("表示中の構成を距離の並び順で表示し、的が見つからない距離は「的データを取得できません」と表示する", async () => {
      // Given
      const { user } = setup({
        distances: [
          { ...distanceB, target_face_id: "face-unknown" },
          distanceA,
        ],
      });

      // When
      await user.click(screen.getByTestId("save-as-preset-trigger"));

      // Then
      const dialog = screen.getByRole("dialog");
      expect(dialog).toHaveTextContent(
        roundsText("formatBowType", {
          format: "アウトドア",
          bowType: "リカーブ",
        }),
      );
      const text = dialog.textContent ?? "";
      expect(text.indexOf("70m")).toBeGreaterThanOrEqual(0);
      expect(text.indexOf("70m")).toBeLessThan(text.indexOf("50m"));
      expect(dialog).toHaveTextContent(roundsText("targetFaceMissing"));
    });
  });

  describe("読み上げ名と文言", () => {
    it("開くと、名前が「プリセット保存」のパネルになり、トリガーは「プリセット」、保存ボタンは「プリセットを保存」である(文言)", async () => {
      // Given
      const { user } = setup();

      // When
      await user.click(trigger());

      // Then
      expect(
        screen.getByRole("dialog", { name: "プリセット保存" }),
      ).toBeInTheDocument();
      expect(trigger()).toHaveTextContent("プリセット");
      expect(confirmButton()).toHaveTextContent("プリセットを保存");
    });
  });

  describe("閉じて再度開く", () => {
    it("直前の入力とエラーは破棄される", async () => {
      // Given
      const { user } = setup();
      await user.click(screen.getByTestId("save-as-preset-trigger"));
      await user.clear(screen.getByTestId("save-as-preset-name"));
      await user.type(
        screen.getByTestId("save-as-preset-name"),
        "あ".repeat(51),
      );
      await user.click(screen.getByTestId("save-as-preset-confirm"));
      expect(
        screen.getByText("プリセット名は50文字以内で入力してください。"),
      ).toBeInTheDocument();

      // When
      await user.keyboard("{Escape}");
      await user.click(screen.getByTestId("save-as-preset-trigger"));

      // Then
      expect(screen.getByTestId("save-as-preset-name")).toHaveValue("午前練習");
      expect(
        screen.queryByText("プリセット名は50文字以内で入力してください。"),
      ).not.toBeInTheDocument();
    });
  });

  describe("パネルの外の押下", () => {
    it("開いたパネルの外を押すと、保存せずに閉じる", async () => {
      // Given
      const { user } = setup();
      await user.click(trigger());

      // When
      await user.click(screen.getByTestId("outside"));

      // Then
      await expectClosed();
      expect(savePreset).not.toHaveBeenCalled();
    });
  });

  describe("保存", () => {
    it("押した時点の名前と表示中の構成で保存の手続きを1回呼び、応答を待たずに閉じる", async () => {
      // Given
      holdSave();
      const { user } = setup();
      await user.click(trigger());
      await user.clear(nameInput());
      await user.type(nameInput(), "練習用");

      // When
      await user.click(confirmButton());

      // Then
      await expectClosed();
      const expected: PresetToSave = {
        name: "練習用",
        format: "outdoor",
        bowType: "recurve",
        distances: [
          {
            position_key: "a",
            distance: 70,
            total_ends: 6,
            arrows_per_end: 6,
            target_face_id: "face-x",
            is_marked: true,
          },
          {
            position_key: "b",
            distance: 50,
            total_ends: 6,
            arrows_per_end: 6,
            target_face_id: "face-x",
            is_marked: true,
          },
        ],
      };
      expect(savePreset).toHaveBeenCalledExactlyOnceWith(expected);
    });

    it("保存中に開き直すと保存ボタンを押せ、押すと先の保存を待たずに2回目の保存を呼ぶ", async () => {
      // Given
      holdSave();
      holdSave();
      const { user } = setup();
      await saveAs(user, "1回目");
      await expectClosed();

      // When
      await saveAs(user, "2回目");

      // Then
      expect(savePreset).toHaveBeenCalledTimes(2);
      expect(savePreset.mock.calls[1][0]).toMatchObject({ name: "2回目" });
    });

    it("保存中に開き直して名前を入力している間に先の保存が成功しても、パネルと入力中の名前は変わらない", async () => {
      // Given
      const finish = holdSave();
      const { user } = setup();
      await saveAs(user, "1回目");
      await expectClosed();
      await user.click(trigger());
      await user.clear(nameInput());
      await user.type(nameInput(), "入力中");

      // When
      await finish({ status: "saved" });

      // Then
      expect(nameInput()).toHaveValue("入力中");
      expect(screen.getByRole("dialog")).toBeInTheDocument();
    });

    it("名前が50文字を超える場合は送信せず、エラーを表示する", async () => {
      // Given
      const { user } = setup();
      await user.click(screen.getByTestId("save-as-preset-trigger"));
      await user.clear(screen.getByTestId("save-as-preset-name"));
      await user.type(
        screen.getByTestId("save-as-preset-name"),
        "あ".repeat(51),
      );

      // When
      await user.click(screen.getByTestId("save-as-preset-confirm"));

      // Then
      expect(
        screen.getByText("プリセット名は50文字以内で入力してください。"),
      ).toBeInTheDocument();
      expect(screen.getByTestId("save-as-preset-name")).toHaveAttribute(
        "aria-invalid",
        "true",
      );
      expect(savePreset).not.toHaveBeenCalled();
    });

    it.each([["unauthenticated"], ["saveFailed"]] as const)(
      "閉じている間に保存が失敗の結果(%s)を返すと、その保存の名前とその文言だけで開き、保存ボタンを押せる",
      async (error) => {
        // Given
        const finish = holdSave();
        const { user } = setup();
        await saveAs(user, "練習用");
        await expectClosed();

        // When
        await finish({ status: "failed", error });

        // Then
        expect(
          await screen.findByText(roundsText(`presetSaveFailure.${error}`)),
        ).toBeInTheDocument();
        expect(nameInput()).toHaveValue("練習用");
        expect(confirmButton()).not.toBeDisabled();
      },
    );

    it("閉じている間に失敗して自動で開くときは、操作中の要素のフォーカスを移さない", async () => {
      // Given
      const finish = holdSave();
      const { user } = setup();
      await saveAs(user, "練習用");
      await expectClosed();
      screen.getByTestId("outside").focus();

      // When
      await finish(FAILED);

      // Then
      expect(await screen.findByRole("dialog")).toBeInTheDocument();
      expect(screen.getByTestId("outside")).toHaveFocus();
    });

    it("開いて入力している間に先の保存が失敗しても、入力中の名前を保ち、失敗の文言を出さない", async () => {
      // Given
      const finish = holdSave();
      const { user } = setup();
      await saveAs(user, "1回目");
      await expectClosed();
      await user.click(trigger());
      await user.clear(nameInput());
      await user.type(nameInput(), "入力中");

      // When
      await finish(FAILED);

      // Then
      expect(nameInput()).toHaveValue("入力中");
      expect(
        screen.queryByText(roundsText("presetSaveFailure.saveFailed")),
      ).not.toBeInTheDocument();
    });

    it("開いている間に届いた失敗は、閉じるとその保存の名前と文言で開き直して示す", async () => {
      // Given
      const finish = holdSave();
      const { user } = setup();
      await saveAs(user, "1回目");
      await expectClosed();
      await user.click(trigger());
      await finish(FAILED);

      // When
      await user.keyboard("{Escape}");

      // Then
      expect(
        await screen.findByText(roundsText("presetSaveFailure.saveFailed")),
      ).toBeInTheDocument();
      expect(nameInput()).toHaveValue("1回目");
    });

    it("開いている間に2件の失敗が届いたときは、閉じるごとに届いた順に1件ずつ示す", async () => {
      // Given
      const finishFirst = holdSave();
      const finishSecond = holdSave();
      const { user } = setup();
      await saveAs(user, "1回目");
      await expectClosed();
      await saveAs(user, "2回目");
      await expectClosed();
      await user.click(trigger());
      await finishFirst({ status: "failed", error: "unauthenticated" });
      await finishSecond(FAILED);
      await user.keyboard("{Escape}");
      await waitFor(() => expect(nameInput()).toHaveValue("1回目"));

      // When
      await user.keyboard("{Escape}");

      // Then
      await waitFor(() => expect(nameInput()).toHaveValue("2回目"));
      expect(
        screen.getByText(roundsText("presetSaveFailure.saveFailed")),
      ).toBeInTheDocument();
    });

    it("1回目は保存して閉じ、再度開いて確定した2回目の失敗の結果を表示する", async () => {
      // Given
      const { user } = setup();
      await user.click(screen.getByTestId("save-as-preset-trigger"));
      await user.click(screen.getByTestId("save-as-preset-confirm"));
      await expectClosed();
      savePreset.mockResolvedValue({
        status: "failed",
        error: "unauthenticated",
      });
      await user.click(screen.getByTestId("save-as-preset-trigger"));

      // When
      await user.click(screen.getByTestId("save-as-preset-confirm"));

      // Then
      expect(
        await screen.findByText(
          roundsText("presetSaveFailure.unauthenticated"),
        ),
      ).toBeInTheDocument();
      expect(screen.getByTestId("save-as-preset-name")).toBeInTheDocument();
      expect(savePreset).toHaveBeenCalledTimes(2);
    });
  });

  describe("Tabでパネルの外へ出る", () => {
    it("示していない失敗がなければ、閉じる", async () => {
      // Given
      const { user } = setup();
      await user.click(trigger());
      confirmButton().focus();

      // When
      await user.tab();

      // Then
      await expectClosed();
    });

    it("示していない失敗がある間は、閉じず、入力中の名前のまま失敗を示さない", async () => {
      // Given
      const finish = holdSave();
      const { user } = setup();
      await saveAs(user, "1回目");
      await expectClosed();
      await user.click(trigger());
      await finish(FAILED);
      confirmButton().focus();

      // When
      await user.tab();

      // Then
      // 閉じていれば、示していない失敗(名前「1回目」)で開き直している。
      expect(nameInput()).toHaveValue("午前練習");
      expect(
        screen.queryByText(roundsText("presetSaveFailure.saveFailed")),
      ).not.toBeInTheDocument();
    });
  });

  describe("距離が1つもない場合", () => {
    it("開いた時点から理由を表示し、保存ボタンを押せず、保存の手続きを呼ばない", async () => {
      // Given
      const { user } = setup({ distances: [] });

      // When
      await user.click(screen.getByTestId("save-as-preset-trigger"));
      await user.click(screen.getByTestId("save-as-preset-confirm"));

      // Then
      expect(
        screen.getByText(roundsText("presetSaveFailure.noDistances")),
      ).toBeInTheDocument();
      expect(screen.getByTestId("save-as-preset-confirm")).toBeDisabled();
      expect(savePreset).not.toHaveBeenCalled();
    });
  });

  describe("名前欄のEnterキー", () => {
    it("名前欄でEnterを押しても、保存せずパネルも閉じない", async () => {
      // Given
      const { user } = setup();
      await user.click(screen.getByTestId("save-as-preset-trigger"));
      const name = screen.getByTestId("save-as-preset-name");
      await user.click(name);

      // When
      await user.keyboard("{Enter}");

      // Then
      expect(savePreset).not.toHaveBeenCalled();
      expect(screen.getByRole("dialog")).toBeInTheDocument();
    });
  });
});

describe("SavePresetDialog 初期フォーカス", () => {
  it("開くと先頭が名前の入力欄でも、入力欄でなくパネルがフォーカスを持つ", async () => {
    // Given
    const { user } = setup();

    // When
    await user.click(screen.getByTestId("save-as-preset-trigger"));

    // Then
    const dialog = screen.getByRole("dialog");
    await waitFor(() => expect(document.activeElement).toBe(dialog));
    expect(screen.getByTestId("save-as-preset-name")).not.toHaveFocus();
  });
});
