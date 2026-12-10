import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { NullableSelect } from ".";

const TEAMS = [
  { value: "team-a", label: "朝練" },
  { value: "team-b", label: "夜練" },
] as const;

function renderSelect(
  props: Partial<Parameters<typeof NullableSelect<string>>[0]> = {},
) {
  return render(
    <NullableSelect
      label="チーム"
      noneLabel="指定なし"
      options={TEAMS}
      value={null}
      onChange={() => {}}
      testId="team-select"
      {...props}
    />,
  );
}

describe("NullableSelect", () => {
  describe("表示", () => {
    it("値がnullなら、呼ぶ側が渡した「値を選ばない」項目の文を表示する", () => {
      // Given
      const noneLabel = "未登録";

      // When
      renderSelect({ noneLabel, value: null });

      // Then
      expect(screen.getByTestId("team-select")).toHaveTextContent("未登録");
    });

    it("値があれば、その選択肢の表示名を表示する", () => {
      // Given
      const value = "team-b";

      // When
      renderSelect({ value });

      // Then
      expect(screen.getByTestId("team-select")).toHaveTextContent("夜練");
    });

    it("選択肢は、先頭の「値を選ばない」項目と、渡した選択肢の並びである", async () => {
      // Given
      const user = userEvent.setup();
      renderSelect();

      // When
      await user.click(screen.getByTestId("team-select"));

      // Then
      const options = await screen.findAllByRole("option");
      expect(options.map((option) => option.textContent)).toEqual([
        "指定なし",
        "朝練",
        "夜練",
      ]);
    });
  });

  describe("選ぶ", () => {
    it("選択肢を選ぶと、その値を渡す", async () => {
      // Given
      const user = userEvent.setup();
      const onChange = vi.fn();
      renderSelect({ onChange });
      await user.click(screen.getByTestId("team-select"));

      // When
      await user.click(await screen.findByRole("option", { name: "朝練" }));

      // Then
      expect(onChange).toHaveBeenCalledExactlyOnceWith("team-a");
    });

    it("「値を選ばない」項目を選ぶと、nullを渡す", async () => {
      // Given
      const user = userEvent.setup();
      const onChange = vi.fn();
      renderSelect({ onChange, value: "team-a" });
      await user.click(screen.getByTestId("team-select"));

      // When
      await user.click(await screen.findByRole("option", { name: "指定なし" }));

      // Then
      expect(onChange).toHaveBeenCalledExactlyOnceWith(null);
    });
  });
});
