import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { describe, expect, it, vi } from "vitest";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import { translatorFor } from "@/i18n/translator-test-helpers";
import { seedTargetFace } from "../rules/target-face-test-helpers";
import { TargetFaceList, TargetFacePicker } from "./target-face-picker";

const t = translatorFor("rounds");

const a1 = seedTargetFace("A1");
const a2 = seedTargetFace("A2");
const a5 = seedTargetFace("A5");
const b1 = seedTargetFace("B1");
const faces = [a1, a2, a5, b1];

function Host({
  locked = false,
  onSelect,
}: {
  locked?: boolean;
  onSelect: (id: string) => void;
}) {
  const [selectedId, setSelectedId] = useState(a1.id);
  return (
    <TargetFacePicker
      targetFaces={faces}
      selectedId={selectedId}
      roundFormat="outdoor"
      roundBowType="recurve"
      onSelect={(id) => {
        onSelect(id);
        setSelectedId(id);
      }}
      locked={locked}
      describedBy={locked ? "locked-reason" : undefined}
    />
  );
}

function renderPicker(props: { locked?: boolean } = {}) {
  const onSelect = vi.fn();
  render(<Host {...props} onSelect={onSelect} />, {
    wrapper: IntlTestProvider,
  });
  return { onSelect };
}

const trigger = () => screen.getByTestId("target-face-picker-trigger");
const option = (id: string) => screen.queryByTestId(`target-face-option-${id}`);

async function chooseFilter(
  user: ReturnType<typeof userEvent.setup>,
  testId: string,
  label: string,
) {
  await user.click(screen.getByTestId(testId));
  await user.click(await screen.findByRole("option", { name: label }));
}

describe("TargetFacePicker", () => {
  describe("表示", () => {
    it("選んでいる的の情報を、的の名前のボタンとして出す", () => {
      // Given
      // When
      renderPicker();

      // Then
      expect(trigger()).toHaveAccessibleName(t("targetFaceName"));
      expect(trigger()).toHaveTextContent(
        t("targetFaceSize", { size: String(a1.size) }),
      );
    });

    it("変えられないときは、押しても一覧を開かず、理由の要素を説明に結ぶ", async () => {
      // Given
      const user = userEvent.setup();
      renderPicker({ locked: true });

      // When
      await user.click(trigger());

      // Then
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(trigger()).toHaveAttribute("aria-disabled", "true");
      expect(trigger()).toHaveAttribute("aria-describedby", "locked-reason");
    });
  });

  describe("一覧", () => {
    it("開くと、ラウンドの種別・弓種で絞った的を並べる", async () => {
      // Given
      const user = userEvent.setup();
      renderPicker();

      // When
      await user.click(trigger());

      // Then
      expect(screen.getByTestId("target-face-format-select")).toHaveTextContent(
        t("formatOption.outdoor"),
      );
      expect(option(a1.id)).toHaveAttribute("aria-pressed", "true");
      expect(option(a2.id)).toHaveAttribute("aria-pressed", "false");
      expect(option(a5.id)).toBeNull();
      expect(option(b1.id)).toBeNull();
    });

    it("種別を「指定なし」にすると、種別で絞らずに並べる", async () => {
      // Given
      const user = userEvent.setup();
      renderPicker();
      await user.click(trigger());

      // When
      await chooseFilter(
        user,
        "target-face-format-select",
        t("targetFaceFilterNone"),
      );

      // Then
      expect(option(a5.id)).toBeInTheDocument();
      expect(option(b1.id)).toBeNull();
    });

    it("的を選ぶと、そのIDを渡して一覧を閉じる", async () => {
      // Given
      const user = userEvent.setup();
      const { onSelect } = renderPicker();
      await user.click(trigger());

      // When
      await user.click(option(a2.id) as HTMLElement);

      // Then
      expect(onSelect).toHaveBeenCalledExactlyOnceWith(a2.id);
      await waitFor(() =>
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
      );
    });

    it("選び直した絞り込みは、閉じて開き直しても保つ", async () => {
      // Given
      const user = userEvent.setup();
      renderPicker();
      await user.click(trigger());
      await chooseFilter(
        user,
        "target-face-bow-type-select",
        t("bowTypeOption.compound"),
      );
      await user.keyboard("{Escape}");
      await waitFor(() =>
        expect(screen.queryByRole("dialog")).not.toBeInTheDocument(),
      );

      // When
      await user.click(trigger());

      // Then
      expect(
        screen.getByTestId("target-face-bow-type-select"),
      ).toHaveTextContent(t("bowTypeOption.compound"));
    });
  });
});

describe("TargetFaceList", () => {
  it("「選ばない」項目を渡すと、先頭に置き、押すとその動きを呼び、選んでいないときは押された状態にする", async () => {
    // Given
    const user = userEvent.setup();
    const onSelect = vi.fn();
    const onNone = vi.fn();
    render(
      <TargetFaceList
        faces={[a1]}
        selectedId={null}
        onSelect={onSelect}
        none={{ content: "全ての的", testId: "face-none", onSelect: onNone }}
      />,
      { wrapper: IntlTestProvider },
    );
    const [first] = screen.getAllByRole("button");

    // When
    await user.click(screen.getByTestId("face-none"));

    // Then
    expect(first).toBe(screen.getByTestId("face-none"));
    expect(within(first).getByText("全ての的")).toBeInTheDocument();
    expect(first).toHaveAttribute("aria-pressed", "true");
    expect(onNone).toHaveBeenCalledOnce();
    expect(onSelect).not.toHaveBeenCalled();
  });
});
