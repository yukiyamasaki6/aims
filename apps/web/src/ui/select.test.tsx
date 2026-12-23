import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { Select } from ".";

const COLORS = [
  { value: "none", label: "ー" },
  { value: "red", label: "赤" },
  { value: "blue", label: "青" },
];

function renderSelect(props: Partial<Parameters<typeof Select>[0]> = {}) {
  return render(
    <Select
      label="色"
      options={COLORS}
      value="red"
      onChange={() => {}}
      {...props}
    />,
  );
}

describe("Select", () => {
  describe("表示", () => {
    it("項目名を見えるラベルとして表示し、トリガーへ関連付ける", () => {
      // Given
      const label = "色";

      // When
      renderSelect({ label });

      // Then
      expect(screen.getByText("色")).toBeVisible();
      expect(screen.getByRole("combobox", { name: "色" })).toBeInTheDocument();
    });

    it("項目名に要素(必須の印つき)を渡せ、印も項目名として表示され、トリガーの名前に含まれる", () => {
      // Given
      const label = (
        <>
          色 <span>必須</span>
        </>
      );

      // When
      renderSelect({ label });

      // Then
      expect(screen.getByText("必須")).toBeVisible();
      expect(screen.getByRole("combobox", { name: /色/ })).toHaveAccessibleName(
        /必須/,
      );
    });

    it("トリガーに現在値の表示名を表示する", () => {
      // Given
      const value = "blue";

      // When
      renderSelect({ value });

      // Then
      expect(screen.getByRole("combobox")).toHaveTextContent("青");
    });

    it("トリガーを押すと、渡した選択肢を全て表示する", async () => {
      // Given
      const user = userEvent.setup();
      renderSelect();

      // When
      await user.click(screen.getByRole("combobox"));

      // Then
      const options = await screen.findAllByRole("option");
      expect(options.map((o) => o.textContent)).toEqual(["ー", "赤", "青"]);
    });
  });

  describe("操作", () => {
    it("選択肢を押すと、その value で onChange を呼ぶ", async () => {
      // Given
      const user = userEvent.setup();
      const onChange = vi.fn();
      renderSelect({ onChange });
      await user.click(screen.getByRole("combobox"));

      // When
      await user.click(await screen.findByRole("option", { name: "青" }));

      // Then
      expect(onChange).toHaveBeenCalledWith("blue");
    });

    it("親が value を更新しない間は表示が変わらず、更新すると追従する", async () => {
      // Given
      const user = userEvent.setup();
      const { rerender } = renderSelect({ value: "red" });
      await user.click(screen.getByRole("combobox"));

      // When
      await user.click(await screen.findByRole("option", { name: "青" }));

      // Then
      expect(screen.getByRole("combobox")).toHaveTextContent("赤");

      // When
      rerender(
        <Select label="色" options={COLORS} value="blue" onChange={() => {}} />,
      );

      // Then
      expect(screen.getByRole("combobox")).toHaveTextContent("青");
    });
  });
});

describe("Select 操作の項目(action)", () => {
  it("操作の項目を押すと、onSelectだけを呼び、onChangeは呼ばない", async () => {
    // Given
    const user = userEvent.setup();
    const onChange = vi.fn();
    const onSelect = vi.fn();
    renderSelect({ onChange, action: { label: "色を足す", onSelect } });
    await user.click(screen.getByRole("combobox"));

    // When
    await user.click(await screen.findByRole("option", { name: "色を足す" }));

    // Then
    await vi.waitFor(() => expect(onSelect).toHaveBeenCalledTimes(1));
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe("Select 無効と見出し", () => {
  it("disabledなら、押しても選択肢を開かない", async () => {
    // Given
    const user = userEvent.setup();
    renderSelect({ disabled: true });

    // When
    await user.click(screen.getByRole("combobox"));

    // Then
    // 開く操作は非同期のため、押した直後に選択肢が無いことだけでは、開かないことを確かめられない。トリガーが無効であることを確かめる。
    expect(screen.getByRole("combobox")).toBeDisabled();
    expect(screen.queryByRole("option")).not.toBeInTheDocument();
  });

  it("labelHiddenなら、項目名を画面に出さず、トリガーの名前にする", () => {
    // Given

    // When
    renderSelect({ labelHidden: true });

    // Then
    expect(screen.queryByText("色")).toBeNull();
    expect(screen.getByRole("combobox", { name: "色" })).toBeInTheDocument();
  });
});

describe("Select 開いている間の周りの操作", () => {
  it("選択肢を開いたまま別の入力欄を押して、入力を続けられる", async () => {
    // Given
    const user = userEvent.setup();
    render(
      <>
        <Select label="色" options={COLORS} value="red" onChange={() => {}} />
        <input aria-label="点数" />
      </>,
    );
    await user.click(screen.getByRole("combobox"));
    await screen.findAllByRole("option");
    // jsdomは周りの押下の吸収を再現しないため、modalが付けるスクロールの固定がないことで、周りを妨げないことを確かめる。
    const scrollLocked = document.body.style.overflowY === "hidden";

    // When
    const input = screen.getByRole("textbox", { name: "点数" });
    await user.click(input);
    await user.keyboard("25");

    // Then
    expect(scrollLocked).toBe(false);
    expect(input).toHaveValue("25");
  });
});

describe("Select アイコン付きの選択肢", () => {
  const Weathers = [
    { value: "unset", label: "未設定" },
    { value: "sunny", label: "晴", icon: <span aria-hidden="true">◆</span> },
    { value: "rain", label: "雨", icon: <span aria-hidden="true">◇</span> },
  ];

  it.each([
    ["アイコンのある選択肢", "rain", "雨"],
    ["アイコンの無い選択肢", "unset", "未設定"],
  ])("現在値が%sでも、トリガーに表示名を表示する", (_label, value, name) => {
    // Given

    // When
    renderSelect({ options: Weathers, value });

    // Then
    expect(screen.getByRole("combobox")).toHaveTextContent(name);
  });

  it("表示名で選択肢を押すと、その value で onChange を呼ぶ", async () => {
    // Given
    const user = userEvent.setup();
    const onChange = vi.fn();
    renderSelect({ options: Weathers, value: "unset", onChange });
    await user.click(screen.getByRole("combobox"));

    // When
    await user.click(await screen.findByRole("option", { name: "晴" }));

    // Then
    expect(onChange).toHaveBeenCalledWith("sunny");
  });
});
