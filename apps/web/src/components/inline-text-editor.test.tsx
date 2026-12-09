import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { describe, expect, it, vi } from "vitest";
import { InlineTextEditor } from "./inline-text-editor";

type Props = ComponentProps<typeof InlineTextEditor>;

const baseProps: Props = {
  value: "佐藤",
  placeholder: "名前",
  inputLabel: "名前の入力",
  onCommit: () => {},
};

const display = () => screen.getByRole("button");
const input = () =>
  screen.getByRole("textbox", { name: "名前の入力" }) as HTMLInputElement;

describe("InlineTextEditor", () => {
  describe("表示", () => {
    it("表示のボタンは値を名前に持ち、押すと渡した名前の入力欄になり、文字を全て選択してフォーカスを移す", async () => {
      // Given
      const user = userEvent.setup();
      render(<InlineTextEditor {...baseProps} />);
      const name = display().textContent;

      // When
      await user.click(display());

      // Then
      expect(name).toBe("佐藤");
      expect(input()).toHaveValue("佐藤");
      expect(input()).toHaveFocus();
      expect(input().selectionStart).toBe(0);
      expect(input().selectionEnd).toBe("佐藤".length);
      expect(screen.queryByRole("button")).toBeNull();
    });

    it("値が空なら、見える文字と入力欄のプレースホルダーがプレースホルダーになる", async () => {
      // Given
      const user = userEvent.setup();
      render(<InlineTextEditor {...baseProps} value="" />);
      const shown = display().textContent;

      // When
      await user.click(display());

      // Then
      expect(shown).toBe("名前");
      expect(input()).toHaveAttribute("placeholder", "名前");
    });
  });

  describe("テストの識別子", () => {
    it("渡すと、表示のボタンと入力欄にそれぞれ付く", async () => {
      // Given
      const user = userEvent.setup();
      render(
        <InlineTextEditor
          {...baseProps}
          displayTestId="shown"
          inputTestId="typed"
        />,
      );
      const buttonId = display().dataset.testid;

      // When
      await user.click(display());

      // Then
      expect(buttonId).toBe("shown");
      expect(input()).toHaveAttribute("data-testid", "typed");
    });

    it("省くと、付けない", async () => {
      // Given
      const user = userEvent.setup();
      render(<InlineTextEditor {...baseProps} />);
      const buttonHas = display().hasAttribute("data-testid");

      // When
      await user.click(display());

      // Then
      expect(buttonHas).toBe(false);
      expect(input()).not.toHaveAttribute("data-testid");
    });
  });

  describe("長さの上限", () => {
    const long = "あ".repeat(200);

    it("渡すと、その長さを超える入力ができない", async () => {
      // Given
      const user = userEvent.setup();
      render(<InlineTextEditor {...baseProps} value="" maxLength={10} />);
      await user.click(display());

      // When
      await user.type(input(), long);

      // Then
      expect(input()).toHaveValue("あ".repeat(10));
    });

    it("省くと、長い入力もできる", async () => {
      // Given
      const user = userEvent.setup();
      render(<InlineTextEditor {...baseProps} value="" />);
      await user.click(display());

      // When
      await user.type(input(), long);

      // Then
      expect(input()).toHaveValue(long);
    });
  });

  describe("無効", () => {
    it("表示のボタンは無効で、押しても入力欄にならず、確定を呼ばない", async () => {
      // Given
      const user = userEvent.setup();
      const onCommit = vi.fn();
      render(<InlineTextEditor {...baseProps} disabled onCommit={onCommit} />);

      // When
      await user.click(display());

      // Then
      expect(display()).toBeDisabled();
      expect(screen.queryByRole("textbox")).toBeNull();
      expect(onCommit).not.toHaveBeenCalled();
    });
  });

  describe("確定", () => {
    it("編集を始めたときと同じ値では、確定を呼ばない", async () => {
      // Given
      const user = userEvent.setup();
      const onCommit = vi.fn();
      render(<InlineTextEditor {...baseProps} onCommit={onCommit} />);
      await user.click(display());

      // When
      await user.keyboard("{Enter}");

      // Then
      expect(onCommit).not.toHaveBeenCalled();
    });

    it("空の値でも、確定を1回呼び、拒否は呼び出し側に委ねる", async () => {
      // Given
      const user = userEvent.setup();
      const onCommit = vi.fn();
      render(<InlineTextEditor {...baseProps} onCommit={onCommit} />);
      await user.click(display());

      // When
      await user.clear(input());
      await user.keyboard("{Enter}");

      // Then
      expect(onCommit).toHaveBeenCalledExactlyOnceWith("");
    });

    it("確定した値だけを渡す(編集を始めたときの値は渡さない)", async () => {
      // Given
      const user = userEvent.setup();
      const onCommit = vi.fn();
      render(<InlineTextEditor {...baseProps} onCommit={onCommit} />);
      await user.click(display());

      // When
      await user.clear(input());
      await user.type(input(), "田中{Enter}");

      // Then
      expect(onCommit).toHaveBeenCalledExactlyOnceWith("田中");
    });

    it("編集中に外から値が変わっても、入力は書き換えず、同じ値かの比較は編集を始めたときの値で行う", async () => {
      // Given
      const user = userEvent.setup();
      const onCommit = vi.fn();
      const { rerender } = render(
        <InlineTextEditor {...baseProps} onCommit={onCommit} />,
      );
      await user.click(display());

      // When
      rerender(
        <InlineTextEditor {...baseProps} value="鈴木" onCommit={onCommit} />,
      );
      await user.type(input(), "さん{Enter}");

      // Then
      expect(onCommit).toHaveBeenCalledExactlyOnceWith("佐藤さん");
    });

    it("編集中に外から値が変わっても、編集を始めたときの値と同じ値で確定すれば、確定を呼ばない", async () => {
      // Given
      const user = userEvent.setup();
      const onCommit = vi.fn();
      const { rerender } = render(
        <InlineTextEditor {...baseProps} onCommit={onCommit} />,
      );
      await user.click(display());
      rerender(
        <InlineTextEditor {...baseProps} value="鈴木" onCommit={onCommit} />,
      );

      // When
      await user.clear(input());
      await user.type(input(), "佐藤{Enter}");

      // Then
      expect(onCommit).not.toHaveBeenCalled();
    });

    it("入力欄の外の操作でも、確定した値を1回渡し、表示に戻る", async () => {
      // Given
      const user = userEvent.setup();
      const onCommit = vi.fn();
      render(<InlineTextEditor {...baseProps} onCommit={onCommit} />);
      await user.click(display());
      await user.keyboard("田中");

      // When
      await user.tab();

      // Then
      expect(onCommit).toHaveBeenCalledExactlyOnceWith("田中");
      expect(screen.queryByRole("textbox")).toBeNull();
    });

    it("変換中のEnterでは確定せず、入力を続ける", async () => {
      // Given
      const user = userEvent.setup();
      const onCommit = vi.fn();
      render(<InlineTextEditor {...baseProps} onCommit={onCommit} />);
      await user.click(display());
      await user.keyboard("田中");

      // When
      fireEvent.keyDown(input(), { key: "Enter", isComposing: true });

      // Then
      expect(onCommit).not.toHaveBeenCalled();
      expect(input()).toHaveValue("田中");
    });

    it("確定の後に呼び出し側が値を変えなければ、入力した文字を残さず、渡された値を表示する", async () => {
      // Given
      const user = userEvent.setup();
      render(<InlineTextEditor {...baseProps} />);
      await user.click(display());

      // When
      await user.clear(input());
      await user.type(input(), "田中{Enter}");

      // Then
      expect(display()).toHaveTextContent("佐藤");
      expect(screen.queryByText("田中")).toBeNull();
    });
  });

  describe("取り消し", () => {
    it("入力を変えてEscを押すと、確定を呼ばず、編集を始めたときの値の表示に戻る", async () => {
      // Given
      const user = userEvent.setup();
      const onCommit = vi.fn();
      render(<InlineTextEditor {...baseProps} onCommit={onCommit} />);
      await user.click(display());
      await user.keyboard("田中");

      // When
      await user.keyboard("{Escape}");

      // Then
      expect(onCommit).not.toHaveBeenCalled();
      expect(display()).toHaveTextContent("佐藤");
      expect(screen.queryByRole("textbox")).toBeNull();
    });
  });
});
