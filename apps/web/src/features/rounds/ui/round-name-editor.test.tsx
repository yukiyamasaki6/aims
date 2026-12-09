import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type ReactNode, useState } from "react";
import { describe, expect, it, vi } from "vitest";
import type { RoundConfig } from "@/features/rounds/domain/round-config";
import { IntlTestProvider } from "@/i18n/intl-test-helpers";
import type { SyncOperation } from "../domain/sync-events";
import { RoundNameEditor } from "./round-name-editor";
import { createFakeRoundProcedures } from "./round-stores-test-helpers";
import { RoundProceduresProvider } from "./rounds-context";

const initial: RoundConfig = {
  name: "午前練習",
  roundDate: "2026-09-15",
  format: "outdoor",
  bowType: "recurve",
};

const display = () => screen.getByTestId("round-name-display");
const input = () => screen.getByTestId("round-name-input") as HTMLInputElement;

// 親の役割。積まれた操作の名前を設定に反映する。
function setup(config: RoundConfig = initial) {
  const enqueue = vi.fn<(operation: SyncOperation) => void>();
  const procedures = createFakeRoundProcedures();
  procedures.ids.next.mockReturnValue("00000000-0000-4000-8000-000000000001");
  function Parent({ children }: { children: ReactNode }) {
    return (
      <IntlTestProvider>
        <RoundProceduresProvider procedures={procedures}>
          {children}
        </RoundProceduresProvider>
      </IntlTestProvider>
    );
  }
  function Harness() {
    const [current, setCurrent] = useState(config);
    return (
      <RoundNameEditor
        roundId="round-1"
        config={current}
        enqueue={(operation) => {
          enqueue(operation);
          if (
            operation.type === "round.updated" &&
            operation.changes.name !== undefined
          ) {
            setCurrent((previous) => ({
              ...previous,
              name: operation.changes.name as string,
            }));
          }
        }}
      />
    );
  }
  render(<Harness />, { wrapper: Parent });
  return { enqueue, user: userEvent.setup() };
}

describe("RoundNameEditor", () => {
  describe("表示", () => {
    it("名前のボタンは、名前と見える文字がラウンド名である", () => {
      // Given
      // When
      setup();

      // Then
      expect(screen.getByRole("button", { name: "午前練習" })).toBe(display());
      expect(display()).toHaveTextContent("午前練習");
    });
  });

  describe("編集に入ったとき", () => {
    it("名前が空のときは、全選択の影響がなく、入力欄は空のままで、カーソルは先頭にある", async () => {
      // Given
      const { user } = setup({ ...initial, name: "" });

      // When
      await user.click(display());

      // Then
      expect(input()).toHaveValue("");
      expect(input().selectionStart).toBe(0);
      expect(input().selectionEnd).toBe(0);
    });
  });

  describe("確定", () => {
    it("Enterで確定すると、名前だけを変える操作を1件積み、新しい名前の表示に戻る", async () => {
      // Given
      const { user, enqueue } = setup();
      await user.click(display());
      await user.clear(input());
      await user.type(input(), "午後練習");

      // When
      await user.keyboard("{Enter}");

      // Then
      expect(enqueue).toHaveBeenCalledExactlyOnceWith({
        type: "round.updated",
        eventId: "00000000-0000-4000-8000-000000000001",
        roundId: "round-1",
        changes: { name: "午後練習" },
      });
      expect(display()).toHaveTextContent("午後練習");
    });

    it("入力欄の外へフォーカスを移すと確定し、操作を1件積み、フォーカスは移した先に残る", async () => {
      // Given
      const { user, enqueue } = setup();
      await user.click(display());
      await user.clear(input());
      await user.type(input(), "午後練習");
      const other = document.createElement("button");
      document.body.append(other);

      // When
      act(() => other.focus());

      // Then
      expect(enqueue).toHaveBeenCalledOnce();
      expect(display()).toHaveTextContent("午後練習");
      expect(other).toHaveFocus();
      other.remove();
    });

    it("入力欄は50文字までで、キー入力でも貼り付けでも51文字目以降を入力できず、50文字の名前をそのまま確定できる", async () => {
      // Given
      const { user, enqueue } = setup();
      await user.click(display());
      await user.clear(input());

      // When
      await user.type(input(), "あ".repeat(60));
      const typed = input().value.length;
      await user.clear(input());
      await user.click(input());
      await user.paste("い".repeat(60));
      const pasted = input().value;
      await user.keyboard("{Enter}");

      // Then
      expect(typed).toBe(50);
      expect(pasted).toBe("い".repeat(50));
      expect(enqueue).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ changes: { name: "い".repeat(50) } }),
      );
    });
  });

  describe("取り消し", () => {
    it("Escで取り消すと、操作を積まず編集前の名前のまま、フォーカスが名前のボタンにあり、その後のblurでも確定しない", async () => {
      // Given
      const { user, enqueue } = setup();
      await user.click(display());
      await user.clear(input());
      await user.type(input(), "午後練習");

      // When
      await user.keyboard("{Escape}");
      display().blur();

      // Then
      expect(enqueue).not.toHaveBeenCalled();
      expect(display()).toHaveTextContent("午前練習");
    });
  });
});
