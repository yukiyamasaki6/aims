import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from ".";

function setup() {
  const user = userEvent.setup();
  const onDelete = vi.fn();
  const onOutside = vi.fn();
  render(
    <>
      <DropdownMenu>
        <DropdownMenuTrigger aria-label="メニュー">…</DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem onClick={onDelete}>削除</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <button type="button" onClick={onOutside}>
        別のカード
      </button>
    </>,
  );
  return { user, onDelete, onOutside };
}

const trigger = () => screen.getByRole("button", { name: "メニュー" });

describe("DropdownMenu", () => {
  describe("項目の押下", () => {
    it("開いて項目を押すと、その項目の操作を1回呼び、メニューを閉じる", async () => {
      // Given
      const { user, onDelete } = setup();
      await user.click(trigger());

      // When
      await user.click(await screen.findByRole("menuitem", { name: "削除" }));

      // Then
      expect(onDelete).toHaveBeenCalledOnce();
      await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    });
  });

  describe("メニューの外の押下", () => {
    it("開いたまま外の操作を1回押すと、その操作が行われ、メニューは閉じる", async () => {
      // Given
      const { user, onDelete, onOutside } = setup();
      await user.click(trigger());
      await screen.findByRole("menu");
      // jsdomは周りの押下の吸収を再現しないため、modalが付けるスクロールの固定がないことで、周りを妨げないことを確かめる。
      const scrollLocked = document.body.style.overflowY === "hidden";

      // When
      await user.click(screen.getByRole("button", { name: "別のカード" }));

      // Then
      expect(scrollLocked).toBe(false);
      expect(onOutside).toHaveBeenCalledOnce();
      expect(onDelete).not.toHaveBeenCalled();
      await waitFor(() => expect(screen.queryByRole("menu")).toBeNull());
    });
  });
});
